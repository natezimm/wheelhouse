using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Wheelhouse.Api.Auth;
using Wheelhouse.Api.Data;

namespace Wheelhouse.Api.Calendar;

/// <summary>
/// Adding, changing and deleting events from the wall or a phone: who may, whether the request makes
/// sense, and what to answer. <see cref="ICalendarWriter"/> makes the change, in Google or in a demo
/// visitor's copy.
/// </summary>
/// <remarks>
/// Anyone signed in to the family may do this, a paired wall included: the plan has events
/// added from the wall, and kids have no sign-in of their own. A change or delete with
/// <c>?series=true</c> applies to every event of a repeating series (<see cref="EventSeries"/>),
/// and <c>?following=true</c> to an event and every later one, which then become a series of their own.
/// </remarks>
public static class EventEndpoints
{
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
        ICalendarWriter writer,
        ClaimsPrincipal user,
        CancellationToken cancellationToken)
    {
        // Only a parent says what is private.
        request = user.IsDisplay() ? request with { Private = null } : request;
        if (family.Id is not { } familyId)
        {
            return TypedResults.NotFound();
        }

        var (draft, errors) = await EventDrafts.FromAsync(request, db, cancellationToken);
        var source = await db.CalendarSources.SingleOrDefaultAsync(s => s.Id == request.CalendarId, cancellationToken);
        errors ??= EventDrafts.WritableErrors(source);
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
            var lockKey = BitConverter.ToInt64(SHA256.HashData(Encoding.UTF8.GetBytes(creationId)));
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

        var outcome = await writer.AddAsync(draft!, request.StartDate, source!, creationId, cancellationToken);
        if (creationTransaction is not null && outcome is not EventOutcome.Invalid)
        {
            // Google may have the event by now, so what the cache took is kept even if the screen has gone.
            await creationTransaction.CommitAsync(CancellationToken.None);
        }

        return outcome switch
        {
            EventOutcome.Saved saved => TypedResults.Created($"/api/calendar/events/{saved.Row.Id}", EventResponse.From(saved.Row, saved.Source)),
            EventOutcome.Invalid invalid => TypedResults.ValidationProblem(invalid.Errors),
            EventOutcome.Refused refused => Problem(refused),
            _ => throw Unexpected(outcome),
        };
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
        ICalendarWriter writer,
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
            if (await db.TouchesPrivateAsync(row, series || following, cancellationToken))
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
        var (draft, errors) = await EventDrafts.FromAsync(request, db, cancellationToken);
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
        errors ??= EventDrafts.WritableErrors(from) ?? EventDrafts.WritableErrors(to);
        if (errors is null && series)
        {
            errors = EventSeries.Errors(row, request, draft!.Zone);
        }
        else if (errors is null && from != to && row.RecurringEventId is not null && !following)
        {
            errors = new() { ["calendarId"] = ["One event of a series stays in the series' calendar. Change all events to move them."] };
        }

        if (errors is not null)
        {
            return TypedResults.ValidationProblem(errors);
        }

        var change = new EventChange(row, draft!, request.StartDate, from, to!, series, newRule, startsSeries);
        if (following)
        {
            var newSeriesId = request.CreationId is { } key ? EventIdentity.ForCreation(row.FamilyId, key) : null;
            if (await writer.SplitAsync(change, newSeriesId, cancellationToken) is { } split)
            {
                return Answer(split);
            }

            // The event is its series' first, so it and every later one is the whole series.
            change = change with { Series = true, NewRule = rule is not null && rule != row.Recurrence };
            if (EventSeries.Errors(row, request, draft!.Zone) is { } seriesErrors)
            {
                return TypedResults.ValidationProblem(seriesErrors);
            }
        }

        return Answer(await writer.ChangeAsync(change, cancellationToken));
    }

    /// <summary>
    /// Deletes an event, or one occurrence of a repeating one, or with <paramref name="series"/>
    /// the whole series. Answers 409 with the event as Google has it now when it changed there
    /// first, so nobody deletes a change they never saw.
    /// </summary>
    private static async Task<Results<NoContent, Conflict<EventResponse>, ValidationProblem, ProblemHttpResult, NotFound>> Delete(
        Guid id,
        WheelhouseDbContext db,
        ICalendarWriter writer,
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

        if (user.IsDisplay() && await db.TouchesPrivateAsync(row, series || following, cancellationToken))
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
        if (EventDrafts.WritableErrors(source) is { } errors)
        {
            return TypedResults.ValidationProblem(errors);
        }

        if (following)
        {
            if (await writer.EndAsync(row, source, cancellationToken) is { } ended)
            {
                return AnswerDelete(ended);
            }

            // The event is its series' first, so it and every later one is the whole series.
            series = true;
        }

        return AnswerDelete(await writer.DeleteAsync(row, source, series, cancellationToken));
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

    private static Results<Ok<EventResponse>, Conflict<EventResponse>, ValidationProblem, ProblemHttpResult, NotFound> Answer(EventOutcome outcome) => outcome switch
    {
        EventOutcome.Saved saved => TypedResults.Ok(EventResponse.From(saved.Row, saved.Source)),
        EventOutcome.Changed changed => TypedResults.Conflict(changed.Now),
        EventOutcome.Invalid invalid => TypedResults.ValidationProblem(invalid.Errors),
        EventOutcome.Refused refused => Problem(refused),
        EventOutcome.Missing => TypedResults.NotFound(),
        _ => throw Unexpected(outcome),
    };

    private static Results<NoContent, Conflict<EventResponse>, ValidationProblem, ProblemHttpResult, NotFound> AnswerDelete(EventOutcome outcome) => outcome switch
    {
        EventOutcome.Deleted => TypedResults.NoContent(),
        EventOutcome.Changed changed => TypedResults.Conflict(changed.Now),
        EventOutcome.Invalid invalid => TypedResults.ValidationProblem(invalid.Errors),
        EventOutcome.Refused refused => Problem(refused),
        _ => throw Unexpected(outcome),
    };

    private static ProblemHttpResult Problem(EventOutcome.Refused refused) => TypedResults.Problem(title: refused.Title, statusCode: refused.StatusCode);

    private static InvalidOperationException Unexpected(EventOutcome outcome) => new($"A calendar writer answered {outcome.GetType().Name}, which this request has no answer for.");
}
