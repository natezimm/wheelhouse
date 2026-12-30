using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Wheelhouse.Api.Data;
using Wheelhouse.Api.Instance;

namespace Wheelhouse.Api.Calendar;

/// <summary>
/// Changes the events of a demo visitor's own copy, which never calls Google: a series is expanded
/// here as Google would expand it, and a copy holds only so many events.
/// </summary>
public sealed class DemoCalendarWriter(WheelhouseDbContext db, IOptions<InstanceOptions> instance, TimeProvider time) : ICalendarWriter
{
    public async Task<EventOutcome> AddAsync(GoogleEventDraft draft, DateOnly startDate, CalendarSource source, string? creationId, CancellationToken cancellationToken)
    {
        var id = creationId ?? Guid.NewGuid().ToString("N");
        var zone = draft.Zone;
        if (RepeatErrors(draft, startDate, Today(zone)) is { } repeatErrors)
        {
            return new EventOutcome.Invalid(repeatErrors);
        }

        var first = draft.Recurrence is null
            ? db.AddEvent(source, draft.AsEvent(id))
            : EventSeries.Occurrences(draft, id, Today(zone).AddDays(CalendarSync.Ahead.Days), zone)
                .Select(occurrence => db.AddEvent(source, occurrence))
                .ToList()[0];
        if (await FullAsync(cancellationToken) is { } full)
        {
            return full;
        }

        await db.SaveChangesAsync(cancellationToken);
        return new EventOutcome.Saved(first, source);
    }

    public async Task<EventOutcome> ChangeAsync(EventChange change, CancellationToken cancellationToken)
    {
        var (row, draft, startDate, _, to, series, newRule, startsSeries) = change;
        if ((startsSeries || newRule) && RepeatErrors(draft, startDate, Today(draft.Zone)) is { } repeatErrors)
        {
            return new EventOutcome.Invalid(repeatErrors);
        }

        if (newRule)
        {
            var onDay = await RepeatAgainAsync(row, draft, to, cancellationToken);
            if (await FullAsync(cancellationToken) is { } full)
            {
                return full;
            }

            await db.SaveEventsAsync(cancellationToken);
            return new EventOutcome.Saved(onDay, to);
        }

        if (series)
        {
            EventSeries.Apply(await db.SeriesOfAsync(row, cancellationToken), draft, draft.Zone);
            await db.MoveSeriesAsync(row, to, cancellationToken);
        }
        else if (startsSeries)
        {
            // The event becomes the series' first occurrence and keeps its id, so the screen's event stays put.
            // Notes left out of the request stay the event's notes, in every occurrence.
            var newSeries = EventSeries.Occurrences(
                draft.KeepingFrom(row),
                row.GoogleEventId,
                Today(draft.Zone).AddDays(CalendarSync.Ahead.Days), draft.Zone).ToList();
            for (var n = 0; n < newSeries.Count; n++)
            {
                var occurrenceRow = row;
                if (n > 0)
                {
                    occurrenceRow = new EventInstance { Id = Guid.CreateVersion7(), FamilyId = row.FamilyId, GoogleEventId = "", Title = "" };
                    db.EventInstances.Add(occurrenceRow);
                }

                occurrenceRow.GoogleEventId = newSeries[n].Id;
                occurrenceRow.CalendarSourceId = to.Id;
                CalendarSync.CopyTo(occurrenceRow, newSeries[n]);
            }
        }
        else
        {
            CalendarSync.CopyTo(row, draft.KeepingFrom(row).AsEvent(row.GoogleEventId, row.RecurringEventId));
            row.CalendarSourceId = to.Id;
        }

        if (await FullAsync(cancellationToken) is { } tooMany)
        {
            return tooMany;
        }

        await db.SaveEventsAsync(cancellationToken);
        return db.IsGone(row) ? new EventOutcome.Missing() : new EventOutcome.Saved(row, to);
    }

    public async Task<EventOutcome?> SplitAsync(EventChange change, string? newSeriesId, CancellationToken cancellationToken)
    {
        var (row, to) = (change.Row, change.To);
        // Notes and people left out of the request stay the event's in the new series.
        var draft = change.Draft.KeepingFrom(row);
        var zone = draft.Zone;
        var day = EventSeries.DayOf(row, zone);
        var rows = await db.SeriesOfAsync(row, cancellationToken);
        var first = rows.Min(e => EventSeries.DayOf(e, zone));
        if (day <= first)
        {
            return null;
        }

        if (RepeatRules.Parse(row.Recurrence, zone) is not { } rule)
        {
            return new EventOutcome.Invalid(EventSeries.SplitErrors());
        }

        var (before, after) = EventSeries.SplitRule(rule, first, day, draft, row.IsAllDay, zone);
        db.EndSeries(rows, day, before, zone);
        var newRows = EventSeries.Occurrences(draft with { Recurrence = after }, newSeriesId ?? Guid.NewGuid().ToString("N"),
                Today(zone).AddDays(CalendarSync.Ahead.Days), zone)
            .Select(occurrence => db.AddEvent(to, occurrence))
            .ToList();
        if (await FullAsync(cancellationToken) is { } full)
        {
            return full;
        }

        await db.SaveEventsAsync(cancellationToken);
        return new EventOutcome.Saved(newRows[0], to);
    }

