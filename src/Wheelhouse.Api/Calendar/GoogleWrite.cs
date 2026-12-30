using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Wheelhouse.Api.Data;

namespace Wheelhouse.Api.Calendar;

/// <summary>An event moved to another calendar: as Google has it, which calendar it is in now, whether the rest of the change was saved too, and whether Google refused the move itself.</summary>
internal sealed record MovedEvent(GoogleEvent Event, CalendarSource In, bool Changed, bool MoveRefused = false);

/// <summary>One change on a family instance: an access token for the shared account, and what to answer when Google refuses.</summary>
internal sealed class GoogleWrite
{
    private WheelhouseDbContext _db = null!;
    private IGoogleCalendar _google = null!;
    private ILogger _logger = null!;

    public string AccessToken { get; private init; } = "";

    public EventOutcome.Refused? Problem { get; private init; }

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

    public async Task<EventOutcome.Refused> ProblemFor(Exception exception, CalendarSource source, CancellationToken cancellationToken)
    {
        if (exception is GoogleCalendarGoneException)
        {
            // The calendar was unshared or made read-only; it stops being offered until a parent chooses it again.
            source.CanWrite = false;
            await _db.SaveChangesAsync(cancellationToken);
            return new EventOutcome.Refused(StatusCodes.Status409Conflict, $"Google no longer lets the family's account change events in {source.Name}.");
        }

        if (exception is GoogleRateLimitedException)
        {
            // Nothing was changed, and the calendar stays writable: Google only asked to wait.
            _logger.LogWarning(exception, "Google asked to slow down while changing an event.");
            return new EventOutcome.Refused(StatusCodes.Status503ServiceUnavailable, "Google is busy right now. Try again in a minute.");
        }

        _logger.LogWarning(exception, "Google could not be reached to change an event.");
        return UnreachableProblem();
    }

    /// <summary>
    /// Brings a row that changed in Google up to date and returns it, or removes it and
    /// returns null when it was deleted there. When Google fails to say, the problem to answer with.
    /// </summary>
    public async Task<(EventResponse? Current, EventOutcome.Refused? Problem)> RefreshAsync(EventInstance row, CalendarSource source, CancellationToken cancellationToken)
    {
        GoogleEvent? current;
        try
        {
            current = await _google.GetEventAsync(AccessToken, source.GoogleCalendarId, row.GoogleEventId, cancellationToken);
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
            var still = await _google.GetEventAsync(AccessToken, from.GoogleCalendarId, eventId, CancellationToken.None) ?? throw new GoogleEventGoneException(eventId);
            _logger.LogWarning(exception, "Google refused to move an event that is still there.");
            return new MovedEvent(still, from, Changed: false, MoveRefused: true);
        }

        if (!ReadsAs(moved, seen))
        {
            try
            {
                await _google.MoveEventAsync(AccessToken, to.GoogleCalendarId, eventId, from.GoogleCalendarId, CancellationToken.None);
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
            return new MovedEvent(await _google.PatchEventAsync(AccessToken, to.GoogleCalendarId, eventId, moved.ETag, draft, CancellationToken.None), to, Changed: true);
        }
        catch (Exception exception) when (exception is GoogleEventChangedException || IsProblem(exception))
        {
            _logger.LogWarning(exception, "Google moved an event but did not answer that it changed it.");
            refused = exception is GoogleEventChangedException;
        }

        var now = moved;
        try
        {
            now = await _google.GetEventAsync(AccessToken, to.GoogleCalendarId, eventId, CancellationToken.None) ?? throw new GoogleEventGoneException(eventId);
            if (now.ETag != moved.ETag)
            {
                // Either only Google's answer was lost, or someone changed the event in between; theirs stays.
                return new MovedEvent(now, to, Changed: !refused && Says(now, draft));
            }

            return new MovedEvent(await _google.MoveEventAsync(AccessToken, to.GoogleCalendarId, eventId, from.GoogleCalendarId, CancellationToken.None), from, Changed: false);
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
                return await _google.MoveEventAsync(AccessToken, from.GoogleCalendarId, eventId, to.GoogleCalendarId, CancellationToken.None);
            }
            catch (Exception exception) when (exception is HttpRequestException or TaskCanceledException)
            {
                // The answer may be lost after the move was made: the event is then in the new calendar and not in the old one.
                try
                {
                    if (await _google.GetEventAsync(AccessToken, from.GoogleCalendarId, eventId, CancellationToken.None) is null
                        && await _google.GetEventAsync(AccessToken, to.GoogleCalendarId, eventId, CancellationToken.None) is { } there)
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

        await _db.SaveEventsAsync(cancellationToken);
        return current is null || _db.IsGone(row) ? null : EventResponse.From(row, source);
    }

    private static EventOutcome.Refused ReconnectProblem() => new(StatusCodes.Status409Conflict, "Google no longer accepts the connection. A parent can connect the family's Google account again in Settings.");

    private static EventOutcome.Refused UnreachableProblem() => new(StatusCodes.Status503ServiceUnavailable, "Google could not be reached. Try again in a moment.");
}
