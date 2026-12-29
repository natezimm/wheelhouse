namespace Wheelhouse.Api.Calendar;

/// <summary>
/// Makes a screen's checked change to the family's events. The demo's writer changes the visitor's
/// copy (<see cref="DemoCalendarWriter"/>); a family instance's changes Google first and then the
/// cache (<see cref="GoogleCalendarWriter"/>). The endpoints check the request and turn the outcome
/// into an HTTP answer.
/// </summary>
public interface ICalendarWriter
{
    /// <summary>Adds an event, or a series of them, which answers with its first event.</summary>
    /// <param name="creationId">The id the event gets, so a create sent twice makes one event; null for a new one.</param>
    Task<EventOutcome> AddAsync(GoogleEventDraft draft, DateOnly startDate, CalendarSource source, string? creationId, CancellationToken cancellationToken);

    /// <summary>Changes one event, or with <see cref="EventChange.Series"/> every event of its series.</summary>
    Task<EventOutcome> ChangeAsync(EventChange change, CancellationToken cancellationToken);

    /// <summary>
    /// Changes an event and every later one of its series: the series is ended the day before, and a
    /// new series starts with the change, repeating by the change's rule or, without one, the old
    /// rule with whatever count it had left. Answers the new series' first event, or null when the
    /// event is the series' first, so the change is for the whole series.
    /// </summary>
    /// <param name="newSeriesId">The id the new series gets, so a split sent twice makes one series; null for a new one.</param>
    Task<EventOutcome?> SplitAsync(EventChange change, string? newSeriesId, CancellationToken cancellationToken);

    /// <summary>Deletes one event, or with <paramref name="series"/> its whole series.</summary>
    Task<EventOutcome> DeleteAsync(EventInstance row, CalendarSource source, bool series, CancellationToken cancellationToken);

    /// <summary>
    /// Deletes an event and every later one of its series by ending the series the day before.
    /// Null when the event is the series' first, so the whole series goes.
    /// </summary>
    Task<EventOutcome?> EndAsync(EventInstance row, CalendarSource source, CancellationToken cancellationToken);
}

/// <summary>
/// A change to the cached event <paramref name="Row"/>, checked: what it is to say
/// (<paramref name="Draft"/>, on <paramref name="StartDate"/>), and the calendars it is in and goes
/// to. <paramref name="Series"/> is for every event of its series, <paramref name="NewRule"/> gives
/// that series another rule, and <paramref name="StartsSeries"/> makes an event that did not repeat
/// the first of a series.
/// </summary>
public sealed record EventChange(
    EventInstance Row, GoogleEventDraft Draft, DateOnly StartDate, CalendarSource From, CalendarSource To, bool Series, bool NewRule, bool StartsSeries);

/// <summary>What became of a screen's change.</summary>
public abstract record EventOutcome
{
    private EventOutcome() { }

    /// <summary>It was made; this is the event to show.</summary>
    public sealed record Saved(EventInstance Row, CalendarSource Source) : EventOutcome;

    /// <summary>The event, or the events asked for, are deleted.</summary>
    public sealed record Deleted : EventOutcome;

    /// <summary>The event is not there any more.</summary>
    public sealed record Missing : EventOutcome;

    /// <summary>Someone else changed the event first; this is how it is now.</summary>
    public sealed record Changed(EventResponse Now) : EventOutcome;

    /// <summary>The request asks for something that cannot be, by field.</summary>
    public sealed record Invalid(Dictionary<string, string[]> Errors) : EventOutcome;

    /// <summary>Google could not or would not do it; <paramref name="Title"/> says why, for people.</summary>
    public sealed record Refused(int StatusCode, string Title) : EventOutcome;
}
