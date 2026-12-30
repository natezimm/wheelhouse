using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Npgsql;
using Wheelhouse.Api.Auth;
using Wheelhouse.Api.Data;
using Wheelhouse.Api.Instance;

namespace Wheelhouse.Api.Calendar;

/// <summary>
/// Adding, changing and deleting events from the wall or a phone. Google Calendar stays the
/// source of truth: each change is written to Google first, with the cached version's etag so a
/// change made elsewhere in the meantime is never overwritten, and the cache then takes what
/// Google stored. The demo never calls Google, so its changes go straight to the visitor's copy.
/// </summary>
/// <remarks>
/// Anyone signed in to the family may do this, a paired wall included: the plan has events
/// added from the wall, and kids have no sign-in of their own. A change or delete with
/// <c>?series=true</c> applies to every event of a repeating series (<see cref="EventSeries"/>),
/// and <c>?following=true</c> to an event and every later one, which then become a series of their own.
/// </remarks>
public static class EventEndpoints
{
    public const int MaxTitle = 255;

    public const int MaxLocation = 255;

    /// <summary>The longest notes a screen may write; Google's own limit is far higher.</summary>
    public const int MaxDescription = EventInstance.MaxDescription;

    /// <summary>The longest an event may run, in days: about five years, which catches a mistyped year.</summary>
    public const int MaxDays = 5 * 366;

    public static IEndpointRouteBuilder MapCalendarEvents(this IEndpointRouteBuilder app)
    {
        var events = app.MapGroup("/api/calendar/events").RequireAuthorization(Policies.Family);
        // Whatever event an answer carries, a conflict's included, a display sees a private one only as busy.
        events.AddEndpointFilter(async (context, next) =>
        {
            var result = await next(context);
            if (!context.HttpContext.User.IsDisplay())
            {
                return result;
            }

            return (result is INestedHttpResult nested ? nested.Result : result) switch
            {
                Ok<EventResponse> { Value: { } shown } => TypedResults.Ok(shown.For(display: true)),
                Created<EventResponse> { Value: { } shown } created => TypedResults.Created(created.Location, shown.For(display: true)),
                Conflict<EventResponse> { Value: { } shown } => TypedResults.Conflict(shown.For(display: true)),
                _ => result,
            };
        });
        events.MapPost("", Add);
        events.MapPut("{id:guid}", Change);
        events.MapDelete("{id:guid}", Delete);

        return app;
    }

    /// <summary>Adds an event, or a series of them. A series answers with its first event.</summary>
    private static async Task<Results<Created<EventResponse>, ValidationProblem, ProblemHttpResult, NotFound>> Add(
        EventRequest request,
        WheelhouseDbContext db,
        ICurrentFamily family,
        GoogleTokens tokens,
        IGoogleCalendar google,
        CalendarSync sync,
        CalendarSyncTrigger syncSoon,
        TimeProvider time,
        IOptions<InstanceOptions> instance,
        ILogger<GoogleConnection> logger,
        ClaimsPrincipal user,
        CancellationToken cancellationToken)
    {
        // Only a parent says what is private.
        request = user.IsDisplay() ? request with { Private = null } : request;
        if (family.Id is not { } familyId)
        {
            return TypedResults.NotFound();
        }

        var (draft, errors) = await DraftAsync(request, db, cancellationToken);
        var source = await db.CalendarSources.SingleOrDefaultAsync(s => s.Id == request.CalendarId, cancellationToken);
        errors ??= WritableErrors(source);
        if (errors is not null)
        {
            return TypedResults.ValidationProblem(errors);
        }

        var creationId = request.CreationId is { } key ? EventIdentity.ForCreation(familyId, key) : null;
        // Serialize retries across API processes. The transaction also keeps revision and cache
        // changes atomic; Google enforces the same stable id if a cancellation rolled this back.
        await using var creationTransaction = creationId is not null
            ? await db.Database.BeginTransactionAsync(cancellationToken) : null;
        if (creationId is not null)
        {
            var lockKey = BitConverter.ToInt64(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(creationId)));
            await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock({lockKey})", cancellationToken);
            var existing = await db.EventInstances
                .Where(e => e.GoogleEventId == creationId || e.RecurringEventId == creationId)
                .OrderBy(e => e.StartDate).ThenBy(e => e.StartsAt).FirstOrDefaultAsync(cancellationToken);
            if (existing is not null)
            {
                var originalSource = await db.CalendarSources.SingleAsync(s => s.Id == existing.CalendarSourceId, cancellationToken);
                await creationTransaction!.CommitAsync(cancellationToken);
                return TypedResults.Created($"/api/calendar/events/{existing.Id}", EventResponse.From(existing, originalSource));
            }
        }

        draft = draft! with { Id = creationId };
        EventInstance RowFor(GoogleEvent stored)
        {
            var row = new EventInstance
            {
                Id = Guid.CreateVersion7(),
                FamilyId = familyId,
                CalendarSourceId = source!.Id,
                GoogleEventId = stored.Id,
                Title = "",
            };
            CalendarSync.CopyTo(row, stored);
            db.EventInstances.Add(row);
            return row;
        }

        if (IsDemo(instance))
        {
            var id = creationId ?? Guid.NewGuid().ToString("N");
            var zone = Zone(draft);
            if (DemoRepeatErrors(draft, request.StartDate, Today(time, zone)) is { } repeatErrors)
            {
                return TypedResults.ValidationProblem(repeatErrors);
            }

            var first = draft.Recurrence is null
                ? RowFor(new GoogleEvent(id, null, draft.Title, draft.Location, draft.StartsAt, draft.EndsAt, draft.StartDate, draft.EndDate,
                    Description: draft.Description, MemberIds: draft.MemberIds, Private: draft.Private ?? false, Countdown: draft.Countdown ?? false, Remind: draft.Remind ?? EventReminders.PhoneSetting))
                : EventSeries.Occurrences(draft, id, Today(time, zone).AddDays(CalendarSync.Ahead.Days), zone)
                    .Select(RowFor)
                    .ToList()[0];
            if (await DemoFullAsync(db, instance, cancellationToken) is { } full)
            {
                return full;
            }

            await db.SaveChangesAsync(cancellationToken);
            if (creationTransaction is not null) await creationTransaction.CommitAsync(cancellationToken);
            return TypedResults.Created($"/api/calendar/events/{first.Id}", EventResponse.From(first, source!));
        }

        var write = await GoogleWrite.StartAsync(db, tokens, google, logger, cancellationToken);
        if (write.Problem is { } problem)
        {
            if (creationTransaction is not null) await creationTransaction.CommitAsync(cancellationToken);
            return problem;
        }

        // From here on the change may be in Google, so it is finished even if the screen goes away.
        cancellationToken = CancellationToken.None;
        GoogleEvent stored;
        try
        {
            stored = await google.InsertEventAsync(write.AccessToken!, source!.GoogleCalendarId, draft, cancellationToken);
        }
        catch (Exception exception) when (GoogleWrite.IsProblem(exception))
        {
            var refusal = await write.ProblemFor(exception, source!, cancellationToken);
            if (creationTransaction is not null) await creationTransaction.CommitAsync(cancellationToken);
            return refusal;
        }

