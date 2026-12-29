using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Wheelhouse.Api.Auth;
using Wheelhouse.Api.Calendar;
using Wheelhouse.Api.Data;
using Wheelhouse.Api.Diagnostics;
using Wheelhouse.Api.Travel;

namespace Wheelhouse.Api.Reminders;

/// <summary>What a reminder says, as the service worker shows it, and the screen tapping it opens.</summary>
public sealed record ReminderMessage(string Title, string Body, string Url, string Tag);

/// <summary>
/// Sends each subscribed browser a push for every timed event of its people that starts within its
/// lead time, or within the event's own reminder time when it has one (<see cref="EventInstance.Remind"/>,
/// which can also turn its reminders off), once. An event added or moved into that time is reminded at the next pass, however
/// soon it starts. All-day events have no time to be early for, so they are left out. A browser
/// that chose a morning brief gets it here too, once a family day (<see cref="MorningBrief"/>).
/// While travel times are on, an event with somewhere to drive to is reminded by
/// <see cref="LeaveWarning"/> before it is time to leave, when that comes first, and the reminder says
/// when to leave. A push its service failed to take is sent again, after a wait
/// (<see cref="PushRetries"/>), for as long as it is still due.
/// </summary>
public sealed class ReminderSender(WheelhouseDbContext db, WebPush push, ParentSignIn parents, MorningBrief brief, TravelTimes travel, PushRetries retries, TimeProvider time, ILogger<ReminderSender> logger)
{
    /// <summary>How long before it is time to leave a reminder for a drive comes.</summary>
    public static readonly TimeSpan LeaveWarning = TimeSpan.FromMinutes(5);

    /// <summary>
    /// Events with a place starting this soon are asked about for when to leave: the longest drive
    /// <see cref="TravelTimes"/> reports, plus the warning and the five minutes leaving is rounded down by.
    /// Each ask is kept half an hour and shared with the screens, so an event costs a few of the day's routes.
    /// </summary>
    public static readonly TimeSpan LeaveLooksAhead = TravelTimes.LongestDrive + LeaveWarning + TimeSpan.FromMinutes(5);

    /// <summary>
    /// How long a pass may spend asking for drives. After it, events not yet known come at their usual
    /// time, so slow routes never hold up reminders and briefs already due; the next pass asks again.
    /// </summary>
    public static readonly TimeSpan DriveBudget = TimeSpan.FromSeconds(10);

