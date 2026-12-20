namespace Wheelhouse.Api.Calendar;

/// <summary>
/// The calendars a family shows, and their events in the range that was asked for.
/// <paramref name="NeedsReconnect"/> says Google stopped accepting the family's connection, so
/// the events have stopped updating until a parent connects again.
/// <paramref name="ChangeNumber"/> identifies the complete committed calendar snapshot,
/// across all date ranges. A later number means the client should read its days again.
/// <paramref name="GoogleSyncedAt"/> is when the least recently synced Google calendar was last
/// brought up to date, so a wall can say when it has fallen behind Google; null without a
/// connected Google account, as on the demo.
/// </summary>
public sealed record CalendarResponse(
    IReadOnlyList<CalendarSourceResponse> Calendars,
    IReadOnlyList<EventResponse> Events,
    bool NeedsReconnect,
    long ChangeNumber,
    DateOnly? SyncedFrom = null,
    DateOnly? SyncedTo = null,
    DateTimeOffset? GoogleSyncedAt = null);

/// <summary><paramref name="CanWrite"/> says whether the screens can add and change events in it.</summary>
public sealed record CalendarSourceResponse(Guid Id, string Name, Guid? MemberId, bool CanWrite)
{
    public static CalendarSourceResponse From(CalendarSource source) => new(source.Id, source.Name, source.MemberId, source.CanWrite);
}

/// <summary>
/// A timed event carries <paramref name="StartsAt"/> and <paramref name="EndsAt"/>; an all-day
/// event carries <paramref name="StartDate"/> and an exclusive <paramref name="EndDate"/>.
/// <paramref name="Recurring"/> marks one occurrence of a repeating event. The event is for
/// its calendar's owner (<paramref name="MemberId"/>) and <paramref name="MemberIds"/>.
/// <paramref name="Private"/> marks a private event; a paired display gets it <paramref name="Hidden"/>,
/// as only a busy time (<see cref="AsBusy"/>). <paramref name="Countdown"/> asks the wall to count down to it.
/// <paramref name="Remind"/> is when phones are reminded of it (<see cref="EventInstance.Remind"/>).
/// <paramref name="Version"/> is opaque and changes whenever anything a screen shows of the event does
/// (<see cref="EventVersion"/>); a change or delete sends it back.
/// </summary>
public sealed record EventResponse(
    Guid Id,
    Guid CalendarId,
    Guid? MemberId,
    string Title,
    string? Location,
    bool AllDay,
    DateTimeOffset? StartsAt,
    DateTimeOffset? EndsAt,
    DateOnly? StartDate,
    DateOnly? EndDate,
    bool Recurring,
    string? SeriesId = null,
    Guid? CreationId = null,
    string? Description = null,
    string? Recurrence = null,
    IReadOnlyList<Guid>? MemberIds = null,
    bool Private = false,
    bool Hidden = false,
    bool Countdown = false,
    string? Version = null,
    int Remind = EventReminders.PhoneSetting)
{
    /// <summary>The event as a paired display sees it when it is private: its time, whose it is, and nothing more.</summary>
    public EventResponse AsBusy() => this with { Title = "Busy", Location = null, Description = null, Hidden = true, Countdown = false, Version = null, Remind = EventReminders.PhoneSetting };

    /// <summary>The event as <paramref name="display"/> may see it.</summary>
    public EventResponse For(bool display) => display && Private ? AsBusy() : this;

    public static EventResponse From(EventInstance e, CalendarSource source) => new(
        e.Id, source.Id, source.MemberId, e.Title, e.Location, e.StartDate != null, e.StartsAt, e.EndsAt, e.StartDate, e.EndDate,
        e.RecurringEventId != null, EventIdentity.Series(e), EventIdentity.Creation(e), e.Description, e.Recurrence,
        e.MemberIds.Where(id => id != source.MemberId).ToList(), e.IsPrivate, Countdown: e.Countdown, Version: EventVersion.Of(e), Remind: e.Remind);
}

/// <summary>
/// An event as a screen sets it, in the family's own days and clock. A timed event runs from
/// <paramref name="StartTime"/> on <paramref name="StartDate"/> to <paramref name="EndTime"/> on
/// <paramref name="EndDate"/>; an all-day one has no times, and its <paramref name="EndDate"/> is
/// exclusive, as in <see cref="EventResponse"/>. <paramref name="Recurrence"/>, a rule such as
/// <c>RRULE:FREQ=WEEKLY;BYDAY=TU,TH</c> (<see cref="RepeatRules"/>), or else the simpler
/// <paramref name="Repeat"/>, makes a new event, or a change to one that does not repeat yet, the
/// first of a series, and with a change to a whole series gives it that rule. Left out, a change
/// to an event that already repeats leaves its rule as it is. <paramref name="MemberIds"/> are the
/// members it is for besides its calendar's owner; left out, a change leaves them as they are, and
/// so does <paramref name="Private"/>, which only a parent may set, <paramref name="Countdown"/> and
/// <paramref name="Remind"/> (<see cref="EventInstance.Remind"/>).
/// <paramref name="Version"/> is the <see cref="EventResponse.Version"/> the screen changed; when it is
/// no longer the event's, the change is refused with the event as it is now.
/// </summary>
public sealed record EventRequest(
    Guid CalendarId,
    string? Title,
    string? Location,
    bool AllDay,
    DateOnly StartDate,
    TimeOnly? StartTime,
    DateOnly EndDate,
    TimeOnly? EndTime,
    EventRepeat Repeat = EventRepeat.Never,
    Guid? CreationId = null,
    string? Description = null,
    string? Recurrence = null,
    IReadOnlyList<Guid>? MemberIds = null,
    bool? Private = null,
    bool? Countdown = null,
    string? Version = null,
    int? Remind = null);

/// <summary>
/// What a search found: up to <see cref="CalendarEndpoints.MaxSearchResults"/> events, one per
/// series, upcoming first, and how many series matched in all. <paramref name="NotCached"/> are the
/// ids of those found in Google beyond the sync window, which no change can name; their ids last
/// only for this answer. <paramref name="Complete"/> is false when Google could not be searched
/// beyond the window.
/// </summary>
public sealed record SearchResponse(IReadOnlyList<EventResponse> Events, int Total, IReadOnlyList<Guid>? NotCached = null, bool Complete = true);