        if (draft.Recurrence is null)
        {
            var row = RowFor(stored);
            await SaveAsync(db, cancellationToken);
            if (creationTransaction is not null) await creationTransaction.CommitAsync(cancellationToken);
            return TypedResults.Created($"/api/calendar/events/{row.Id}", EventResponse.From(row, source));
        }

        // Google expands the series; reading the calendar again brings in its occurrences.
        await ListAsync([source], write.AccessToken!, sync, syncSoon, logger, cancellationToken);

        var firstOccurrence = await db.EventInstances
            .Where(e => e.CalendarSourceId == source.Id && e.RecurringEventId == stored.Id)
            .OrderBy(e => e.StartDate).ThenBy(e => e.StartsAt)
            .FirstOrDefaultAsync(cancellationToken);
        if (firstOccurrence is null)
        {
            // Until the next sync replaces it, the series shows as its first event.
            firstOccurrence = RowFor(stored with { RecurringEventId = stored.Id });
            await SaveAsync(db, cancellationToken);
        }

        if (creationTransaction is not null) await creationTransaction.CommitAsync(cancellationToken);
        return TypedResults.Created($"/api/calendar/events/{firstOccurrence.Id}", EventResponse.From(firstOccurrence, source));
    }

    /// <summary>
    /// Changes an event, or one occurrence of a repeating one, or with <paramref name="series"/>
    /// every event of its series. A different calendar moves it, which Google allows only for a
    /// whole event or series, so an occurrence on its own stays in its calendar. A rule on an
    /// event that does not repeat yet makes it the first event of a new series; a new rule for a
    /// whole series replaces its rule, and Google then expands it again from the series' first
    /// event. Answers 409 with the event as Google has it now when it changed there first.
    /// </summary>
    private static async Task<Results<Ok<EventResponse>, Conflict<EventResponse>, ValidationProblem, ProblemHttpResult, NotFound>> Change(
        Guid id,
        EventRequest request,
        WheelhouseDbContext db,
        GoogleTokens tokens,
        IGoogleCalendar google,
        CalendarSync sync,
        CalendarSyncTrigger syncSoon,
        TimeProvider time,
        IOptions<InstanceOptions> instance,
        ILogger<GoogleConnection> logger,
        ClaimsPrincipal user,
        CancellationToken cancellationToken,
        bool series = false,
        bool following = false)
    {
        var row = await db.EventInstances.SingleOrDefaultAsync(e => e.Id == id, cancellationToken);
        if (row is null)
        {
            return TypedResults.NotFound();
        }

        if (user.IsDisplay())
        {
            if (await TouchesPrivateAsync(row, series || following, db, cancellationToken))
            {
                return PrivateOnDisplay();
            }

            request = request with { Private = null };
        }

        if (await StaleAsync(row, request.Version, db, cancellationToken) is { } stale)
        {
            return stale;
        }

        series &= row.RecurringEventId is not null;
        following &= row.RecurringEventId is not null && !series;
        var (draft, errors) = await DraftAsync(request, db, cancellationToken);
        var rule = draft?.Recurrence;
        var startsSeries = row.RecurringEventId is null && rule is not null;
        // A rule sent with a change to one occurrence is ignored: an occurrence has no rule of its own.
        var newRule = series && rule is not null && rule != row.Recurrence;
        if (draft is not null)
        {
            draft = draft with { Recurrence = startsSeries || newRule || following ? rule : null };
        }

        var sources = await db.CalendarSources
            .Where(s => s.Id == row.CalendarSourceId || s.Id == request.CalendarId)
            .ToDictionaryAsync(s => s.Id, cancellationToken);
        var from = sources[row.CalendarSourceId];
        var to = sources.GetValueOrDefault(request.CalendarId);
        errors ??= WritableErrors(from) ?? WritableErrors(to);
        if (errors is null && series)
        {
            errors = EventSeries.Errors(row, request, Zone(draft!));
        }
        else if (errors is null && from != to && row.RecurringEventId is not null && !following)
        {
            errors = new() { ["calendarId"] = ["One event of a series stays in the series' calendar. Change all events to move them."] };
        }

        if (errors is not null)
        {
            return TypedResults.ValidationProblem(errors);
        }

        if (following)
        {
            var newSeriesId = request.CreationId is { } key ? EventIdentity.ForCreation(row.FamilyId, key) : null;
            if (await SplitAsync(row, draft!, newSeriesId, from, to!, db, tokens, google, sync, syncSoon, time, instance, logger, cancellationToken) is { } split)
            {
                return split;
            }

            // The event is its series' first, so it and every later one is the whole series.
            series = true;
            newRule = rule is not null && rule != row.Recurrence;
            if (EventSeries.Errors(row, request, Zone(draft!)) is { } seriesErrors)
            {
                return TypedResults.ValidationProblem(seriesErrors);
            }
        }

        if (IsDemo(instance))
        {
            if ((startsSeries || newRule) && DemoRepeatErrors(draft!, request.StartDate, Today(time, Zone(draft!))) is { } repeatErrors)
            {
                return TypedResults.ValidationProblem(repeatErrors);
            }

            if (newRule)
            {
                var onDay = await RepeatAgainAsync(row, draft!, to!, Today(time, Zone(draft!)), db, cancellationToken);
                if (await DemoFullAsync(db, instance, cancellationToken) is { } full)
                {
                    return full;
                }

                await SaveAsync(db, cancellationToken);
                return TypedResults.Ok(EventResponse.From(onDay, to!));
            }

            if (series)
            {
                EventSeries.Apply(await SeriesOf(row, db, cancellationToken), draft!, Zone(draft!));
                await MoveSeriesAsync(row, to!, db, cancellationToken);
            }
            else if (startsSeries)
            {
                // The event becomes the series' first occurrence and keeps its id, so the screen's event stays put.
                // Notes left out of the request stay the event's notes, in every occurrence.
                var newSeries = EventSeries.Occurrences(
                    draft! with { Description = draft.Description ?? row.Description, MemberIds = draft.MemberIds ?? row.MemberIds, Private = draft.Private ?? row.IsPrivate,
            Countdown = draft.Countdown ?? row.Countdown, Remind = draft.Remind ?? row.Remind },
                    row.GoogleEventId,
                    Today(time, Zone(draft!)).AddDays(CalendarSync.Ahead.Days), Zone(draft!)).ToList();
                for (var n = 0; n < newSeries.Count; n++)
                {
                    var occurrenceRow = row;
                    if (n > 0)
                    {
                        occurrenceRow = new EventInstance { Id = Guid.CreateVersion7(), FamilyId = row.FamilyId, GoogleEventId = "", Title = "" };
                        db.EventInstances.Add(occurrenceRow);
                    }

                    occurrenceRow.GoogleEventId = newSeries[n].Id;
                    occurrenceRow.CalendarSourceId = to!.Id;
                    CalendarSync.CopyTo(occurrenceRow, newSeries[n]);
                }
            }
            else
            {
                CalendarSync.CopyTo(row, new GoogleEvent(row.GoogleEventId, row.RecurringEventId, draft!.Title, draft.Location,
                    draft.StartsAt, draft.EndsAt, draft.StartDate, draft.EndDate, Description: draft.Description ?? row.Description,
                    MemberIds: draft.MemberIds ?? row.MemberIds, Private: draft.Private ?? row.IsPrivate, Countdown: draft.Countdown ?? row.Countdown, Remind: draft.Remind ?? row.Remind));
                row.CalendarSourceId = to!.Id;
            }

            if (await DemoFullAsync(db, instance, cancellationToken) is { } tooMany)
            {
                return tooMany;
            }

            await SaveAsync(db, cancellationToken);
            return IsGone(row, db) ? TypedResults.NotFound() : TypedResults.Ok(EventResponse.From(row, to!));
        }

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
                var current = await google.GetEventAsync(write.AccessToken!, from.GoogleCalendarId, row.GoogleEventId, cancellationToken);
                var master = await google.GetEventAsync(write.AccessToken!, from.GoogleCalendarId, row.RecurringEventId!, cancellationToken);
                if (current?.ETag != row.ETag || master is null)
                {
                    return await write.ShowAsync(row, from, master is null ? null : current, cancellationToken) is { } shown
                        ? TypedResults.Conflict(shown)
                        : TypedResults.NotFound();
                }

                var masterDraft = EventSeries.MasterDraft(master, draft!, Zone(draft!));
                if (from == to)
                {
                    await google.PatchEventAsync(write.AccessToken!, from.GoogleCalendarId, master.Id, master.ETag, masterDraft, cancellationToken);
                }
                else if (await write.MoveAndChangeAsync(master, from, to!, masterDraft) is { Changed: false } half)
                {
                    // Every occurrence has a new version, wherever the series is now.
                    if (!await ListAsync([from, to!], write.AccessToken!, sync, syncSoon, logger, cancellationToken) && half.In == to)
                    {
                        await MoveSeriesAsync(row, to!, db, cancellationToken);
                        await SaveAsync(db, cancellationToken);
                    }

                    return HalfMovedProblem(half, from, to!);
                }
            }
            else
            {
                GoogleEvent stored;
                if (from == to)
                {
                    stored = await google.PatchEventAsync(write.AccessToken!, from.GoogleCalendarId, row.GoogleEventId, row.ETag, draft!, cancellationToken);
                }
                else
                {
                    // A move has no version to check, so the event is looked at first.
                    var current = await google.GetEventAsync(write.AccessToken!, from.GoogleCalendarId, row.GoogleEventId, cancellationToken);
                    if (current?.ETag != row.ETag)
                    {
                        return await write.ShowAsync(row, from, current, cancellationToken) is { } shown
                            ? TypedResults.Conflict(shown)
                            : TypedResults.NotFound();
                    }

                    var moved = await write.MoveAndChangeAsync(current!, from, to!, draft!);
                    if (!moved.Changed)
                    {
                        CalendarSync.CopyTo(row, moved.Event);
                        row.CalendarSourceId = moved.In.Id;
                        await SaveAsync(db, cancellationToken);
                        return HalfMovedProblem(moved, from, to!);
                    }

                    stored = moved.Event;
                }

                CalendarSync.CopyTo(row, startsSeries ? stored with { RecurringEventId = stored.Id } : stored);
                row.CalendarSourceId = to!.Id;
                if (!startsSeries)
                {
                    await SaveAsync(db, cancellationToken);
                    return IsGone(row, db) ? TypedResults.NotFound() : TypedResults.Ok(EventResponse.From(row, to));
                }
            }
        }
        catch (GoogleEventChangedException)
        {
            var (current, unread) = await write.RefreshAsync(row, from, cancellationToken);
            return unread is not null ? unread : current is not null ? TypedResults.Conflict(current) : TypedResults.NotFound();
        }
        catch (GoogleEventGoneException)
        {
            db.EventInstances.Remove(row);
            await SaveAsync(db, cancellationToken);
            return TypedResults.NotFound();
        }
        catch (Exception exception) when (GoogleWrite.IsProblem(exception))
        {
            return await write.ProblemFor(exception, from, cancellationToken);
        }

        // Google gives every occurrence a new version, and new ids when the times changed, so the
        // calendars are read again; a new series is read for its occurrences. The answer is the
        // occurrence on the day that was on screen.
        var zone = Zone(draft!);
        var (seriesId, day) = (row.RecurringEventId!, startsSeries ? request.StartDate : EventSeries.DayOf(row, zone));
        if (!await ListAsync(from == to ? [from] : [from, to!], write.AccessToken!, sync, syncSoon, logger, cancellationToken))
        {
            var startedAs = startsSeries ? row : null;
            db.ChangeTracker.Clear();
            var cached = await db.EventInstances.SingleOrDefaultAsync(e => e.Id == id, cancellationToken);
            // Without its row, taken away by another save meanwhile, what is cached of the series now is the answer.
            if (cached is not null && startedAs is not null)
            {
                row = cached;
                // Until the next sync brings in its occurrences, the new series shows as its first event.
                CalendarSync.CopyTo(row, new GoogleEvent(row.GoogleEventId, seriesId, startedAs.Title, startedAs.Location,
                    startedAs.StartsAt, startedAs.EndsAt, startedAs.StartDate, startedAs.EndDate, startedAs.ETag,
                    startedAs.Description, draft!.Recurrence, startedAs.MemberIds, startedAs.IsPrivate, startedAs.Countdown, startedAs.Remind));
                row.CalendarSourceId = to!.Id;
            }
            else if (cached is not null)
            {
                row = cached;
                EventSeries.Apply(await SeriesOf(row, db, cancellationToken), draft!, zone);
                await MoveSeriesAsync(row, to!, db, cancellationToken);
            }

            await SaveAsync(db, cancellationToken);
        }

        var occurrences = await db.EventInstances
            .Where(e => e.CalendarSourceId == to!.Id && e.RecurringEventId == seriesId)
            .OrderBy(e => e.StartDate).ThenBy(e => e.StartsAt)
            .ToListAsync(cancellationToken);
        var answer = occurrences.FirstOrDefault(e => EventSeries.DayOf(e, zone) == day) ?? occurrences.FirstOrDefault();
        return answer is null ? TypedResults.NotFound() : TypedResults.Ok(EventResponse.From(answer, to!));
    }

    /// <summary>
    /// Deletes an event, or one occurrence of a repeating one, or with <paramref name="series"/>
    /// the whole series. Answers 409 with the event as Google has it now when it changed there
    /// first, so nobody deletes a change they never saw.
    /// </summary>
    private static async Task<Results<NoContent, Conflict<EventResponse>, ValidationProblem, ProblemHttpResult, NotFound>> Delete(
        Guid id,
        WheelhouseDbContext db,
        GoogleTokens tokens,
        IGoogleCalendar google,
        IOptions<InstanceOptions> instance,
        ILogger<GoogleConnection> logger,
        ClaimsPrincipal user,
        CancellationToken cancellationToken,
        bool series = false,
        bool following = false,
        string? version = null)
    {
        var row = await db.EventInstances.SingleOrDefaultAsync(e => e.Id == id, cancellationToken);
        if (row is null)
        {
            return TypedResults.NotFound();
        }

        if (user.IsDisplay() && await TouchesPrivateAsync(row, series || following, db, cancellationToken))
        {
            return PrivateOnDisplay();
        }

        if (await StaleAsync(row, version, db, cancellationToken) is { } stale)
        {
            return stale;
        }

        series &= row.RecurringEventId is not null;
        following &= row.RecurringEventId is not null && !series;
        var source = await db.CalendarSources.SingleAsync(s => s.Id == row.CalendarSourceId, cancellationToken);
        if (WritableErrors(source) is { } errors)
        {
            return TypedResults.ValidationProblem(errors);
        }

        if (following)
        {
            var ended = await EndAsync(row, source, db, tokens, google, instance, logger, cancellationToken);
            if (ended is not null)
            {
                return ended;
            }

            // The event is its series' first, so it and every later one is the whole series.
            series = true;
        }

        if (!IsDemo(instance))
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
                    var current = await google.GetEventAsync(write.AccessToken!, source.GoogleCalendarId, row.GoogleEventId, cancellationToken);
                    if (current is not null && current.ETag != row.ETag)
                    {
                        return TypedResults.Conflict((await write.ShowAsync(row, source, current, cancellationToken))!);
                    }

                    await google.DeleteEventAsync(write.AccessToken!, source.GoogleCalendarId, row.RecurringEventId!, etag: null, cancellationToken);
                }
                else
                {
                    await google.DeleteEventAsync(write.AccessToken!, source.GoogleCalendarId, row.GoogleEventId, row.ETag, cancellationToken);
                }
            }
            catch (GoogleEventChangedException)
            {
                var (current, unread) = await write.RefreshAsync(row, source, cancellationToken);
                return unread is not null ? unread : current is not null ? TypedResults.Conflict(current) : TypedResults.NoContent();
            }
            catch (Exception exception) when (GoogleWrite.IsProblem(exception))
            {
                return await write.ProblemFor(exception, source, cancellationToken);
            }
        }

        db.EventInstances.RemoveRange(series ? await SeriesOf(row, db, cancellationToken) : [row]);
        await SaveAsync(db, cancellationToken);

        return TypedResults.NoContent();
    }

    /// <summary>
    /// Changes <paramref name="row"/> and every later event of its series: the series is ended the day
    /// before, and a new series starts with the change, repeating by the request's rule or, without
    /// one, the old rule with whatever count it had left. Answers the new series' first event, or null
    /// when the row is the series' first, so the change is for the whole series.
    /// </summary>
    private static async Task<Results<Ok<EventResponse>, Conflict<EventResponse>, ValidationProblem, ProblemHttpResult, NotFound>?> SplitAsync(
        EventInstance row,
        GoogleEventDraft draft,
        string? newSeriesId,
        CalendarSource from,
        CalendarSource to,
        WheelhouseDbContext db,
        GoogleTokens tokens,
        IGoogleCalendar google,
        CalendarSync sync,
        CalendarSyncTrigger syncSoon,
        TimeProvider time,
        IOptions<InstanceOptions> instance,
        ILogger logger,
        CancellationToken cancellationToken)
    {
        // Notes and people left out of the request stay the event's in the new series.
        draft = draft with { Description = draft.Description ?? row.Description, MemberIds = draft.MemberIds ?? row.MemberIds, Private = draft.Private ?? row.IsPrivate,
            Countdown = draft.Countdown ?? row.Countdown, Remind = draft.Remind ?? row.Remind };
        var zone = Zone(draft);
        var day = EventSeries.DayOf(row, zone);
        if (IsDemo(instance))
        {
            var rows = await SeriesOf(row, db, cancellationToken);
            var first = rows.Min(e => EventSeries.DayOf(e, zone));
            if (day <= first)
            {
                return null;
            }

            if (RepeatRules.Parse(row.Recurrence, zone) is not { } demoRule)
            {
                return TypedResults.ValidationProblem(SplitErrors());
            }

            var (demoBefore, demoAfter) = SplitRule(demoRule, first, day, draft, row.IsAllDay, zone);
            EndCached(rows, day, demoBefore, db, zone);
            var newRows = EventSeries.Occurrences(draft with { Recurrence = demoAfter }, newSeriesId ?? Guid.NewGuid().ToString("N"),
                    Today(time, zone).AddDays(CalendarSync.Ahead.Days), zone)
                .Select(occurrence => NewRow(row.FamilyId, to, occurrence, db))
                .ToList();
            if (await DemoFullAsync(db, instance, cancellationToken) is { } full)
            {
                return full;
            }

            await SaveAsync(db, cancellationToken);
            return TypedResults.Ok(EventResponse.From(newRows[0], to));
        }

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
            var current = await google.GetEventAsync(write.AccessToken!, from.GoogleCalendarId, row.GoogleEventId, cancellationToken);
            var master = await google.GetEventAsync(write.AccessToken!, from.GoogleCalendarId, row.RecurringEventId!, cancellationToken);
            if (current?.ETag != row.ETag || master is null)
            {
                return await write.ShowAsync(row, from, master is null ? null : current, cancellationToken) is { } shown
                    ? TypedResults.Conflict(shown)
                    : TypedResults.NotFound();
            }

            var first = master.StartDate ?? EventSeries.DayOf(master.StartsAt!.Value, zone);
            if (day <= first)
            {
                return null;
            }

            if (RepeatRules.Parse(master.Recurrence, zone) is not { } rule)
            {
                return TypedResults.ValidationProblem(SplitErrors());
            }

            (before, var after) = SplitRule(rule, first, day, draft, master.StartDate is not null, zone);
            // The new series goes in first, so a failure never loses events. It has the screen's
            // operation id, so a retry finds the series it already made instead of adding another.
            stored = await google.InsertEventAsync(write.AccessToken!, to.GoogleCalendarId, draft with { Recurrence = after, Id = newSeriesId }, cancellationToken);
            try
            {
                await google.PatchEventAsync(write.AccessToken!, from.GoogleCalendarId, master.Id, master.ETag,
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
                    if (!refused && (await google.GetEventAsync(write.AccessToken!, from.GoogleCalendarId, master.Id, CancellationToken.None))?.ETag != master.ETag)
                    {
                        return false;
                    }

                    await google.DeleteEventAsync(write.AccessToken!, to.GoogleCalendarId, stored.Id, etag: null, CancellationToken.None);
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
            return unread is not null ? unread : current is not null ? TypedResults.Conflict(current) : TypedResults.NotFound();
        }
        catch (Exception exception) when (GoogleWrite.IsProblem(exception))
        {
            // Nothing changed in Google, so the screen may save again as a new change.
            return undone
                ? TypedResults.Problem(statusCode: StatusCodes.Status409Conflict, title: "Google couldn't finish this change, so nothing changed. Try again.")
                : await write.ProblemFor(exception, from, cancellationToken);
        }

        if (!await ListAsync(from == to ? [from] : [from, to], write.AccessToken!, sync, syncSoon, logger, cancellationToken))
        {
            db.ChangeTracker.Clear();
            EndCached(await SeriesOf(row, db, cancellationToken), day, before, db, zone);
            // Until the next sync brings in its occurrences, the new series shows as its first event.
            NewRow(row.FamilyId, to, stored with { RecurringEventId = stored.Id }, db);
            await SaveAsync(db, cancellationToken);
        }

        var answer = await db.EventInstances
            .Where(e => e.CalendarSourceId == to.Id && e.RecurringEventId == stored.Id)
            .OrderBy(e => e.StartDate).ThenBy(e => e.StartsAt)
            .FirstOrDefaultAsync(cancellationToken);
        return answer is null ? TypedResults.NotFound() : TypedResults.Ok(EventResponse.From(answer, to));
    }

    /// <summary>
    /// Deletes <paramref name="row"/> and every later event of its series by ending the series the
    /// day before. Null when the row is the series' first, so the whole series goes.
    /// </summary>
    private static async Task<Results<NoContent, Conflict<EventResponse>, ValidationProblem, ProblemHttpResult, NotFound>?> EndAsync(
        EventInstance row,
        CalendarSource source,
        WheelhouseDbContext db,
        GoogleTokens tokens,
        IGoogleCalendar google,
        IOptions<InstanceOptions> instance,
        ILogger logger,
        CancellationToken cancellationToken)
    {
        var timeZone = await db.Families.Select(f => f.TimeZone).SingleAsync(cancellationToken);
        var zone = TimeZoneInfo.FindSystemTimeZoneById(timeZone);
        var day = EventSeries.DayOf(row, zone);
        var rows = await SeriesOf(row, db, cancellationToken);
        string before;
        if (IsDemo(instance))
        {
            var first = rows.Min(e => EventSeries.DayOf(e, zone));
            if (day <= first)
            {
                return null;
            }

            before = RepeatRules.Parse(row.Recurrence, zone) is { } rule
                ? RepeatRules.Format(rule with { Count = null, Until = day.AddDays(-1) }, row.IsAllDay, zone)
                : row.Recurrence!;
        }
        else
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
                var current = await google.GetEventAsync(write.AccessToken!, source.GoogleCalendarId, row.GoogleEventId, cancellationToken);
                var master = await google.GetEventAsync(write.AccessToken!, source.GoogleCalendarId, row.RecurringEventId!, cancellationToken);
                if (current is null || master is null)
                {
                    db.EventInstances.Remove(row);
                    await SaveAsync(db, cancellationToken);
                    return TypedResults.NoContent();
                }

                if (current.ETag != row.ETag)
                {
                    return TypedResults.Conflict((await write.ShowAsync(row, source, current, cancellationToken))!);
                }

                var first = master.StartDate ?? EventSeries.DayOf(master.StartsAt!.Value, zone);
                if (day <= first)
                {
                    return null;
                }

                if (RepeatRules.Parse(master.Recurrence, zone) is not { } rule)
                {
                    return TypedResults.ValidationProblem(SplitErrors());
                }

                before = RepeatRules.Format(rule with { Count = null, Until = day.AddDays(-1) }, master.StartDate is not null, zone);
                await google.PatchEventAsync(write.AccessToken!, source.GoogleCalendarId, master.Id, master.ETag,
                    new GoogleEventDraft(master.Title, master.Location, master.StartsAt, master.EndsAt, master.StartDate, master.EndDate, timeZone, Recurrence: before),
                    cancellationToken);
            }
            catch (GoogleEventChangedException)
            {
                var (current, unread) = await write.RefreshAsync(row, source, cancellationToken);
                return unread is not null ? unread : current is not null ? TypedResults.Conflict(current) : TypedResults.NoContent();
            }
            catch (Exception exception) when (GoogleWrite.IsProblem(exception))
            {
                return await write.ProblemFor(exception, source, cancellationToken);
            }
        }

        EndCached(rows, day, before, db, zone);
        await SaveAsync(db, cancellationToken);
        return TypedResults.NoContent();
    }

    /// <summary>
    /// Reads the calendars again after a change to a series, or, when Google or other saves get in
    /// the way, asks the worker to do it soon and answers false for the caller to fill in until then.
    /// </summary>
    private static async Task<bool> ListAsync(
        IReadOnlyList<CalendarSource> sources, string accessToken, CalendarSync sync, CalendarSyncTrigger syncSoon, ILogger logger, CancellationToken cancellationToken)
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

    /// <summary>
    /// Saves a change that another screen's save or a sync may have overtaken. A row they already
    /// deleted stays deleted (<see cref="IsGone"/>), and a row they cached first for the same Google
    /// event gives way to this one.
    /// </summary>
    private static async Task SaveAsync(WheelhouseDbContext db, CancellationToken cancellationToken)
    {
        for (var left = 5; ; left--)
        {
            try
            {
                await db.SaveChangesAsync(cancellationToken);
                return;
            }
            catch (DbUpdateConcurrencyException exception) when (left > 0 && exception.Entries.All(e => e.Entity is EventInstance))
            {
                // PostgreSQL names one missing row a try, and a whole series can be gone, so all of them are looked up.
                var changing = db.ChangeTracker.Entries<EventInstance>().Where(e => e.State is EntityState.Modified or EntityState.Deleted).ToList();
                var ids = changing.Select(e => e.Entity.Id).ToList();
                var there = (await db.EventInstances.Where(e => ids.Contains(e.Id)).Select(e => e.Id).ToListAsync(cancellationToken)).ToHashSet();
                foreach (var entry in changing.Where(e => !there.Contains(e.Entity.Id)))
                {
                    entry.State = EntityState.Detached;
                }
            }
            catch (DbUpdateException exception) when (left > 0 && exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                var ours = db.ChangeTracker.Entries<EventInstance>().Where(e => e.State is EntityState.Added or EntityState.Modified).Select(e => e.Entity).ToList();
                var removed = 0;
                foreach (var row in ours)
                {
                    removed += await db.EventInstances
                        .Where(e => e.CalendarSourceId == row.CalendarSourceId && e.GoogleEventId == row.GoogleEventId && e.Id != row.Id)
                        .ExecuteDeleteAsync(cancellationToken);
                }

                if (removed == 0)
                {
                    throw;
                }
            }
        }
    }

    /// <summary>Whether <see cref="SaveAsync"/> found the row already deleted by another save.</summary>
    private static bool IsGone(EventInstance row, WheelhouseDbContext db) => db.Entry(row).State == EntityState.Detached;

    /// <summary>What to tell the screen when an event was to be moved and changed, and only part of that could be done.</summary>
    private static ProblemHttpResult HalfMovedProblem(MovedEvent moved, CalendarSource from, CalendarSource to) => TypedResults.Problem(
        statusCode: StatusCodes.Status409Conflict,
        title: moved.MoveRefused ? $"Google wouldn't move this to {to.Name}, so nothing changed. Choose another calendar."
            : moved.In == from
            ? "Google couldn't finish this change, so nothing changed. Try again."
            : $"Google moved this to {moved.In.Name} but couldn't save the other changes. Close it, then make them again.");

    /// <summary>
    /// A series' rule split at <paramref name="day"/>: the old series ends the day before, and the new
    /// one repeats by the change's own rule or else the old one, with the count it had left.
    /// </summary>
    private static (string Before, string After) SplitRule(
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

    /// <summary>Ends cached occurrences of a series at <paramref name="day"/>, as Google ends them, with the rule it now has.</summary>
    private static void EndCached(IEnumerable<EventInstance> rows, DateOnly day, string rule, WheelhouseDbContext db, TimeZoneInfo zone)
    {
        foreach (var occurrence in rows)
        {
            if (EventSeries.DayOf(occurrence, zone) >= day)
            {
                db.EventInstances.Remove(occurrence);
            }
            else
            {
                occurrence.Recurrence = rule;
            }
        }
    }

    private static Dictionary<string, string[]> SplitErrors() =>
        new() { ["recurrence"] = ["This series repeats in a way only Google Calendar can split. Change all events, or this one."] };

    private static EventInstance NewRow(Guid familyId, CalendarSource source, GoogleEvent stored, WheelhouseDbContext db)
    {
        var row = new EventInstance { Id = Guid.CreateVersion7(), FamilyId = familyId, CalendarSourceId = source.Id, GoogleEventId = stored.Id, Title = "" };
        CalendarSync.CopyTo(row, stored);
        db.EventInstances.Add(row);
        return row;
    }

    /// <summary>The cached occurrences of <paramref name="row"/>'s series in its calendar, itself included.</summary>
    /// <summary>
    /// Whether a change to <paramref name="row"/>, or with <paramref name="wholeSeries"/> to its
    /// series, would reach a private event. A series counts as a whole, so a display cannot reach
    /// a private occurrence through another one.
    /// </summary>
    private static async Task<bool> TouchesPrivateAsync(
        EventInstance row, bool wholeSeries, WheelhouseDbContext db, CancellationToken cancellationToken) =>
        row.IsPrivate
        || (wholeSeries && row.RecurringEventId is not null && await db.EventInstances.AnyAsync(
            e => e.CalendarSourceId == row.CalendarSourceId && e.RecurringEventId == row.RecurringEventId && e.IsPrivate,
            cancellationToken));

    private static Task<List<EventInstance>> SeriesOf(EventInstance row, WheelhouseDbContext db, CancellationToken cancellationToken) =>
        db.EventInstances
            .Where(e => e.CalendarSourceId == row.CalendarSourceId && e.RecurringEventId == row.RecurringEventId)
            .ToListAsync(cancellationToken);

    /// <summary>
    /// Gives a demo series <paramref name="draft"/>'s new rule, expanded again from its first cached
    /// event, keeping the rows of the days it still falls on. Answers the occurrence on
    /// <paramref name="row"/>'s day, or the series' first when the new rule skips that day.
    /// </summary>
    private static async Task<EventInstance> RepeatAgainAsync(
        EventInstance row, GoogleEventDraft draft, CalendarSource to, DateOnly today, WheelhouseDbContext db, CancellationToken cancellationToken)
    {
        var zone = Zone(draft);
        var rows = await SeriesOf(row, db, cancellationToken);
        var byDay = new Dictionary<DateOnly, EventInstance>();
        var doubled = rows.Where(e => !byDay.TryAdd(EventSeries.DayOf(e, zone), e)).ToList();
        var first = byDay.Keys.Min();
        var master = EventSeries.MasterDraft(new GoogleEvent("", null, "", null, null, null, first, first), draft, zone);
        var kept = new List<EventInstance>();
        foreach (var occurrence in EventSeries.Occurrences(master, row.RecurringEventId!, today.AddDays(CalendarSync.Ahead.Days), zone))
        {
            var day = occurrence.StartDate ?? EventSeries.DayOf(occurrence.StartsAt!.Value, zone);
            if (!byDay.Remove(day, out var occurrenceRow))
            {
                // A new event of the series takes the changed event's notes unless the change gives new ones.
                occurrenceRow = new EventInstance { Id = Guid.CreateVersion7(), FamilyId = row.FamilyId, GoogleEventId = occurrence.Id, Title = "", Description = row.Description, MemberIds = row.MemberIds, IsPrivate = row.IsPrivate, Countdown = row.Countdown, Remind = row.Remind };
                db.EventInstances.Add(occurrenceRow);
            }

            CalendarSync.CopyTo(occurrenceRow, occurrence with
            {
                Id = occurrenceRow.GoogleEventId, Description = draft.Description ?? occurrenceRow.Description, MemberIds = draft.MemberIds ?? occurrenceRow.MemberIds,
                Private = draft.Private ?? occurrenceRow.IsPrivate, Countdown = draft.Countdown ?? occurrenceRow.Countdown,
                Remind = draft.Remind ?? occurrenceRow.Remind,
            });
            occurrenceRow.CalendarSourceId = to.Id;
            kept.Add(occurrenceRow);
        }

        db.EventInstances.RemoveRange([.. byDay.Values, .. doubled]);
        var onDay = EventSeries.DayOf(row, zone);
        return kept.FirstOrDefault(e => EventSeries.DayOf(e, zone) == onDay) ?? kept[0];
    }

    private static async Task MoveSeriesAsync(EventInstance row, CalendarSource to, WheelhouseDbContext db, CancellationToken cancellationToken)
    {
        foreach (var occurrence in await SeriesOf(row, db, cancellationToken))
        {
            occurrence.CalendarSourceId = to.Id;
        }
    }

    private static TimeZoneInfo Zone(GoogleEventDraft draft) => TimeZoneInfo.FindSystemTimeZoneById(draft.TimeZone);

    private static DateOnly Today(TimeProvider time, TimeZoneInfo zone) =>
        DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(time.GetUtcNow(), zone).DateTime);

    private static bool IsDemo(IOptions<InstanceOptions> instance) => instance.Value.Mode == InstanceMode.Demo;

    /// <summary>
    /// On the demo, which expands a series itself, what is wrong with a series starting on
    /// <paramref name="first"/>: like Google's sync window, the demo keeps the last
    /// <see cref="CalendarSync.Behind"/> and no more, so an old start cannot fill a copy with
    /// years of occurrences in one request.
    /// </summary>
    private static Dictionary<string, string[]>? DemoRepeatErrors(GoogleEventDraft draft, DateOnly first, DateOnly today)
    {
        var earliest = today.AddDays(-CalendarSync.Behind.Days);
        return draft.Recurrence is not null && first < earliest
            ? new() { ["startDate"] = [$"In the demo a repeating event starts on {earliest:MMMM d, yyyy} or later."] }
            : null;
    }

    /// <summary>
    /// On the demo, a refusal when saving would leave the visitor's copy holding more than
    /// <see cref="InstanceOptions.MaxDemoEvents"/> events; nothing is saved then. Rate limits
    /// bound how often a visitor writes, this how much they keep.
    /// </summary>
    private static async Task<ValidationProblem?> DemoFullAsync(WheelhouseDbContext db, IOptions<InstanceOptions> instance, CancellationToken cancellationToken)
    {
        var entries = db.ChangeTracker.Entries<EventInstance>().ToList();
        var growth = entries.Count(e => e.State == EntityState.Added) - entries.Count(e => e.State == EntityState.Deleted);
        if (growth <= 0 || await db.EventInstances.CountAsync(cancellationToken) + growth <= instance.Value.MaxDemoEvents)
        {
            return null;
        }

        db.ChangeTracker.Clear();
        return TypedResults.ValidationProblem(new Dictionary<string, string[]>
        {
            ["recurrence"] = [$"The demo keeps up to {instance.Value.MaxDemoEvents} events. Delete some, or repeat this less often."],
        });
    }

    /// <summary>The event as Google is to store it, in the family's time zone, or what is wrong with the request.</summary>
    private static async Task<(GoogleEventDraft? Draft, Dictionary<string, string[]>? Errors)> DraftAsync(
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

    /// <summary>
    /// A 409 with the event as it is now when the screen's change or delete was made from an older
    /// <paramref name="seen"/> version of it, so a draft opened before someone else's save cannot
    /// overwrite that save. Google's own <c>If-Match</c> still guards against changes made in Google.
    /// Null when the screen saw the current version, or sent none.
    /// </summary>
    private static async Task<Conflict<EventResponse>?> StaleAsync(EventInstance row, string? seen, WheelhouseDbContext db, CancellationToken cancellationToken)
    {
        if (seen is null || seen == EventVersion.Of(row))
        {
            return null;
        }

        var source = await db.CalendarSources.SingleAsync(s => s.Id == row.CalendarSourceId, cancellationToken);
        return TypedResults.Conflict(EventResponse.From(row, source));
    }

    /// <summary>A display shows a private event only as busy, so it may not change or delete one.</summary>
    private static ProblemHttpResult PrivateOnDisplay() => TypedResults.Problem(
        statusCode: StatusCodes.Status403Forbidden, title: "Private event",
        detail: "This event is private. Change it from a parent's phone.");

    /// <summary>Null when events can be added to and changed in the calendar.</summary>
    private static Dictionary<string, string[]>? WritableErrors(CalendarSource? source) => source switch
    {
        null => new() { ["calendarId"] = ["Choose one of the family's calendars."] },
        { CanWrite: false } => new() { ["calendarId"] = [$"The family's Google account can't change events in {source.Name}."] },
        _ => null,
    };

    /// <summary>An event moved to another calendar: as Google has it, which calendar it is in now, whether the rest of the change was saved too, and whether Google refused the move itself.</summary>
    private sealed record MovedEvent(GoogleEvent Event, CalendarSource In, bool Changed, bool MoveRefused = false);

    /// <summary>One change on a family instance: an access token for the shared account, and what to answer when Google refuses.</summary>
    private sealed class GoogleWrite
    {
        private WheelhouseDbContext _db = null!;
        private IGoogleCalendar _google = null!;
        private ILogger _logger = null!;

        public string? AccessToken { get; private init; }

        public ProblemHttpResult? Problem { get; private init; }

        public static async Task<GoogleWrite> StartAsync(
            WheelhouseDbContext db, GoogleTokens tokens, IGoogleCalendar google, ILogger logger, CancellationToken cancellationToken)
        {
            var connection = await db.GoogleConnections.SingleOrDefaultAsync(cancellationToken);
            if (connection is not { Status: GoogleConnectionStatus.Connected })
            {
                return new GoogleWrite { Problem = ReconnectProblem() };
            }

            try
            {
                var accessToken = await google.AccessTokenAsync(tokens.Unprotect(connection.EncryptedRefreshToken), cancellationToken);
                return new GoogleWrite { AccessToken = accessToken, _db = db, _google = google, _logger = logger };
            }
            catch (Exception exception) when (exception is GoogleGrantRevokedException or CryptographicException)
            {
                // Refused with an earlier connection's token, the change works when tried again.
                return new GoogleWrite { Problem = await connection.RefusedAsync(db, cancellationToken) ? ReconnectProblem() : UnreachableProblem() };
            }
            catch (Exception exception) when (exception is HttpRequestException or TaskCanceledException)
            {
                logger.LogWarning(exception, "Google could not be reached for an access token.");
                return new GoogleWrite { Problem = UnreachableProblem() };
            }
        }

        /// <summary>The failures that become a problem for the screen rather than a server error.</summary>
        public static bool IsProblem(Exception exception) =>
            exception is GoogleCalendarGoneException or HttpRequestException or TaskCanceledException;

        public async Task<ProblemHttpResult> ProblemFor(Exception exception, CalendarSource source, CancellationToken cancellationToken)
        {
            if (exception is GoogleCalendarGoneException)
            {
                // The calendar was unshared or made read-only; it stops being offered until a parent chooses it again.
                source.CanWrite = false;
                await _db.SaveChangesAsync(cancellationToken);
                return TypedResults.Problem(
                    title: $"Google no longer lets the family's account change events in {source.Name}.",
                    statusCode: StatusCodes.Status409Conflict);
            }

            if (exception is GoogleRateLimitedException)
            {
                // Nothing was changed, and the calendar stays writable: Google only asked to wait.
                _logger.LogWarning(exception, "Google asked to slow down while changing an event.");
                return TypedResults.Problem(
                    title: "Google is busy right now. Try again in a minute.",
                    statusCode: StatusCodes.Status503ServiceUnavailable);
            }

            _logger.LogWarning(exception, "Google could not be reached to change an event.");
            return UnreachableProblem();
        }

        /// <summary>
        /// Brings a row that changed in Google up to date and returns it, or removes it and
        /// returns null when it was deleted there. When Google fails to say, the problem to answer with.
        /// </summary>
        public async Task<(EventResponse? Current, ProblemHttpResult? Problem)> RefreshAsync(EventInstance row, CalendarSource source, CancellationToken cancellationToken)
        {
            GoogleEvent? current;
            try
            {
                current = await _google.GetEventAsync(AccessToken!, source.GoogleCalendarId, row.GoogleEventId, cancellationToken);
            }
            catch (Exception exception) when (IsProblem(exception))
            {
                return (null, await ProblemFor(exception, source, cancellationToken));
            }

            return (await ShowAsync(row, source, current, cancellationToken), null);
        }

        /// <summary>
        /// Moves an event, or a series by its first event, to another calendar and then changes it.
        /// Google has no single call for both. The move goes first because it is the likelier to be
        /// refused, and then nothing has changed and the screen can simply save again. When the change
        /// fails after it, the event is moved back. So it is when the event no longer reads as
        /// <paramref name="seen"/>, the version the change was made from: a move cannot carry an
        /// <c>If-Match</c>, and changing the event then would overwrite someone else's edit.
        /// </summary>
        /// <remarks>A move that could not be asked for, or of an event that is gone, throws. It never stops halfway for a screen that goes away.</remarks>
        public async Task<MovedEvent> MoveAndChangeAsync(GoogleEvent seen, CalendarSource from, CalendarSource to, GoogleEventDraft draft)
        {
            var eventId = seen.Id;
            GoogleEvent moved;
            try
            {
                moved = await MoveAsync();
            }
            catch (Exception exception) when (exception is GoogleEventGoneException or GoogleCalendarGoneException)
            {
                // Google says the same of a missing event and a missing calendar to move it to.
                var still = await _google.GetEventAsync(AccessToken!, from.GoogleCalendarId, eventId, CancellationToken.None) ?? throw new GoogleEventGoneException(eventId);
                _logger.LogWarning(exception, "Google refused to move an event that is still there.");
                return new MovedEvent(still, from, Changed: false, MoveRefused: true);
            }

            if (!ReadsAs(moved, seen))
            {
                try
                {
                    await _google.MoveEventAsync(AccessToken!, to.GoogleCalendarId, eventId, from.GoogleCalendarId, CancellationToken.None);
                }
                catch (Exception undo) when (IsProblem(undo))
                {
                    _logger.LogWarning(undo, "Could not move back an event that changed in Google just before its move; it stays in its new calendar.");
                    return new MovedEvent(moved, to, Changed: false);
                }

                throw new GoogleEventChangedException(eventId);
            }

            var refused = false;
            try
            {
                return new MovedEvent(await _google.PatchEventAsync(AccessToken!, to.GoogleCalendarId, eventId, moved.ETag, draft, CancellationToken.None), to, Changed: true);
            }
            catch (Exception exception) when (exception is GoogleEventChangedException || IsProblem(exception))
            {
                _logger.LogWarning(exception, "Google moved an event but did not answer that it changed it.");
                refused = exception is GoogleEventChangedException;
            }

            var now = moved;
            try
            {
                now = await _google.GetEventAsync(AccessToken!, to.GoogleCalendarId, eventId, CancellationToken.None) ?? throw new GoogleEventGoneException(eventId);
                if (now.ETag != moved.ETag)
                {
                    // Either only Google's answer was lost, or someone changed the event in between; theirs stays.
                    return new MovedEvent(now, to, Changed: !refused && Says(now, draft));
                }

                return new MovedEvent(await _google.MoveEventAsync(AccessToken!, to.GoogleCalendarId, eventId, from.GoogleCalendarId, CancellationToken.None), from, Changed: false);
            }
            catch (Exception undo) when (IsProblem(undo))
            {
                _logger.LogWarning(undo, "Could not move an event back after its change failed; it stays in its new calendar.");
                return new MovedEvent(now, to, Changed: false);
            }

            async Task<GoogleEvent> MoveAsync()
            {
                try
                {
                    return await _google.MoveEventAsync(AccessToken!, from.GoogleCalendarId, eventId, to.GoogleCalendarId, CancellationToken.None);
                }
                catch (Exception exception) when (exception is HttpRequestException or TaskCanceledException)
                {
                    // The answer may be lost after the move was made: the event is then in the new calendar and not in the old one.
                    try
                    {
                        if (await _google.GetEventAsync(AccessToken!, from.GoogleCalendarId, eventId, CancellationToken.None) is null
                            && await _google.GetEventAsync(AccessToken!, to.GoogleCalendarId, eventId, CancellationToken.None) is { } there)
                        {
                            return there;
                        }
                    }
                    catch (Exception look) when (IsProblem(look))
                    {
                        _logger.LogWarning(look, "Could not see whether a move whose answer was lost was made.");
                    }

                    throw;
                }
            }
        }

        /// <summary>
        /// Whether a moved event still says what it did before. Its version is new either way, so its
        /// text, times and rule are compared; reminders and hidden tags are left out, as Google keeps
        /// those per calendar and may answer them differently after a move.
        /// </summary>
        private static bool ReadsAs(GoogleEvent moved, GoogleEvent seen) =>
            (moved.Title, moved.Location, moved.StartsAt, moved.EndsAt, moved.StartDate, moved.EndDate, moved.Description, moved.Recurrence)
            == (seen.Title, seen.Location, seen.StartsAt, seen.EndsAt, seen.StartDate, seen.EndDate, seen.Description, seen.Recurrence);

        /// <summary>Whether the event reads as the draft asked, in everything the draft sets.</summary>
        private static bool Says(GoogleEvent stored, GoogleEventDraft draft) =>
            (stored.Title, stored.Location, stored.StartsAt, stored.EndsAt, stored.StartDate, stored.EndDate)
            == (draft.Title, draft.Location, draft.StartsAt, draft.EndsAt, draft.StartDate, draft.EndDate)
            && (draft.Description is null || draft.Description == (stored.Description ?? ""))
            && (draft.MemberIds is null || draft.MemberIds.ToHashSet().SetEquals(stored.MemberIds ?? []))
            && (draft.Private is null || draft.Private == stored.Private)
            && (draft.Countdown is null || draft.Countdown == stored.Countdown)
            && (draft.Remind is null || draft.Remind == stored.Remind)
            && (draft.Recurrence is null || draft.Recurrence == stored.Recurrence);

        /// <summary>Like <see cref="RefreshAsync"/>, with the row as Google has it now already read.</summary>
        public async Task<EventResponse?> ShowAsync(EventInstance row, CalendarSource source, GoogleEvent? current, CancellationToken cancellationToken)
        {
            if (current is null)
            {
                _db.EventInstances.Remove(row);
            }
            else
            {
                CalendarSync.CopyTo(row, current);
            }

            await SaveAsync(_db, cancellationToken);
            return current is null || IsGone(row, _db) ? null : EventResponse.From(row, source);
        }

        private static ProblemHttpResult ReconnectProblem() => TypedResults.Problem(
            title: "Google no longer accepts the connection. A parent can connect the family's Google account again in Settings.",
            statusCode: StatusCodes.Status409Conflict);

        private static ProblemHttpResult UnreachableProblem() => TypedResults.Problem(
            title: "Google could not be reached. Try again in a moment.",
            statusCode: StatusCodes.Status503ServiceUnavailable);
    }
}
