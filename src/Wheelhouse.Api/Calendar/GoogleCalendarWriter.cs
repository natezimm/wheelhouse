using Microsoft.EntityFrameworkCore;
using Wheelhouse.Api.Data;

namespace Wheelhouse.Api.Calendar;

/// <summary>
/// Changes the family's events in Google Calendar, which stays the source of truth: each change is
/// written to Google first, with the cached version's etag so a change made elsewhere in the
/// meantime is never overwritten, and the cache then takes what Google stored.
/// </summary>
public sealed class GoogleCalendarWriter(
    WheelhouseDbContext db,
    GoogleTokens tokens,
    IGoogleCalendar google,
    CalendarSync sync,
    CalendarSyncTrigger syncSoon,
    ILogger<GoogleCalendarWriter> logger) : ICalendarWriter
{
    public async Task<EventOutcome> AddAsync(GoogleEventDraft draft, DateOnly startDate, CalendarSource source, string? creationId, CancellationToken cancellationToken)
    {
        draft = draft with { Id = creationId };
        var write = await GoogleWrite.StartAsync(db, tokens, google, logger, cancellationToken);
        if (write.Problem is { } problem)
        {
            return problem;
        }

        // From here on the change may be in Google, so it is finished even if the screen goes away.
        cancellationToken = CancellationToken.None;
        GoogleEvent stored;
        try
        {
            stored = await google.InsertEventAsync(write.AccessToken, source.GoogleCalendarId, draft, cancellationToken);
        }
        catch (Exception exception) when (GoogleWrite.IsProblem(exception))
        {
            return await write.ProblemFor(exception, source, cancellationToken);
        }

        if (draft.Recurrence is null)
        {
            var row = db.AddEvent(source, stored);
            await db.SaveEventsAsync(cancellationToken);
            return new EventOutcome.Saved(row, source);
        }

        // Google expands the series; reading the calendar again brings in its occurrences.
        await ListAsync([source], write.AccessToken, cancellationToken);

        var firstOccurrence = await db.EventInstances
            .Where(e => e.CalendarSourceId == source.Id && e.RecurringEventId == stored.Id)
            .OrderBy(e => e.StartDate).ThenBy(e => e.StartsAt)
            .FirstOrDefaultAsync(cancellationToken);
        if (firstOccurrence is null)
        {
            // Until the next sync replaces it, the series shows as its first event.
            firstOccurrence = db.AddEvent(source, stored with { RecurringEventId = stored.Id });
            await db.SaveEventsAsync(cancellationToken);
        }

        return new EventOutcome.Saved(firstOccurrence, source);
    }

    public async Task<EventOutcome> ChangeAsync(EventChange change, CancellationToken cancellationToken)
    {
        var (row, draft, startDate, from, to, series, _, startsSeries) = change;
        var write = await GoogleWrite.StartAsync(db, tokens, google, logger, cancellationToken);
        if (write.Problem is { } problem)
        {
            return problem;
        }

        // From here on the change may be in Google, so it is finished even if the screen goes away.
        cancellationToken = CancellationToken.None;
        try
        {
            if (series)
            {
                // The series is changed through its first event, so the occurrence on screen is checked by hand.
                var current = await google.GetEventAsync(write.AccessToken, from.GoogleCalendarId, row.GoogleEventId, cancellationToken);
                var master = await google.GetEventAsync(write.AccessToken, from.GoogleCalendarId, row.RecurringEventId!, cancellationToken);
                if (current?.ETag != row.ETag || master is null)
                {
                    return await write.ShowAsync(row, from, master is null ? null : current, cancellationToken) is { } shown
                        ? new EventOutcome.Changed(shown)
                        : new EventOutcome.Missing();
                }

                var masterDraft = EventSeries.MasterDraft(master, draft, draft.Zone);
                if (from == to)
                {
                    await google.PatchEventAsync(write.AccessToken, from.GoogleCalendarId, master.Id, master.ETag, masterDraft, cancellationToken);
                }
                else if (await write.MoveAndChangeAsync(master.Id, from, to, masterDraft) is { Changed: false } half)
                {
                    // Every occurrence has a new version, wherever the series is now.
                    if (!await ListAsync([from, to], write.AccessToken, cancellationToken) && half.In == to)
                    {
                        await db.MoveSeriesAsync(row, to, cancellationToken);
                        await db.SaveEventsAsync(cancellationToken);
                    }

                    return HalfMoved(half, from, to);
                }
            }
            else
            {
                GoogleEvent stored;
                if (from == to)
                {
                    stored = await google.PatchEventAsync(write.AccessToken, from.GoogleCalendarId, row.GoogleEventId, row.ETag, draft, cancellationToken);
                }
                else
                {
                    // A move has no version to check, so the event is looked at first.
                    var current = await google.GetEventAsync(write.AccessToken, from.GoogleCalendarId, row.GoogleEventId, cancellationToken);
                    if (current?.ETag != row.ETag)
                    {
                        return await write.ShowAsync(row, from, current, cancellationToken) is { } shown
                            ? new EventOutcome.Changed(shown)
                            : new EventOutcome.Missing();
                    }

                    var moved = await write.MoveAndChangeAsync(row.GoogleEventId, from, to, draft);
                    if (!moved.Changed)
                    {
                        CalendarSync.CopyTo(row, moved.Event);
                        row.CalendarSourceId = moved.In.Id;
                        await db.SaveEventsAsync(cancellationToken);
                        return HalfMoved(moved, from, to);
                    }

                    stored = moved.Event;
                }

                CalendarSync.CopyTo(row, startsSeries ? stored with { RecurringEventId = stored.Id } : stored);
                row.CalendarSourceId = to.Id;
                if (!startsSeries)
                {
                    await db.SaveEventsAsync(cancellationToken);
                    return db.IsGone(row) ? new EventOutcome.Missing() : new EventOutcome.Saved(row, to);
                }
            }
        }
        catch (GoogleEventChangedException)
        {
            var (current, unread) = await write.RefreshAsync(row, from, cancellationToken);
            return unread is not null ? unread : current is not null ? new EventOutcome.Changed(current) : new EventOutcome.Missing();
        }
        catch (GoogleEventGoneException)
        {
            db.EventInstances.Remove(row);
            await db.SaveEventsAsync(cancellationToken);
            return new EventOutcome.Missing();
        }
        catch (Exception exception) when (GoogleWrite.IsProblem(exception))
        {
            return await write.ProblemFor(exception, from, cancellationToken);
        }

        // Google gives every occurrence a new version, and new ids when the times changed, so the
        // calendars are read again; a new series is read for its occurrences. The answer is the
        // occurrence on the day that was on screen.
        var zone = draft.Zone;
        var (seriesId, day) = (row.RecurringEventId!, startsSeries ? startDate : EventSeries.DayOf(row, zone));
        if (!await ListAsync(from == to ? [from] : [from, to], write.AccessToken, cancellationToken))
        {
            var startedAs = startsSeries ? row : null;
            db.ChangeTracker.Clear();
            var cached = await db.EventInstances.SingleOrDefaultAsync(e => e.Id == change.Row.Id, cancellationToken);
            // Without its row, taken away by another save meanwhile, what is cached of the series now is the answer.
            if (cached is not null && startedAs is not null)
            {
                row = cached;
                // Until the next sync brings in its occurrences, the new series shows as its first event.
                CalendarSync.CopyTo(row, new GoogleEvent(row.GoogleEventId, seriesId, startedAs.Title, startedAs.Location,
                    startedAs.StartsAt, startedAs.EndsAt, startedAs.StartDate, startedAs.EndDate, startedAs.ETag,
                    startedAs.Description, draft.Recurrence, startedAs.MemberIds, startedAs.IsPrivate, startedAs.Countdown, startedAs.Remind));
                row.CalendarSourceId = to.Id;
            }
            else if (cached is not null)
            {
                row = cached;
                EventSeries.Apply(await db.SeriesOfAsync(row, cancellationToken), draft, zone);
                await db.MoveSeriesAsync(row, to, cancellationToken);
            }

            await db.SaveEventsAsync(cancellationToken);
        }

        var occurrences = await db.EventInstances
            .Where(e => e.CalendarSourceId == to.Id && e.RecurringEventId == seriesId)
            .OrderBy(e => e.StartDate).ThenBy(e => e.StartsAt)
            .ToListAsync(cancellationToken);
        var answer = occurrences.FirstOrDefault(e => EventSeries.DayOf(e, zone) == day) ?? occurrences.FirstOrDefault();
        return answer is null ? new EventOutcome.Missing() : new EventOutcome.Saved(answer, to);
    }

    public async Task<EventOutcome?> SplitAsync(EventChange change, string? newSeriesId, CancellationToken cancellationToken)
    {
        var (row, from, to) = (change.Row, change.From, change.To);
        // Notes and people left out of the request stay the event's in the new series.
        var draft = change.Draft.KeepingFrom(row);
        var zone = draft.Zone;
        var day = EventSeries.DayOf(row, zone);
        var write = await GoogleWrite.StartAsync(db, tokens, google, logger, cancellationToken);
        if (write.Problem is { } problem)
        {
            return problem;
        }

        // From here on the change may be in Google, so it is finished even if the screen goes away.
        cancellationToken = CancellationToken.None;
        GoogleEvent stored = null!;
        string before;
        var undone = false;
        try
        {
            var current = await google.GetEventAsync(write.AccessToken, from.GoogleCalendarId, row.GoogleEventId, cancellationToken);
            var master = await google.GetEventAsync(write.AccessToken, from.GoogleCalendarId, row.RecurringEventId!, cancellationToken);
            if (current?.ETag != row.ETag || master is null)
            {
                return await write.ShowAsync(row, from, master is null ? null : current, cancellationToken) is { } shown
                    ? new EventOutcome.Changed(shown)
                    : new EventOutcome.Missing();
            }

            var first = master.StartDate ?? EventSeries.DayOf(master.StartsAt!.Value, zone);
            if (day <= first)
            {
                return null;
            }

            if (RepeatRules.Parse(master.Recurrence, zone) is not { } rule)
            {
                return new EventOutcome.Invalid(EventSeries.SplitErrors());
            }

            (before, var after) = EventSeries.SplitRule(rule, first, day, draft, master.StartDate is not null, zone);
            // The new series goes in first, so a failure never loses events. It has the screen's
            // operation id, so a retry finds the series it already made instead of adding another.
            stored = await google.InsertEventAsync(write.AccessToken, to.GoogleCalendarId, draft with { Recurrence = after, Id = newSeriesId }, cancellationToken);
            try
            {
                await google.PatchEventAsync(write.AccessToken, from.GoogleCalendarId, master.Id, master.ETag,
                    new GoogleEventDraft(master.Title, master.Location, master.StartsAt, master.EndsAt, master.StartDate, master.EndDate, draft.TimeZone, Recurrence: before),
                    cancellationToken);
            }
            catch (Exception exception) when (exception is GoogleEventChangedException or GoogleEventGoneException || GoogleWrite.IsProblem(exception))
            {
                // The old series may still run on, and the new one would show every later event twice.
                // It is taken back out only when the old one surely was not ended: Google refused the
                // change, or still has the version it was made against. Otherwise the screen's retry,
                // with the same id, finishes the split.
                undone = await UndoInsertAsync(exception is GoogleEventChangedException or GoogleEventGoneException);
                throw;
            }

            async Task<bool> UndoInsertAsync(bool refused)
            {
                try
                {
                    if (!refused && (await google.GetEventAsync(write.AccessToken, from.GoogleCalendarId, master.Id, CancellationToken.None))?.ETag != master.ETag)
                    {
                        return false;
                    }

                    await google.DeleteEventAsync(write.AccessToken, to.GoogleCalendarId, stored.Id, etag: null, CancellationToken.None);
                    return true;
                }
                catch (Exception undo) when (GoogleWrite.IsProblem(undo) || undo is GoogleEventChangedException)
                {
                    logger.LogWarning(undo, "Could not take back the new series of a split that failed; a retry finishes the split.");
                    return false;
                }
            }
        }
        catch (Exception exception) when (exception is GoogleEventChangedException or GoogleEventGoneException)
        {
            var (current, unread) = await write.RefreshAsync(row, from, cancellationToken);
            return unread is not null ? unread : current is not null ? new EventOutcome.Changed(current) : new EventOutcome.Missing();
        }
        catch (Exception exception) when (GoogleWrite.IsProblem(exception))
        {
            // Nothing changed in Google, so the screen may save again as a new change.
            return undone
                ? new EventOutcome.Refused(StatusCodes.Status409Conflict, "Google couldn't finish this change, so nothing changed. Try again.")
                : await write.ProblemFor(exception, from, cancellationToken);
        }

        if (!await ListAsync(from == to ? [from] : [from, to], write.AccessToken, cancellationToken))
        {
            db.ChangeTracker.Clear();
            db.EndSeries(await db.SeriesOfAsync(row, cancellationToken), day, before, zone);
            // Until the next sync brings in its occurrences, the new series shows as its first event.
            db.AddEvent(to, stored with { RecurringEventId = stored.Id });
            await db.SaveEventsAsync(cancellationToken);
        }

        var answer = await db.EventInstances
            .Where(e => e.CalendarSourceId == to.Id && e.RecurringEventId == stored.Id)
            .OrderBy(e => e.StartDate).ThenBy(e => e.StartsAt)
            .FirstOrDefaultAsync(cancellationToken);
        return answer is null ? new EventOutcome.Missing() : new EventOutcome.Saved(answer, to);
    }

    public async Task<EventOutcome> DeleteAsync(EventInstance row, CalendarSource source, bool series, CancellationToken cancellationToken)
    {
        var write = await GoogleWrite.StartAsync(db, tokens, google, logger, cancellationToken);
        if (write.Problem is { } problem)
        {
            return problem;
        }

        // From here on the change may be in Google, so it is finished even if the screen goes away.
        cancellationToken = CancellationToken.None;
        try
        {
            if (series)
            {
                var current = await google.GetEventAsync(write.AccessToken, source.GoogleCalendarId, row.GoogleEventId, cancellationToken);
                if (current is not null && current.ETag != row.ETag)
                {
                    return new EventOutcome.Changed((await write.ShowAsync(row, source, current, cancellationToken))!);
                }

                await google.DeleteEventAsync(write.AccessToken, source.GoogleCalendarId, row.RecurringEventId!, etag: null, cancellationToken);
            }
            else
            {
                await google.DeleteEventAsync(write.AccessToken, source.GoogleCalendarId, row.GoogleEventId, row.ETag, cancellationToken);
            }
        }
        catch (GoogleEventChangedException)
        {
            var (current, unread) = await write.RefreshAsync(row, source, cancellationToken);
            return unread is not null ? unread : current is not null ? new EventOutcome.Changed(current) : new EventOutcome.Deleted();
        }
        catch (Exception exception) when (GoogleWrite.IsProblem(exception))
        {
            return await write.ProblemFor(exception, source, cancellationToken);
        }

        db.EventInstances.RemoveRange(series ? await db.SeriesOfAsync(row, cancellationToken) : [row]);
        await db.SaveEventsAsync(cancellationToken);

        return new EventOutcome.Deleted();
    }

    public async Task<EventOutcome?> EndAsync(EventInstance row, CalendarSource source, CancellationToken cancellationToken)
    {
        var timeZone = await db.Families.Select(f => f.TimeZone).SingleAsync(cancellationToken);
        var zone = TimeZoneInfo.FindSystemTimeZoneById(timeZone);
        var day = EventSeries.DayOf(row, zone);
        var rows = await db.SeriesOfAsync(row, cancellationToken);
        string before;
        var write = await GoogleWrite.StartAsync(db, tokens, google, logger, cancellationToken);
        if (write.Problem is { } problem)
        {
            return problem;
        }

        // From here on the change may be in Google, so it is finished even if the screen goes away.
        cancellationToken = CancellationToken.None;
        try
        {
            var current = await google.GetEventAsync(write.AccessToken, source.GoogleCalendarId, row.GoogleEventId, cancellationToken);
            var master = await google.GetEventAsync(write.AccessToken, source.GoogleCalendarId, row.RecurringEventId!, cancellationToken);
            if (current is null || master is null)
            {
                db.EventInstances.Remove(row);
                await db.SaveEventsAsync(cancellationToken);
                return new EventOutcome.Deleted();
            }

            if (current.ETag != row.ETag)
            {
                return new EventOutcome.Changed((await write.ShowAsync(row, source, current, cancellationToken))!);
            }

            var first = master.StartDate ?? EventSeries.DayOf(master.StartsAt!.Value, zone);
            if (day <= first)
            {
                return null;
            }

            if (RepeatRules.Parse(master.Recurrence, zone) is not { } rule)
            {
                return new EventOutcome.Invalid(EventSeries.SplitErrors());
            }

            before = RepeatRules.Format(rule with { Count = null, Until = day.AddDays(-1) }, master.StartDate is not null, zone);
            await google.PatchEventAsync(write.AccessToken, source.GoogleCalendarId, master.Id, master.ETag,
                new GoogleEventDraft(master.Title, master.Location, master.StartsAt, master.EndsAt, master.StartDate, master.EndDate, timeZone, Recurrence: before),
                cancellationToken);
        }
        catch (GoogleEventChangedException)
        {
            var (current, unread) = await write.RefreshAsync(row, source, cancellationToken);
            return unread is not null ? unread : current is not null ? new EventOutcome.Changed(current) : new EventOutcome.Deleted();
        }
        catch (Exception exception) when (GoogleWrite.IsProblem(exception))
        {
            return await write.ProblemFor(exception, source, cancellationToken);
        }

        db.EndSeries(rows, day, before, zone);
        await db.SaveEventsAsync(cancellationToken);
        return new EventOutcome.Deleted();
    }

    /// <summary>
    /// Reads the calendars again after a change to a series, or, when Google or other saves get in
    /// the way, asks the worker to do it soon and answers false for the caller to fill in until then.
    /// </summary>
    private async Task<bool> ListAsync(IReadOnlyList<CalendarSource> sources, string accessToken, CancellationToken cancellationToken)
    {
        try
        {
            if (await sync.ListAsync(sources, accessToken, cancellationToken))
            {
                return true;
            }

            logger.LogWarning("Other saves kept landing while a changed series was read; the next sync brings it in.");
        }
        catch (Exception exception) when (GoogleWrite.IsProblem(exception))
        {
            logger.LogWarning(exception, "Google could not be reached to read a changed series; the next sync brings it in.");
        }

        syncSoon.SyncSoon(sources[0].FamilyId);
        return false;
    }

    /// <summary>What to tell the screen when an event was to be moved and changed, and only part of that could be done.</summary>
    private static EventOutcome.Refused HalfMoved(MovedEvent moved, CalendarSource from, CalendarSource to) => new(StatusCodes.Status409Conflict,
        moved.MoveRefused ? $"Google wouldn't move this to {to.Name}, so nothing changed. Choose another calendar."
            : moved.In == from
            ? "Google couldn't finish this change, so nothing changed. Try again."
            : $"Google moved this to {moved.In.Name} but couldn't save the other changes. Close it, then make them again.");
}
