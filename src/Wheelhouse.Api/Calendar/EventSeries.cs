namespace Wheelhouse.Api.Calendar;

/// <summary>How often an event repeats, as the Repeat row of a new event, or of one that does not repeat yet, offers it.</summary>
public enum EventRepeat
{
    Never,
    Daily,
    Weekly,
    Monthly,
    Yearly,
}

/// <summary>
/// Repeating events, which Google keeps as one series and expands into occurrences. A change to
/// a whole series from a screen keeps every occurrence on its own day: it changes the title,
/// place, times and length, and can move the series to another calendar. Moving a series to
/// other days means giving it a new rule (<see cref="RepeatRules"/>), which Google expands again
/// from the series' first event.
/// </summary>
public static class EventSeries
{
    /// <summary>The rule Google is given for a new series (RFC 5545), or null for a one-off event.</summary>
    public static string? RuleFor(EventRepeat repeat) => repeat switch
    {
        EventRepeat.Daily => "RRULE:FREQ=DAILY",
        EventRepeat.Weekly => "RRULE:FREQ=WEEKLY",
        EventRepeat.Monthly => "RRULE:FREQ=MONTHLY",
        EventRepeat.Yearly => "RRULE:FREQ=YEARLY",
        _ => null,
    };

    /// <summary>
    /// A new series' occurrences, from its first event, up to <paramref name="until"/>, as Google would expand
    /// its rule (<see cref="RepeatRules"/>), for the demo, which never calls Google. A monthly event on the 31st
    /// skips the shorter months, as the rule does.
    /// </summary>
    public static IEnumerable<GoogleEvent> Occurrences(GoogleEventDraft draft, string seriesId, DateOnly until, TimeZoneInfo zone)
    {
        var first = draft.StartDate ?? DayOf(draft.StartsAt!.Value, zone);
        var rule = RepeatRules.Parse(draft.Recurrence, zone) ?? throw new ArgumentException("The draft has no rule the screens offer.", nameof(draft));
        foreach (var date in RepeatRules.Days(first, rule, until))
        {
            var id = $"{seriesId}_{date:yyyyMMdd}";
            if (draft.StartDate is { } startDate)
            {
                yield return (draft with { StartDate = date, EndDate = date.AddDays(draft.EndDate!.Value.DayNumber - startDate.DayNumber) })
                    .AsEvent(id, seriesId, recurrence: draft.Recurrence);
            }
            else
            {
                var startsAt = CalendarEndpoints.At(date, TimeOf(draft.StartsAt!.Value, zone), zone);
                yield return (draft with { StartsAt = startsAt, EndsAt = startsAt + (draft.EndsAt!.Value - draft.StartsAt.Value) })
                    .AsEvent(id, seriesId, recurrence: draft.Recurrence);
            }
        }
    }

    /// <summary>
    /// What is wrong with changing a whole series to <paramref name="request"/> from its occurrence
    /// <paramref name="row"/>, or null when nothing is.
    /// </summary>
    public static Dictionary<string, string[]>? Errors(EventInstance row, EventRequest request, TimeZoneInfo zone)
    {
        if (request.AllDay != row.IsAllDay)
        {
            return new() { ["allDay"] = ["A whole series stays all day or timed. Change only this event, or the series in Google Calendar."] };
        }

        return request.StartDate != DayOf(row, zone)
            ? new() { ["startDate"] = ["Every event in a series keeps its day. Change only this event to move it."] }
            : null;
    }

    /// <summary>
    /// The series' first event, Google's <paramref name="master"/>, changed as an occurrence of it
    /// was: same day, the occurrence's new times and length.
    /// </summary>
    public static GoogleEventDraft MasterDraft(GoogleEvent master, GoogleEventDraft draft, TimeZoneInfo zone)
    {
        if (draft.StartDate is { } startDate)
        {
            var first = master.StartDate ?? DayOf(master.StartsAt!.Value, zone);
            return draft with { StartDate = first, EndDate = first.AddDays(draft.EndDate!.Value.DayNumber - startDate.DayNumber) };
        }

        var day = master.StartDate ?? DayOf(master.StartsAt!.Value, zone);
        var startsAt = CalendarEndpoints.At(day, TimeOf(draft.StartsAt!.Value, zone), zone);
        return draft with { StartsAt = startsAt, EndsAt = startsAt + (draft.EndsAt!.Value - draft.StartsAt.Value) };
    }

    /// <summary>
    /// Changes cached occurrences of a series as Google changes them for a change to the whole
    /// series: the demo's only copy, and on a family instance a stand-in until the next sync.
    /// </summary>
    public static void Apply(IEnumerable<EventInstance> rows, GoogleEventDraft draft, TimeZoneInfo zone)
    {
        foreach (var row in rows)
        {
            var day = DayOf(row, zone);
            var occurrence = MasterDraft(new GoogleEvent("", null, "", null, null, null, day, day), draft, zone);
            CalendarSync.CopyTo(row, occurrence.KeepingFrom(row).AsEvent(row.GoogleEventId, row.RecurringEventId, row.ETag, row.Recurrence));
        }
    }

    /// <summary>
    /// A series' rule split at <paramref name="day"/>: the old series ends the day before, and the new
    /// one repeats by the change's own rule or else the old one, with the count it had left.
    /// </summary>
    public static (string Before, string After) SplitRule(
        RepeatRule rule, DateOnly first, DateOnly day, GoogleEventDraft draft, bool allDayBefore, TimeZoneInfo zone)
    {
        var before = RepeatRules.Format(rule with { Count = null, Until = day.AddDays(-1) }, allDayBefore, zone);
        if (draft.Recurrence is { } after)
        {
            return (before, after);
        }

        var taken = RepeatRules.Days(first, rule, day.AddDays(-1)).Count();
        return (before, RepeatRules.Format(rule with { Count = rule.Count - taken }, draft.StartDate is not null, zone));
    }

    /// <summary>What is wrong with splitting a series whose rule the screens do not know.</summary>
    public static Dictionary<string, string[]> SplitErrors() =>
        new() { ["recurrence"] = ["This series repeats in a way only Google Calendar can split. Change all events, or this one."] };

    /// <summary>The family's day an occurrence starts on.</summary>
    public static DateOnly DayOf(EventInstance row, TimeZoneInfo zone) => row.StartDate ?? DayOf(row.StartsAt!.Value, zone);

    /// <summary>The family's day an instant falls on.</summary>
    public static DateOnly DayOf(DateTimeOffset instant, TimeZoneInfo zone) =>
        DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(instant, zone).DateTime);

    private static TimeOnly TimeOf(DateTimeOffset instant, TimeZoneInfo zone) =>
        TimeOnly.FromDateTime(TimeZoneInfo.ConvertTime(instant, zone).DateTime);
}