    public async Task<EventOutcome> DeleteAsync(EventInstance row, CalendarSource source, bool series, CancellationToken cancellationToken)
    {
        db.EventInstances.RemoveRange(series ? await db.SeriesOfAsync(row, cancellationToken) : [row]);
        await db.SaveEventsAsync(cancellationToken);
        return new EventOutcome.Deleted();
    }

    public async Task<EventOutcome?> EndAsync(EventInstance row, CalendarSource source, CancellationToken cancellationToken)
    {
        var zone = TimeZoneInfo.FindSystemTimeZoneById(await db.Families.Select(f => f.TimeZone).SingleAsync(cancellationToken));
        var day = EventSeries.DayOf(row, zone);
        var rows = await db.SeriesOfAsync(row, cancellationToken);
        if (day <= rows.Min(e => EventSeries.DayOf(e, zone)))
        {
            return null;
        }

        var before = RepeatRules.Parse(row.Recurrence, zone) is { } rule
            ? RepeatRules.Format(rule with { Count = null, Until = day.AddDays(-1) }, row.IsAllDay, zone)
            : row.Recurrence!;
        db.EndSeries(rows, day, before, zone);
        await db.SaveEventsAsync(cancellationToken);
        return new EventOutcome.Deleted();
    }

    /// <summary>
    /// Gives a demo series <paramref name="draft"/>'s new rule, expanded again from its first cached
    /// event, keeping the rows of the days it still falls on. Answers the occurrence on
    /// <paramref name="row"/>'s day, or the series' first when the new rule skips that day.
    /// </summary>
    private async Task<EventInstance> RepeatAgainAsync(EventInstance row, GoogleEventDraft draft, CalendarSource to, CancellationToken cancellationToken)
    {
        var zone = draft.Zone;
        var rows = await db.SeriesOfAsync(row, cancellationToken);
        var byDay = new Dictionary<DateOnly, EventInstance>();
        var doubled = rows.Where(e => !byDay.TryAdd(EventSeries.DayOf(e, zone), e)).ToList();
        var first = byDay.Keys.Min();
        var master = EventSeries.MasterDraft(new GoogleEvent("", null, "", null, null, null, first, first), draft, zone);
        var all = new List<EventInstance>();
        foreach (var occurrence in EventSeries.Occurrences(master, row.RecurringEventId!, Today(zone).AddDays(CalendarSync.Ahead.Days), zone))
        {
            var day = occurrence.StartDate ?? EventSeries.DayOf(occurrence.StartsAt!.Value, zone);
            if (!byDay.Remove(day, out var occurrenceRow))
            {
                // A new event of the series takes the changed event's notes unless the change gives new ones.
                occurrenceRow = new EventInstance { Id = Guid.CreateVersion7(), FamilyId = row.FamilyId, GoogleEventId = occurrence.Id, Title = "", Description = row.Description, MemberIds = row.MemberIds, IsPrivate = row.IsPrivate, Countdown = row.Countdown, Remind = row.Remind };
                db.EventInstances.Add(occurrenceRow);
            }

            var kept = draft.KeepingFrom(occurrenceRow);
            CalendarSync.CopyTo(occurrenceRow, occurrence with
            {
                Id = occurrenceRow.GoogleEventId, Description = kept.Description, MemberIds = kept.MemberIds,
                Private = kept.Private!.Value, Countdown = kept.Countdown!.Value, Remind = kept.Remind!.Value,
            });
            occurrenceRow.CalendarSourceId = to.Id;
            all.Add(occurrenceRow);
        }

        db.EventInstances.RemoveRange([.. byDay.Values, .. doubled]);
        var onDay = EventSeries.DayOf(row, zone);
        return all.FirstOrDefault(e => EventSeries.DayOf(e, zone) == onDay) ?? all[0];
    }

    private DateOnly Today(TimeZoneInfo zone) => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(time.GetUtcNow(), zone).DateTime);

    /// <summary>
    /// What is wrong with a series starting on <paramref name="first"/>. The demo expands a series
    /// itself, and like Google's sync window it keeps the last <see cref="CalendarSync.Behind"/> and no
    /// more, so an old start cannot fill a copy with years of occurrences in one request.
    /// </summary>
    private static Dictionary<string, string[]>? RepeatErrors(GoogleEventDraft draft, DateOnly first, DateOnly today)
    {
        var earliest = today.AddDays(-CalendarSync.Behind.Days);
        return draft.Recurrence is not null && first < earliest
            ? new() { ["startDate"] = [$"In the demo a repeating event starts on {earliest:MMMM d, yyyy} or later."] }
            : null;
    }

    /// <summary>
    /// A refusal when saving would leave the visitor's copy holding more than
    /// <see cref="InstanceOptions.MaxDemoEvents"/> events; nothing is saved then. Rate limits
    /// bound how often a visitor writes, this how much they keep.
    /// </summary>
    private async Task<EventOutcome?> FullAsync(CancellationToken cancellationToken)
    {
        var entries = db.ChangeTracker.Entries<EventInstance>().ToList();
        var growth = entries.Count(e => e.State == EntityState.Added) - entries.Count(e => e.State == EntityState.Deleted);
        if (growth <= 0 || await db.EventInstances.CountAsync(cancellationToken) + growth <= instance.Value.MaxDemoEvents)
        {
            return null;
        }

        db.ChangeTracker.Clear();
        return new EventOutcome.Invalid(new Dictionary<string, string[]>
        {
            ["recurrence"] = [$"The demo keeps up to {instance.Value.MaxDemoEvents} events. Delete some, or repeat this less often."],
        });
    }
}