    /// <summary>Sends what is due now, across every family. Returns how many reminders went out.</summary>
    public async Task<int> SendDueAsync(CancellationToken cancellationToken)
    {
        var now = time.GetUtcNow();
        var asking = time.GetTimestamp();
        // No request, so no current family: every query names what it reads across families.
        var subscriptions = await db.ReminderSubscriptions.IgnoreQueryFilters().AsNoTracking().ToListAsync(cancellationToken);
        var due = new List<Due>();
        var revoked = new HashSet<Guid>();
        var briefs = new List<(ReminderSubscription To, DateOnly Day)>();
        retries.KeepOnly(subscriptions.Select(s => s.Id).ToHashSet());

        foreach (var all in subscriptions.GroupBy(s => s.FamilyId))
        {
            var found = await db.Families.IgnoreQueryFilters().Where(f => f.Id == all.Key)
                .Select(f => new { f.TimeZone, f.ExpiresAt, f.Latitude, f.Longitude }).SingleOrDefaultAsync(cancellationToken);
            if (found is null || found.ExpiresAt <= now)
            {
                continue;
            }

            // Only browsers that could still read the calendar hear about it: as on every request, a
            // parent demoted or taken off the parent list loses access at once. A browser with no
            // account is a demo visitor's, on a copy that has not expired.
            var family = new List<ReminderSubscription>();
            foreach (var subscription in all)
            {
                var allowed = subscription.AccountId is { } account
                    ? await parents.IsStillAllowedAsync(account, cancellationToken)
                    : found.ExpiresAt is not null;
                if (allowed)
                {
                    family.Add(subscription);
                }
                else
                {
                    revoked.Add(subscription.Id);
                }
            }

            // What a waiting browser is due stays due, and goes out in the pass after its wait.
            family.RemoveAll(s => retries.IsWaiting(s.Id));
            if (family.Count == 0)
            {
                continue;
            }

            var zone = TimeZoneInfo.FindSystemTimeZoneById(found.TimeZone);
            var local = TimeZoneInfo.ConvertTime(now, zone);
            briefs.AddRange(family.Where(s => MorningBrief.IsDue(s.BriefMinutes, s.BriefSentOn, local))
                .Select(s => (s, DateOnly.FromDateTime(local.DateTime))));

            var until = now.AddMinutes(family.Max(s => s.LeadMinutes));
            // Events with a reminder time of their own can be due weeks ahead; there are few of them.
            var farthest = now.AddMinutes(EventReminders.MaxMinutes);
            // A drive can make an event due before any phone's lead reaches it.
            var drives = travel.On && found.Latitude is not null && found.Longitude is not null;
            var leaving = drives ? now + LeaveLooksAhead : now;
            var events = await db.EventInstances.IgnoreQueryFilters()
                .Where(e => e.FamilyId == all.Key && e.StartDate == null && e.StartsAt > now
                    && ((e.Remind == EventReminders.PhoneSetting && e.StartsAt <= until) || (e.Remind > 0 && e.StartsAt <= farthest)
                        || (e.Remind != EventReminders.None && e.StartsAt <= leaving && e.Location != null && e.Location != "")))
                .Join(db.CalendarSources.IgnoreQueryFilters(), e => e.CalendarSourceId, s => s.Id,
                    (e, s) => new { e.Id, e.CalendarSourceId, e.GoogleEventId, e.Title, e.Location, StartsAt = e.StartsAt!.Value, Owner = s.MemberId, e.MemberIds, e.Remind })
                .ToListAsync(cancellationToken);
            if (events.Count == 0)
            {
                continue;
            }

            var ids = family.Select(s => s.Id).ToList();
            var sent = (await db.SentReminders.Where(r => ids.Contains(r.SubscriptionId) && r.StartsAt > now).ToListAsync(cancellationToken))
                .Select(r => (r.SubscriptionId, r.EventKey)).ToHashSet();

            // When to leave for each event with a drive that some browser has not been reminded of yet, asked once a pass.
            var drivesFor = new Dictionary<Guid, TravelResponse?>();
            async Task<TravelResponse?> DriveFor(Guid id, DateTimeOffset startsAt, string? location)
            {
                if (!drives || startsAt > leaving || !TravelPlaces.IsSomewhereToGo(location))
                {
                    return null;
                }

                if (!drivesFor.TryGetValue(id, out var known))
                {
                    if (time.GetElapsedTime(asking) > DriveBudget)
                    {
                        // Not cached for this pass, so the next pass asks again in its own budget.
                        return null;
                    }

                    try
                    {
                        known = await travel.GetAsync(found.Latitude, found.Longitude, startsAt, location, cancellationToken);
                    }
                    catch (TravelTimes.UnavailableException)
                    {
                        // Google failed moments ago (already logged) or today's routes are spent: the usual time it is.
                        known = null;
                    }
                    catch (Exception exception) when (!cancellationToken.IsCancellationRequested
                        && exception is HttpRequestException or TaskCanceledException or System.Text.Json.JsonException)
                    {
                        // Without a drive the reminder comes at its usual time. Never the place: the type is enough to act on.
                        logger.LogWarning("Could not work out when to leave for a reminder: {Error}", exception.GetType().Name);
                        known = null;
                    }

                    drivesFor[id] = known;
                }

                return known;
            }

            foreach (var subscription in family)
            {
                var through = now.AddMinutes(subscription.LeadMinutes);
                foreach (var e in events.OrderBy(e => e.StartsAt))
                {
                    var key = KeyOf(e.CalendarSourceId, e.GoogleEventId, e.StartsAt);
                    List<Guid> people = e.Owner is { } owner ? [owner, .. e.MemberIds] : e.MemberIds;
                    if (e.Remind == EventReminders.None || sent.Contains((subscription.Id, key))
                        || (people.Count > 0 && !people.Any(subscription.MemberIds.Contains)))
                    {
                        continue;
                    }

                    var usual = e.Remind > 0 ? e.StartsAt <= now.AddMinutes(e.Remind) : e.StartsAt <= through;
                    var drive = await DriveFor(e.Id, e.StartsAt, e.Location);
                    if (usual || (drive is not null && drive.LeaveBy - LeaveWarning <= now))
                    {
                        sent.Add((subscription.Id, key));
                        due.Add(new Due(subscription, Message(e.Id, e.Title, e.Location, e.StartsAt, now, zone, drive),
                            Sent: new SentReminder { SubscriptionId = subscription.Id, EventKey = key, StartsAt = e.StartsAt }));
                    }
                }
            }
        }

        if (revoked.Count > 0)
        {
            await db.ReminderSubscriptions.IgnoreQueryFilters().Where(s => revoked.Contains(s.Id)).ExecuteDeleteAsync(cancellationToken);
            logger.LogInformation("Removed {Count} reminder subscriptions whose browsers no longer have access", revoked.Count);
        }

        // Kept before sending, so a pass that dies halfway never reminds anyone twice. What did not go
        // out is let go again below, for a later pass.
        db.SentReminders.AddRange(due.Select(d => d.Sent!));
        await db.SaveChangesAsync(cancellationToken);
        var unsent = due.ToHashSet();
        try
        {
            await db.SentReminders.Where(r => r.StartsAt < now.AddDays(-1)).ExecuteDeleteAsync(cancellationToken);
            foreach (var (to, day) in briefs)
            {
                await db.ReminderSubscriptions.IgnoreQueryFilters().Where(s => s.Id == to.Id)
                    .ExecuteUpdateAsync(set => set.SetProperty(s => s.BriefSentOn, day), cancellationToken);
                try
                {
                    var written = new Due(to, await brief.ForAsync(to.FamilyId, to.MemberIds, now, cancellationToken), BriefDay: day);
                    due.Add(written);
                    unsent.Add(written);
                }
                catch (Exception exception) when (exception is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
                {
                    // One brief that cannot be written never holds back the reminders already kept as sent.
                    logger.LogError(exception, "Could not write a morning brief");
                }
            }

            return await SendAsync(due, unsent, cancellationToken);
        }
        finally
        {
            // Even when the server is stopping, or these would never go out.
            await LetGoAsync(unsent, CancellationToken.None);
        }
    }

    /// <summary>
    /// One push a pass owes a browser: a reminder, kept as <paramref name="Sent"/>, or the brief of
    /// <paramref name="BriefDay"/>.
    /// </summary>
    private sealed record Due(ReminderSubscription To, ReminderMessage Message, SentReminder? Sent = null, DateOnly? BriefDay = null);

    /// <summary>Sends <paramref name="due"/>, taking each push out of <paramref name="unsent"/> once it needs no other try.</summary>
    /// <returns>How many were delivered.</returns>
    private async Task<int> SendAsync(IEnumerable<Due> due, HashSet<Due> unsent, CancellationToken cancellationToken)
    {
        var delivered = 0;
        var gone = new HashSet<Guid>();
        var failed = new HashSet<Guid>();
        foreach (var one in due)
        {
            var to = one.To;
            if (gone.Contains(to.Id) || failed.Contains(to.Id))
            {
                continue;
            }

            var outcome = await push.SendAsync(new PushTarget(to.Endpoint, to.P256dh, to.Auth), one.Message, to.Site, cancellationToken);
            WheelhouseTelemetry.Reminders.Add(1, new KeyValuePair<string, object?>("wheelhouse.outcome", outcome.ToString().ToLowerInvariant()));
            if (outcome is PushOutcome.Failed)
            {
                failed.Add(to.Id);
                retries.Failed(to.Id);
                continue;
            }

            unsent.Remove(one);
            retries.Succeeded(to.Id);
            if (outcome is PushOutcome.Sent)
            {
                delivered++;
            }
            else if (outcome is PushOutcome.Gone)
            {
                gone.Add(to.Id);
            }
        }

        if (gone.Count > 0)
        {
            // The browser unsubscribed, or its user turned notifications off: stop for good.
            await db.ReminderSubscriptions.IgnoreQueryFilters().Where(s => gone.Contains(s.Id)).ExecuteDeleteAsync(cancellationToken);
            logger.LogInformation("Removed {Count} reminder subscriptions their push service no longer has", gone.Count);
        }

        return delivered;
    }

    /// <summary>
    /// Forgets that <paramref name="unsent"/> were sent, so a later pass sends them. A push that did
    /// arrive though its answer was lost is not shown twice: a phone replaces a reminder with a newer
    /// one of the same tag.
    /// </summary>
    private async Task LetGoAsync(IReadOnlyCollection<Due> unsent, CancellationToken cancellationToken)
    {
        foreach (var phone in unsent.GroupBy(d => d.To.Id))
        {
            var keys = phone.Select(d => d.Sent?.EventKey).OfType<string>().ToList();
            if (keys.Count > 0)
            {
                await db.SentReminders.Where(r => r.SubscriptionId == phone.Key && keys.Contains(r.EventKey)).ExecuteDeleteAsync(cancellationToken);
            }

            if (phone.FirstOrDefault(d => d.BriefDay is not null) is { } brief)
            {
                await db.ReminderSubscriptions.IgnoreQueryFilters().Where(s => s.Id == phone.Key && s.BriefSentOn == brief.BriefDay)
                    .ExecuteUpdateAsync(set => set.SetProperty(s => s.BriefSentOn, brief.To.BriefSentOn), cancellationToken);
            }
        }
    }

    public static string KeyOf(Guid calendarId, string googleEventId, DateTimeOffset startsAt) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"{calendarId:N}|{googleEventId}|{startsAt.UtcTicks}")));

    /// <summary>
    /// "In 15 min · 3 pm · Library", or for a drive "Leave by 2:35 pm · 25 min drive · 3 pm · Library"
    /// ("Leave now" once that time has come).
    /// </summary>
    public static ReminderMessage Message(Guid id, string title, string? location, DateTimeOffset startsAt, DateTimeOffset now, TimeZoneInfo zone, TravelResponse? drive = null)
    {
        var local = TimeZoneInfo.ConvertTime(startsAt, zone);
        var minutes = (int)Math.Ceiling((startsAt - now).TotalMinutes);
        List<string> parts = drive is null
            ? [In(minutes), ClockText(local)]
            : [drive.LeaveBy <= now ? "Leave now" : $"Leave by {ClockText(TimeZoneInfo.ConvertTime(drive.LeaveBy, zone))}", $"{drive.Minutes} min drive", ClockText(local)];
        if (!string.IsNullOrWhiteSpace(location))
        {
            parts.Add(location.Trim());
        }

        return new ReminderMessage(
            string.IsNullOrWhiteSpace(title) ? "(No title)" : title.Trim(),
            string.Join(" · ", parts),
            $"/?day={DateOnly.FromDateTime(local.DateTime):yyyy-MM-dd}&event={id}",
            id.ToString());
    }

    /// <summary>
    /// How long until it starts, as "In 15 min", "In 1 hr 30 min" or "In 2 days". Past an hour and a
    /// half it is rounded to a quarter hour, since a pass can be up to half a minute late.
    /// </summary>
    private static string In(int minutes)
    {
        if (minutes >= 90)
        {
            minutes = (int)Math.Round(minutes / 15.0) * 15;
        }

        return minutes switch
        {
            <= 1 => "Starting now",
            < 60 => $"In {minutes} min",
            >= 1440 when minutes % 1440 == 0 => minutes == 1440 ? "In 1 day" : $"In {minutes / 1440} days",
            _ when minutes % 60 == 0 => $"In {minutes / 60} hr",
            _ => $"In {minutes / 60} hr {minutes % 60} min",
        };
    }

    /// <summary>A clock time the way the screens write it: "3 pm", "3:30 pm" (core/days.ts, clockText).</summary>
    public static string ClockText(DateTimeOffset local)
    {
        var half = local.Hour < 12 ? "am" : "pm";
        var hour = local.Hour % 12 == 0 ? 12 : local.Hour % 12;
        return local.Minute == 0
            ? string.Create(CultureInfo.InvariantCulture, $"{hour} {half}")
            : string.Create(CultureInfo.InvariantCulture, $"{hour}:{local.Minute:00} {half}");
    }
}
