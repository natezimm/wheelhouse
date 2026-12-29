using Microsoft.EntityFrameworkCore;
using Wheelhouse.Api.Data;

namespace Wheelhouse.Api.Calendar;

/// <summary>What a screen asked for, checked and turned into the event to store.</summary>
public static class EventDrafts
{
    public const int MaxTitle = 255;

    public const int MaxLocation = 255;

    /// <summary>The longest notes a screen may write; Google's own limit is far higher.</summary>
    public const int MaxDescription = EventInstance.MaxDescription;

    /// <summary>The longest an event may run, in days: about five years, which catches a mistyped year.</summary>
    public const int MaxDays = 5 * 366;

    /// <summary>The event as Google is to store it, in the family's time zone, or what is wrong with the request.</summary>
    public static async Task<(GoogleEventDraft? Draft, Dictionary<string, string[]>? Errors)> FromAsync(
        EventRequest request, WheelhouseDbContext db, CancellationToken cancellationToken)
    {
        var errors = new Dictionary<string, string[]>();
        var title = request.Title?.Trim() ?? "";
        if (title.Length == 0)
        {
            errors["title"] = ["Give the event a title."];
        }
        else if (title.Length > MaxTitle)
        {
            errors["title"] = [$"Keep the title to {MaxTitle} characters."];
        }

        var location = string.IsNullOrWhiteSpace(request.Location) ? null : request.Location.Trim();
        if (location is { Length: > MaxLocation })
        {
            errors["location"] = [$"Keep the location to {MaxLocation} characters."];
        }

        // Null leaves the notes as they are; empty clears them.
        var description = request.Description?.Trim();
        if (description is { Length: > MaxDescription })
        {
            errors["description"] = [$"Keep the notes to {MaxDescription} characters."];
        }

        // Null leaves the people as they are; the calendar's owner is the event's already.
        var memberIds = request.MemberIds?.Distinct().ToList();
        if (memberIds is { Count: > 0 })
        {
            var known = await db.Members.Where(m => memberIds.Contains(m.Id)).CountAsync(cancellationToken);
            if (known != memberIds.Count)
            {
                errors["memberIds"] = ["Choose people from the family."];
            }
        }

        var timeZone = await db.Families.Select(f => f.TimeZone).SingleAsync(cancellationToken);
        var zone = TimeZoneInfo.FindSystemTimeZoneById(timeZone);
        var rule = EventSeries.RuleFor(request.Repeat);
        if (!string.IsNullOrWhiteSpace(request.Recurrence))
        {
            var parsed = RepeatRules.Parse(request.Recurrence, zone);
            if (parsed is null)
            {
                errors["recurrence"] = ["Choose one of the repeats the calendar offers."];
            }
            else if (parsed.Until < request.StartDate)
            {
                errors["recurrence"] = ["End the repeat on or after the event's first day."];
            }
            else
            {
                rule = RepeatRules.Format(parsed, request.AllDay, zone);
            }
        }

        if (request.Remind is { } remind && !EventReminders.IsValid(remind))
        {
            errors["remind"] = [$"Remind up to {EventReminders.MaxMinutes / 1440} days before, or not at all."];
        }

        GoogleEventDraft? draft = null;
        if (request.EndDate.DayNumber - request.StartDate.DayNumber > MaxDays)
        {
            errors["endDate"] = ["Keep an event to five years or less."];
        }
        else if (request.AllDay)
        {
            if (request.EndDate <= request.StartDate)
            {
                errors["endDate"] = ["End the event on or after the day it starts."];
            }
            else
            {
                draft = new GoogleEventDraft(title, location, null, null, request.StartDate, request.EndDate, timeZone);
            }
        }
        else if (request.StartTime is not { } startTime || request.EndTime is not { } endTime)
        {
            errors["startTime"] = ["Give the event a start and an end time, or make it all day."];
        }
        else
        {
            var startsAt = CalendarEndpoints.At(request.StartDate, startTime, zone);
            var endsAt = CalendarEndpoints.At(request.EndDate, endTime, zone);
            if (endsAt <= startsAt)
            {
                errors["endTime"] = ["End the event after it starts."];
            }
            else
            {
                draft = new GoogleEventDraft(title, location, startsAt, endsAt, null, null, timeZone);
            }
        }

        return errors.Count == 0 ? (draft! with { Description = description, Recurrence = rule, MemberIds = memberIds, Private = request.Private, Countdown = request.Countdown, Remind = request.Remind }, null) : (null, errors);
    }

    /// <summary>Null when events can be added to and changed in the calendar.</summary>
    public static Dictionary<string, string[]>? WritableErrors(CalendarSource? source) => source switch
    {
        null => new() { ["calendarId"] = ["Choose one of the family's calendars."] },
        { CanWrite: false } => new() { ["calendarId"] = [$"The family's Google account can't change events in {source.Name}."] },
        _ => null,
    };

    /// <summary>The draft with what the request left out taken from the event it changes.</summary>
    public static GoogleEventDraft KeepingFrom(this GoogleEventDraft draft, EventInstance row) => draft with
    {
        Description = draft.Description ?? row.Description,
        MemberIds = draft.MemberIds ?? row.MemberIds,
        Private = draft.Private ?? row.IsPrivate,
        Countdown = draft.Countdown ?? row.Countdown,
        Remind = draft.Remind ?? row.Remind,
    };

    /// <summary>The draft as an event Google would answer with, for where Google is not asked.</summary>
    public static GoogleEvent AsEvent(this GoogleEventDraft draft, string id, string? seriesId = null, string? etag = null, string? recurrence = null) =>
        new(id, seriesId, draft.Title, draft.Location, draft.StartsAt, draft.EndsAt, draft.StartDate, draft.EndDate, etag,
            draft.Description, recurrence, draft.MemberIds, draft.Private ?? false, draft.Countdown ?? false, draft.Remind ?? EventReminders.PhoneSetting);
}
