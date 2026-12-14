using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Wheelhouse.Api.Data;
using Wheelhouse.Api.Weather;

namespace Wheelhouse.Api.Reminders;

/// <summary>
/// The morning brief: once a family day, at the time a browser chose, one notification with the
/// day's weather and what is on the calendar for its people. It is written from a template, never by
/// the AI model, so it reads the same on every instance.
/// </summary>
public sealed class MorningBrief(WheelhouseDbContext db, WeatherForecasts forecasts, ILogger<MorningBrief> logger)
{
    /// <summary>The times a browser may choose, in minutes after the family's midnight: 6 to 9 am, half hourly.</summary>
    public static readonly int[] Choices = [360, 390, 420, 450, 480, 510, 540];

    /// <summary>How late a brief may still go out, for a server that was down at its time.</summary>
    public static readonly TimeSpan LateBy = TimeSpan.FromHours(3);

    /// <summary>How many of the day's events the brief names before "and N more".</summary>
    public const int Named = 4;

    /// <summary>Whether a browser's brief is due now: its time has come today and it has not had today's.</summary>
    public static bool IsDue(int? briefMinutes, DateOnly? sentOn, DateTimeOffset local)
    {
        if (briefMinutes is not { } minutes || sentOn == DateOnly.FromDateTime(local.DateTime))
        {
            return false;
        }

        var since = local.TimeOfDay - TimeSpan.FromMinutes(minutes);
        return since >= TimeSpan.Zero && since < LateBy;
    }

    /// <summary>One event of the day, as the brief needs it.</summary>
    public sealed record Item(Guid Id, string Title, string? Location, DateTimeOffset? StartsAt, Guid? Owner, List<Guid> MemberIds, DateTimeOffset? EndsAt = null);

    /// <summary>Today's brief for a browser of the family that follows these people.</summary>
    public async Task<ReminderMessage> ForAsync(Guid familyId, IReadOnlyCollection<Guid> memberIds, DateTimeOffset now, CancellationToken cancellationToken)
    {
        // Read without a request, so every query names its family.
        var family = await db.Families.IgnoreQueryFilters().AsNoTracking().SingleAsync(f => f.Id == familyId, cancellationToken);
        var zone = TimeZoneInfo.FindSystemTimeZoneById(family.TimeZone);
        var local = TimeZoneInfo.ConvertTime(now, zone);
        var today = DateOnly.FromDateTime(local.DateTime);
        var from = Instant(today, zone);
        var to = Instant(today.AddDays(1), zone);

        var items = await db.EventInstances.IgnoreQueryFilters()
            .Where(e => e.FamilyId == familyId
                && ((e.StartDate != null && e.StartDate <= today && e.EndDate > today) || (e.StartsAt < to && e.EndsAt > from)))
            .Join(db.CalendarSources.IgnoreQueryFilters(), e => e.CalendarSourceId, s => s.Id,
                (e, s) => new Item(e.Id, e.Title, e.Location, e.StartsAt, s.MemberId, e.MemberIds, e.EndsAt))
            .ToListAsync(cancellationToken);

        string? weather = null;
        if (family.Latitude is not null && family.Longitude is not null)
        {
            try
            {
                var forecast = await forecasts.GetAsync(family, cancellationToken);
                weather = Weather(forecast, today);
            }
            catch (Exception exception) when (exception is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
            {
                // The brief goes out without the weather rather than not at all.
                logger.LogInformation("The morning brief went out without the weather: {Kind}", exception.GetType().Name);
            }
        }

        return Compose(items.Where(i => For(i, memberIds)).ToList(), weather, today, zone);
    }

    /// <summary>Whether a browser following these people hears about an event: theirs, or the whole family's.</summary>
    public static bool For(Item item, IReadOnlyCollection<Guid> memberIds)
    {
        List<Guid> people = item.Owner is { } owner ? [owner, .. item.MemberIds] : item.MemberIds;
        return people.Count == 0 || people.Any(memberIds.Contains);
    }

    /// <summary>
    /// "Rain, high 72°, low 55°": the day's forecast in words, then its high and low. The forecast for
    /// the day, never the weather outside as the brief goes out, which at 7 am says little about the
    /// afternoon; only a forecast without its days falls back to the current words.
    /// </summary>
    public static string Weather(WeatherResponse forecast, DateOnly today)
    {
        var day = forecast.Days?.FirstOrDefault(d => d.Date == today);
        return day is null
            ? $"{forecast.Description}, high {forecast.High}°, low {forecast.Low}°"
            : $"{day.Description}, high {day.High}°, low {day.Low}°";
    }

    /// <summary>
    /// The notification: the day as its title, then the weather and the day's events, all-day ones
    /// first, each on its own line, and tapping it opens the day.
    /// </summary>
    public static ReminderMessage Compose(IReadOnlyList<Item> items, string? weather, DateOnly today, TimeZoneInfo zone)
    {
        var ordered = items
            .OrderBy(i => i.StartsAt is null ? 0 : 1)
            .ThenBy(i => i.StartsAt)
            .ThenBy(i => i.Title, StringComparer.CurrentCultureIgnoreCase)
            .ToList();

        var dayStart = Instant(today, zone);
        var dayEnd = Instant(today.AddDays(1), zone);
        var lines = new List<string>();
        if (weather is not null)
        {
            lines.Add(weather);
        }

        if (ordered.Count == 0)
        {
            lines.Add("Nothing on the calendar today.");
        }

        foreach (var item in ordered.Take(Named))
        {
            var title = string.IsNullOrWhiteSpace(item.Title) ? "(No title)" : item.Title.Trim();
            var when = When(item, dayStart, dayEnd, zone);
            lines.Add(string.IsNullOrWhiteSpace(item.Location) ? $"{when} {title}" : $"{when} {title} · {item.Location.Trim()}");
        }

        if (ordered.Count > Named)
        {
            lines.Add($"and {ordered.Count - Named} more");
        }

        var count = ordered.Count switch
        {
            // Never "a clear day", which reads as the weather and can say the opposite of the line below.
            0 => "nothing planned",
            1 => "1 event",
            _ => $"{ordered.Count} events",
        };
        return new ReminderMessage(
            string.Create(CultureInfo.InvariantCulture, $"{today:dddd}: {count}"),
            string.Join('\n', lines),
            string.Create(CultureInfo.InvariantCulture, $"/?day={today:yyyy-MM-dd}"),
            "brief");
    }

    /// <summary>
    /// When an event happens today: its start time, "All day", or for a timed event carried over from
    /// yesterday "Until 10 am" when it ends today and "All day" when it runs through it.
    /// </summary>
    private static string When(Item item, DateTimeOffset dayStart, DateTimeOffset dayEnd, TimeZoneInfo zone)
    {
        if (item.StartsAt is not { } starts)
        {
            return "All day";
        }

        if (starts >= dayStart)
        {
            return ReminderSender.ClockText(TimeZoneInfo.ConvertTime(starts, zone));
        }

        return item.EndsAt is { } ends && ends < dayEnd ? $"Until {ReminderSender.ClockText(TimeZoneInfo.ConvertTime(ends, zone))}" : "All day";
    }

    private static DateTimeOffset Instant(DateOnly day, TimeZoneInfo zone)
    {
        var midnight = day.ToDateTime(TimeOnly.MinValue);
        // A day that starts in a clock change starts at the first time the clock shows.
        while (zone.IsInvalidTime(midnight))
        {
            midnight = midnight.AddMinutes(30);
        }

        return new DateTimeOffset(midnight, zone.GetUtcOffset(midnight)).ToUniversalTime();
    }
}
