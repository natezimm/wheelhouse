using System.Data;
using System.Net;
using System.Runtime.ExceptionServices;
using System.Security.Cryptography;
using System.Text.Json;
using Npgsql;
using Microsoft.EntityFrameworkCore;
using Wheelhouse.Api.Data;

namespace Wheelhouse.Api.Calendar;

/// <summary>
/// Brings a family's cached events up to date with its Google calendars. Each calendar is first
/// asked what changed since its sync token, which is cheap when nothing did; only then, or once a
/// day as the window moves, are its events in the window read in full and the cache replaced.
/// </summary>
/// <remarks>
/// It runs with no request, so it reads past the family query filters and names the family on
/// every query.
/// </remarks>
public sealed class CalendarSync(
    WheelhouseDbContext db,
    GoogleTokens tokens,
    IGoogleCalendar google,
    TimeProvider time,
    ILogger<CalendarSync> logger)
{
    /// <summary>How far back the cache reaches: the last three months, for looking back at what happened.</summary>
    public static readonly TimeSpan Behind = TimeSpan.FromDays(90);

    /// <summary>How far ahead the cache reaches: a little over a year, so next summer's trip is already there.</summary>
    public static readonly TimeSpan Ahead = TimeSpan.FromDays(400);

    /// <summary>How often the window is read in full even when Google reports no change.</summary>
    public static readonly TimeSpan ListEvery = TimeSpan.FromDays(1);

    /// <summary>The families whose Google connection is working, which a sync pass goes through.</summary>
    public Task<List<Guid>> ConnectedFamiliesAsync(CancellationToken cancellationToken) =>
        db.GoogleConnections
            .IgnoreQueryFilters()
            .Where(c => c.Status == GoogleConnectionStatus.Connected)
            .Select(c => c.FamilyId)
            .ToListAsync(cancellationToken);

    /// <summary>
    /// Syncs every calendar of <paramref name="familyId"/>. A calendar the account can no longer
    /// see is skipped and keeps what it had; a refused grant marks the connection
    /// <see cref="GoogleConnectionStatus.NeedsReauth"/> and stops. A calendar Google fails to
    /// answer for keeps what it had and does not hold up the others; the failure is thrown once
    /// they are done, for the next pass to try again. Google asking to slow down, or refusing the
    /// access token, stops the pass at once, since every other calendar would be refused too.
    /// Nothing a failed read half-finished is saved: the cache only ever holds whole answers.
    /// </summary>
    /// <returns>False when the connection needs a parent to connect again.</returns>
    public async Task<bool> SyncFamilyAsync(Guid familyId, CancellationToken cancellationToken)
    {
        var connection = await db.GoogleConnections
            .IgnoreQueryFilters()
            .SingleOrDefaultAsync(c => c.FamilyId == familyId, cancellationToken);
        if (connection is null)
        {
            return true;
        }

        if (connection.Status == GoogleConnectionStatus.NeedsReauth)
        {
            return false;
        }

        string accessToken;
        try
        {
            accessToken = await google.AccessTokenAsync(tokens.Unprotect(connection.EncryptedRefreshToken), cancellationToken);
        }
        catch (Exception exception) when (exception is GoogleGrantRevokedException or CryptographicException)
        {
            // Either Google refused the grant or the key that encrypted it is gone; both need a new consent.
            if (!await connection.RefusedAsync(db, cancellationToken))
            {
                // A parent connected again meanwhile, which asks for a sync of its own.
                logger.LogInformation("Google refused an earlier connection of family {FamilyId}, which has a new one", familyId);
                return true;
            }

            logger.LogWarning(exception, "The Google connection of family {FamilyId} needs connecting again", familyId);
            return false;
        }

        var sources = await db.CalendarSources
            .IgnoreQueryFilters()
            .Where(s => s.FamilyId == familyId)
            .ToListAsync(cancellationToken);
        var failures = new List<Exception>();
        foreach (var source in sources)
        {
            // A calendar given up on, because of a screen's save or a failure, leaves the context cleared.
            if (db.Entry(source).State == EntityState.Detached)
            {
                db.Attach(source);
            }

            try
            {
                await SyncCalendarAsync(source, accessToken, cancellationToken);
            }
            catch (GoogleCalendarGoneException exception)
            {
                // A parent can choose it again or remove it in Settings; until then its events stay as they were.
                logger.LogWarning(exception, "Calendar {CalendarSourceId} of family {FamilyId} is no longer in Google", source.Id, familyId);
            }
            catch (Exception exception) when (StopsThePass(exception))
            {
                db.ChangeTracker.Clear();
                throw;
            }
            catch (Exception exception) when (IsPassing(exception, cancellationToken))
            {
                // Whatever this calendar's read left tracked must not ride along with the next calendar's save.
                db.ChangeTracker.Clear();
                logger.LogWarning(exception, "Google failed to answer for calendar {CalendarSourceId} of family {FamilyId}; it keeps its events until the next pass", source.Id, familyId);
                failures.Add(exception);
            }
        }

        if (failures.Count == 1)
        {
            ExceptionDispatchInfo.Throw(failures[0]);
        }

        if (failures.Count > 1)
        {
            throw new AggregateException("Google failed to answer for several calendars.", failures);
        }

        return true;
    }

    /// <summary>
    /// Failures that every other calendar of the family would meet too: Google asking to slow
    /// down, and an access token Google stopped accepting (the next pass asks for a new one, and
    /// learns then whether the grant itself was revoked).
    /// </summary>
    private static bool StopsThePass(Exception exception) =>
        exception is GoogleRateLimitedException or HttpRequestException { StatusCode: HttpStatusCode.Unauthorized };

    /// <summary>Failures of one calendar's answer that the next pass may not meet: Google erring, timing out, sending what cannot be read, or the connection dropping.</summary>
    private static bool IsPassing(Exception exception, CancellationToken cancellationToken) =>
        exception is HttpRequestException or JsonException || exception is TaskCanceledException && !cancellationToken.IsCancellationRequested;

    /// <remarks>
    /// Google is read outside any transaction, so a screen's save can commit while this sync waits
    /// for Google, and what Google said may be older than that save. The family's change number is
    /// read before Google is asked; the cache is replaced in a repeatable-read transaction only if the
    /// number has not moved since, and a save committing while it is replaced makes PostgreSQL refuse
    /// one of them. Either way the sync gives up on this calendar and leaves its sync token as it was,
    /// so the next pass reads it again. The saves themselves never wait for Google's read.
    /// </remarks>
    private async Task SyncCalendarAsync(CalendarSource source, string accessToken, CancellationToken cancellationToken)
    {
        var seen = await ChangeNumberAsync(source.FamilyId, cancellationToken);

        // Asking what changed comes first, so a change made while the window is read shows next time.
        GoogleChanges changes;
        try
        {
            changes = await google.ListChangesAsync(accessToken, source.GoogleCalendarId, source.SyncToken, cancellationToken);
        }
        catch (GoogleSyncTokenExpiredException)
        {
            logger.LogInformation("Google invalidated the sync token of calendar {CalendarSourceId}; reading it in full", source.Id);
            changes = await google.ListChangesAsync(accessToken, source.GoogleCalendarId, syncToken: null, cancellationToken);
        }

        var now = time.GetUtcNow();
        var events = changes.Changed || source.ListedAt is not { } listedAt || now - listedAt >= ListEvery
            ? await FetchAsync(source, accessToken, cancellationToken)
            : null;

        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, cancellationToken);
        if (await ChangeNumberAsync(source.FamilyId, cancellationToken) != seen)
        {
            logger.LogInformation("A save changed family {FamilyId} while calendar {CalendarSourceId} was read; reading it again next pass", source.FamilyId, source.Id);
            return;
        }

        if (events is not null)
        {
            await ReplaceEventsAsync(source, events, cancellationToken);
            source.ListedAt = now;
        }

        source.SyncToken = changes.NextSyncToken;
        source.LastSyncedAt = now;
        try
        {
            await db.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }
        catch (Exception exception) when (IsConcurrentSave(exception))
        {
            logger.LogInformation("A save changed family {FamilyId} while calendar {CalendarSourceId} was replaced; reading it again next pass", source.FamilyId, source.Id);
            db.ChangeTracker.Clear();
        }
    }

    private Task<long> ChangeNumberAsync(Guid familyId, CancellationToken cancellationToken) =>
        db.Families.IgnoreQueryFilters().Where(f => f.Id == familyId).Select(f => f.CalendarChangeNumber).SingleAsync(cancellationToken);

    private static bool IsConcurrentSave(Exception exception) =>
        exception is PostgresException { SqlState: PostgresErrorCodes.SerializationFailure or PostgresErrorCodes.DeadlockDetected }
        || exception.InnerException is { } inner && IsConcurrentSave(inner);

    /// <summary>How often <see cref="ListAsync"/> reads again when other saves keep landing while Google answers.</summary>
    private const int ListTries = 3;

    /// <summary>
    /// Reads the calendars' events in the window, replaces their cache with them and saves. A
    /// screen's change to a whole series does this at once, since Google gives every occurrence
    /// a new version, and often a new id.
    /// </summary>
    /// <remarks>
    /// Like a sync, it checks the family's change number: Google's answer may be older than a save
    /// that landed while it was read, and would then take that save's event away again. The person is
    /// waiting, so it reads again now rather than leaving it to the next pass. The family is locked
    /// only for the check and the save, never while Google is asked.
    /// </remarks>
    /// <returns>False when other saves kept landing, and the cache was left as it was.</returns>
    public async Task<bool> ListAsync(IReadOnlyList<CalendarSource> sources, string accessToken, CancellationToken cancellationToken)
    {
        const string savepoint = "ListCalendar";
        var familyId = sources[0].FamilyId;
        for (var left = ListTries; left > 0; left--)
        {
            var seen = await ChangeNumberAsync(familyId, cancellationToken);
            var now = time.GetUtcNow();
            var read = new List<(CalendarSource Source, IReadOnlyList<GoogleEvent> Events)>();
            foreach (var source in sources)
            {
                read.Add((source, await FetchAsync(source, accessToken, cancellationToken)));
            }

            // An idempotent create already has a transaction open; the savepoint lets go of the lock.
            var outer = db.Database.CurrentTransaction;
            await using var transaction = outer is null ? await db.Database.BeginTransactionAsync(cancellationToken) : null;
            if (outer is not null)
            {
                await outer.CreateSavepointAsync(savepoint, cancellationToken);
            }

            await db.LockFamiliesAsync([familyId], cancellationToken);
            if (await ChangeNumberAsync(familyId, cancellationToken) == seen)
            {
                // The rows as they are now, not as this request first read or changed them.
                foreach (var entry in db.ChangeTracker.Entries<EventInstance>().ToList())
                {
                    entry.State = EntityState.Detached;
                }

                foreach (var (source, events) in read)
                {
                    await ReplaceEventsAsync(source, events, cancellationToken);
                    source.ListedAt = now;
                }

                await db.SaveChangesAsync(cancellationToken);
                if (transaction is not null)
                {
                    await transaction.CommitAsync(cancellationToken);
                }

                return true;
            }

            if (outer is not null)
            {
                await outer.RollbackToSavepointAsync(savepoint, cancellationToken);
            }

            logger.LogInformation("A save changed family {FamilyId} while a series was read; {Left} more tries", familyId, left - 1);
        }

        return false;
    }

    /// <summary>The calendar's events in the window as Google has them, each occurrence with its series' rule.</summary>
    private async Task<IReadOnlyList<GoogleEvent>> FetchAsync(CalendarSource source, string accessToken, CancellationToken cancellationToken)
    {
        var now = time.GetUtcNow();
        var events = await google.ListEventsAsync(accessToken, source.GoogleCalendarId, now - Behind, now + Ahead, cancellationToken);

        // Google keeps a series' rule on its first event. They are read together, and any the answer
        // leaves out, or the only one there is, is asked for on its own.
        var series = events.Select(e => e.RecurringEventId).OfType<string>().Distinct().ToList();
        var rules = new Dictionary<string, string?>();
        if (series.Count > 1)
        {
            foreach (var (id, rule) in await google.ListSeriesRulesAsync(accessToken, source.GoogleCalendarId, now - Behind, now + Ahead, cancellationToken))
            {
                rules[id] = rule;
            }
        }

        foreach (var seriesId in series.Where(id => !rules.ContainsKey(id)))
        {
            rules[seriesId] = (await google.GetEventAsync(accessToken, source.GoogleCalendarId, seriesId, cancellationToken))?.Recurrence;
        }

        return events
            .Select(e => e.RecurringEventId is { } seriesId ? e with { Recurrence = rules[seriesId] } : e)
            .ToList();
    }

    /// <summary>
    /// The family's days the cache holds in full, from the first up to, not including, the last;
    /// null when the family has no Google calendars that have been read, as on the demo. Each
    /// calendar was read around its own <see cref="CalendarSource.ListedAt"/>, so the days are the
    /// ones every calendar covers.
    /// </summary>
    public static (DateOnly From, DateOnly To)? Window(IEnumerable<DateTimeOffset> listedAt, TimeZoneInfo zone)
    {
        var listed = listedAt.ToList();
        if (listed.Count == 0)
        {
            return null;
        }

        // The day the window starts in is only partly read, so it starts the next day; the day it ends in is the exclusive end.
        var from = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(listed.Max() - Behind, zone).DateTime).AddDays(1);
        var to = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(listed.Min() + Ahead, zone).DateTime);
        return (from, to);
    }

    /// <summary>Makes the calendar's cached events exactly <paramref name="events"/>, keeping the rows of those already there.</summary>
    private async Task ReplaceEventsAsync(CalendarSource source, IReadOnlyList<GoogleEvent> events, CancellationToken cancellationToken)
    {
        var cached = await db.EventInstances
            .IgnoreQueryFilters()
            .Where(e => e.CalendarSourceId == source.Id)
            .ToDictionaryAsync(e => e.GoogleEventId, cancellationToken);

        var fresh = events.DistinctBy(e => e.Id).ToDictionary(e => e.Id);
        db.EventInstances.RemoveRange(cached.Values.Where(e => !fresh.ContainsKey(e.GoogleEventId)));

        foreach (var googleEvent in fresh.Values)
        {
            if (!cached.TryGetValue(googleEvent.Id, out var row))
            {
                row = new EventInstance
                {
                    Id = Guid.CreateVersion7(),
                    FamilyId = source.FamilyId,
                    CalendarSourceId = source.Id,
                    GoogleEventId = googleEvent.Id,
                    Title = "",
                };
                db.EventInstances.Add(row);
            }

            CopyTo(row, googleEvent);
        }
    }

    /// <summary>Sets a cached row to the occurrence as Google has it, for a sync or after a change made from a screen.</summary>
    public static void CopyTo(EventInstance row, GoogleEvent google)
    {
        row.RecurringEventId = google.RecurringEventId;
        row.ETag = google.ETag;
        row.Title = Limit(google.Title)!;
        row.Location = Limit(google.Location);
        row.StartsAt = google.StartsAt;
        row.EndsAt = google.EndsAt;
        row.StartDate = google.StartDate;
        row.EndDate = google.EndDate;
        row.Description = string.IsNullOrWhiteSpace(google.Description) ? null : Limit(google.Description, EventInstance.MaxDescription);
        // An occurrence Google sends back after a change carries no rule; it keeps its series' rule.
        row.Recurrence = google.Recurrence ?? (google.RecurringEventId is not null ? row.Recurrence : null);
        row.MemberIds = google.MemberIds?.ToList() ?? [];
        row.IsPrivate = google.Private;
        row.Countdown = google.Countdown;
        row.Remind = google.Remind;
    }

    /// <summary>Google allows longer text than the cache's columns; the screens never show that much.</summary>
    private static string? Limit(string? text, int max = 1024) => text is { Length: var length } && length > max ? text[..max] : text;
}
