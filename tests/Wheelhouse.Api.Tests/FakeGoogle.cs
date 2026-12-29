using Wheelhouse.Api.Calendar;

namespace Wheelhouse.Api.Tests;

/// <summary>
/// Google, as far as the API sees it: one shared account with four calendars, whose events a
/// test adds, changes and removes. Each change moves the calendar's sync token on, as Google's does.
/// A series is kept as its first event and a rule, and expanded into occurrences when read, with
/// ids and versions made the way Google makes them; an occurrence changed on its own is kept as
/// an event of its own, as Google keeps it.
/// </summary>
internal sealed class FakeGoogle : IGoogleCalendar
{
    public const string Account = "family.calendars@example.com";

    public const string Full = $"openid email {GoogleConnectionEndpoints.CalendarScope}";

    public string Email { get; set; } = Account;
    public string Scopes { get; set; } = Full;
    public bool Revoked { get; set; }
    public List<(string Code, string RedirectUri)> Exchanged { get; } = [];
    public List<string> RevokedTokens { get; } = [];
    public string? LastRefreshToken { get; private set; }

    /// <summary>Calendars the account can no longer see.</summary>
    public HashSet<string> Gone { get; } = [];

    /// <summary>Sync tokens Google has invalidated, which it answers with 410 Gone.</summary>
    public HashSet<string> Expired { get; } = [];

    /// <summary>Every full read of a calendar's events: the calendar and the window asked for.</summary>
    public List<(string CalendarId, DateTimeOffset From, DateTimeOffset To)> Listed { get; } = [];

    private readonly Dictionary<string, List<GoogleEvent>> _events = [];
    private readonly Dictionary<string, (string Rule, string TimeZone)> _series = [];
    private readonly HashSet<string> _cancelled = [];
    private readonly Dictionary<string, int> _versions = [];

    /// <summary>
    /// Changes that fail as if the connection dropped, by kind ("patch", "move", "delete", or "patch, after
    /// saving it" and "move, after making it" for an answer lost once Google made the change): each is
    /// taken off as it fails, so a retry gets through.
    /// </summary>
    public List<string> Failing { get; } = [];

    private void FailIfAsked(string change)
    {
        if (Failing.Remove(change))
        {
            throw new HttpRequestException($"The connection dropped during a {change}.");
        }
    }

    /// <summary>Runs once as a delete arrives, as when another screen's save lands first.</summary>
    public Func<Task>? BeforeDelete { get; set; }

    /// <summary>Runs once when an event is moved and before that is answered.</summary>
    public Action? AfterMove { get; set; }

    /// <summary>Runs once just before a move is made: someone else's change landing after the event was read.</summary>
    public Action? BeforeMove { get; set; }

    /// <summary>How many more reads of one event work before one fails, or null when none is to fail.</summary>
    public int? FailGetAfter { get; set; }

    /// <summary>Runs once when a patch is saved and before it is answered.</summary>
    public Func<Task>? AfterPatch { get; set; }

    /// <summary>
    /// Failures Google answers with, each once and in order: the call ("token", "changes", "list", "rules",
    /// "get", "move" or "patch"), the calendar it fails for (null for any) and what the client throws, as
    /// <see cref="GoogleCalendarApi"/> would for that answer.
    /// </summary>
    public List<(string Call, string? CalendarId, Exception Error)> Faults { get; } = [];

    /// <summary>Every call the sync and the screens made, with its calendar (null for a token).</summary>
    public List<(string Call, string? CalendarId)> Calls { get; } = [];

    private void Answer(string call, string? calendarId)
    {
        Calls.Add((call, calendarId));
        var fault = Faults.FindIndex(f => f.Call == call && (f.CalendarId is null || f.CalendarId == calendarId));
        if (fault >= 0)
        {
            var error = Faults[fault].Error;
            Faults.RemoveAt(fault);
            throw error;
        }
    }

    /// <summary>Every change a screen made in Google: what was done, to which calendar and event, and the etag it sent.</summary>
    public List<(string Change, string CalendarId, string EventId, string? IfMatch)> Writes { get; } = [];

    /// <summary>Adds or replaces an event, as if changed in Google Calendar itself, with a new etag.</summary>
    public void Put(string calendarId, GoogleEvent googleEvent)
    {
        var events = EventsOf(calendarId);
        events.RemoveAll(e => e.Id == googleEvent.Id);
        events.Add(googleEvent with { ETag = $"\"{Guid.NewGuid():N}\"" });
        Changed(calendarId);
    }

    /// <summary>Adds a series starting with <paramref name="first"/>, repeating by <paramref name="rule"/>, as if made in Google Calendar.</summary>
    public void PutSeries(string calendarId, GoogleEvent first, string rule, string timeZone)
    {
        _series[first.Id] = (rule, timeZone);
        Put(calendarId, first);
    }

    /// <summary>The rule of a series, or null for an event that does not repeat.</summary>
    public string? RuleOf(string eventId) => _series.TryGetValue(eventId, out var series) ? series.Rule : null;

    /// <summary>The event, series or occurrence as Google has it now.</summary>
    public GoogleEvent? Find(string calendarId, string eventId) =>
        // Google gives a series' rule only on its first event.
        EventsOf(calendarId).SingleOrDefault(e => e.Id == eventId) is { } stored ? stored with { Recurrence = RuleOf(eventId) }
        : Expanded(calendarId, DateTimeOffset.MinValue, DateTimeOffset.MaxValue).FirstOrDefault(e => e.Id == eventId);

    /// <summary>The calendar's events as the screens see them, with each series expanded into its occurrences.</summary>
    public IEnumerable<GoogleEvent> Occurrences(string calendarId, DateTimeOffset from, DateTimeOffset to) =>
        EventsOf(calendarId).Where(e => !_series.ContainsKey(e.Id)).Concat(Expanded(calendarId, from, to));

    private IEnumerable<GoogleEvent> Expanded(string calendarId, DateTimeOffset from, DateTimeOffset to)
    {
        var events = EventsOf(calendarId);
        foreach (var first in events.Where(e => _series.ContainsKey(e.Id)).ToList())
        {
            var (rule, timeZone) = _series[first.Id];
            var zone = TimeZoneInfo.FindSystemTimeZoneById(timeZone);
            var draft = new GoogleEventDraft(first.Title, first.Location, first.StartsAt, first.EndsAt, first.StartDate, first.EndDate, timeZone,
                Recurrence: rule, Description: first.Description, MemberIds: first.MemberIds, Private: first.Private, Countdown: first.Countdown, Remind: first.Remind);
            // Two years of occurrences is more than any test reads.
            var until = DateOnly.FromDateTime((first.StartsAt?.UtcDateTime ?? first.StartDate!.Value.ToDateTime(TimeOnly.MinValue)).AddYears(2));
            foreach (var occurrence in EventSeries.Occurrences(draft, first.Id, until, zone))
            {
                var id = occurrence.StartsAt is { } startsAt ? $"{first.Id}_{startsAt.UtcDateTime:yyyyMMdd'T'HHmmss'Z'}" : occurrence.Id;
                var start = occurrence.StartsAt ?? new DateTimeOffset(occurrence.StartDate!.Value.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero);
                if (start >= to)
                {
                    break;
                }

                if (start >= from && !_cancelled.Contains(id) && events.All(e => e.Id != id))
                {
                    yield return occurrence with { Id = id, ETag = $"{first.ETag}{id}", Recurrence = null };
                }
            }
        }
    }

    public void Remove(string calendarId, string eventId)
    {
        EventsOf(calendarId).RemoveAll(e => e.Id == eventId);
        Changed(calendarId);
    }

    /// <summary>The token Google would give for the calendar as it is now.</summary>
    public string SyncTokenOf(string calendarId) => $"{calendarId}@{_versions.GetValueOrDefault(calendarId)}";

    private List<GoogleEvent> EventsOf(string calendarId) =>
        _events.TryGetValue(calendarId, out var events) ? events : _events[calendarId] = [];

    private void Changed(string calendarId) => _versions[calendarId] = _versions.GetValueOrDefault(calendarId) + 1;

    public Task<GoogleGrant> ExchangeCodeAsync(string code, string redirectUri, CancellationToken cancellationToken)
    {
        Exchanged.Add((code, redirectUri));
        return Task.FromResult(new GoogleGrant($"refresh-{code}", Email, Scopes));
    }

    public async Task<IReadOnlyList<GoogleCalendarEntry>> ListCalendarsAsync(string refreshToken, CancellationToken cancellationToken)
    {
        await RefuseLateAsync();
        LastRefreshToken = refreshToken;
        if (Revoked)
        {
            throw new GoogleGrantRevokedException();
        }

        return
        [
            new("holidays", "Holidays", "#16a765", CanWrite: false, Primary: false),
            new("family-cal", "Family", "#4986e7", CanWrite: true, Primary: false),
            new("primary", "Shared account", "#9fc6e7", CanWrite: true, Primary: true),
            new("alex-cal", "Alex", "#f83a22", CanWrite: true, Primary: false),
        ];
    }

    public Task RevokeAsync(string refreshToken, CancellationToken cancellationToken)
    {
        RevokedTokens.Add(refreshToken);
        return Task.CompletedTask;
    }

    public async Task<string> AccessTokenAsync(string refreshToken, CancellationToken cancellationToken)
    {
        await RefuseLateAsync();
        LastRefreshToken = refreshToken;
        Answer("token", null);
        return Revoked ? throw new GoogleGrantRevokedException() : $"access-{refreshToken}";
    }

    /// <summary>Runs once when a refresh token is sent, which Google then refuses, as when a parent reconnects before the refusal arrives.</summary>
    public Func<Task>? BeforeRefusal { get; set; }

    private async Task RefuseLateAsync()
    {
        if (BeforeRefusal is { } before)
        {
            BeforeRefusal = null;
            await before();
            throw new GoogleGrantRevokedException();
        }
    }

    public Task<GoogleChanges> ListChangesAsync(string accessToken, string calendarId, string? syncToken, CancellationToken cancellationToken)
    {
        Answer("changes", calendarId);
        if (Gone.Contains(calendarId))
        {
            throw new GoogleCalendarGoneException(calendarId);
        }

        if (syncToken is not null && Expired.Contains(syncToken))
        {
            throw new GoogleSyncTokenExpiredException();
        }

        var current = SyncTokenOf(calendarId);
        return Task.FromResult(new GoogleChanges(syncToken != current, current));
    }

    public Task<IReadOnlyList<GoogleEvent>> ListEventsAsync(
        string accessToken, string calendarId, DateTimeOffset from, DateTimeOffset to, CancellationToken cancellationToken)
    {
        Answer("list", calendarId);
        if (Gone.Contains(calendarId))
        {
            throw new GoogleCalendarGoneException(calendarId);
        }

        Listed.Add((calendarId, from, to));
        IReadOnlyList<GoogleEvent> listed = [.. Occurrences(calendarId, from - TimeSpan.FromDays(1), to).Where(e => End(e) > from && Start(e) < to)];
        return AfterListing is { } after ? AnswerLate(after, listed) : Task.FromResult(listed);
    }

    /// <summary>Series Google leaves out when asked for every rule at once.</summary>
    public HashSet<string> RulesLeftOut { get; } = [];

    public Task<IReadOnlyDictionary<string, string>> ListSeriesRulesAsync(
        string accessToken, string calendarId, DateTimeOffset from, DateTimeOffset to, CancellationToken cancellationToken)
    {
        Answer("rules", calendarId);
        return Task.FromResult<IReadOnlyDictionary<string, string>>(EventsOf(calendarId)
            .Where(e => _series.ContainsKey(e.Id) && !RulesLeftOut.Contains(e.Id)).ToDictionary(e => e.Id, e => _series[e.Id].Rule));
    }

    // Like Google, which compares in each event's own zone, all-day dates are taken as UTC here; a day either way is no test's concern.
    private static DateTimeOffset Start(GoogleEvent e) => e.StartsAt ?? new DateTimeOffset(e.StartDate!.Value.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero);

    private static DateTimeOffset End(GoogleEvent e) => e.EndsAt ?? new DateTimeOffset(e.EndDate!.Value.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero);

    /// <summary>Each search asked of Google: the calendar, the text and the range.</summary>
    public List<(string CalendarId, string Text, DateTimeOffset? From, DateTimeOffset? To)> Searched { get; } = [];

    /// <summary>Every search says Google had more than it read.</summary>
    public bool SearchTruncates { get; set; }

    /// <summary>Calendars whose search fails as if Google could not be reached.</summary>
    public HashSet<string> SearchFails { get; } = [];

    /// <summary>How long Google takes to answer a search.</summary>
    public TimeSpan SearchTakes { get; set; } = TimeSpan.FromMilliseconds(20);

    /// <summary>Searches are refused for quota.</summary>
    public bool SearchLimited { get; set; }

    /// <summary>The most searches that were waiting for an answer at the same time.</summary>
    public int MostSearchesAtOnce { get; private set; }

    private int _searching;

    public async Task<GoogleSearch> SearchEventsAsync(
        string accessToken, string calendarId, string text, DateTimeOffset? from, DateTimeOffset? to, CancellationToken cancellationToken)
    {
        lock (Searched)
        {
            MostSearchesAtOnce = Math.Max(MostSearchesAtOnce, ++_searching);
        }

        try
        {
            await Task.Delay(SearchTakes, cancellationToken);
            lock (Searched)
            {
                return Search(calendarId, text, from, to);
            }
        }
        finally
        {
            lock (Searched)
            {
                _searching--;
            }
        }
    }

    private GoogleSearch Search(string calendarId, string text, DateTimeOffset? from, DateTimeOffset? to)
    {
        Searched.Add((calendarId, text, from, to));
        if (SearchLimited)
        {
            throw new GoogleRateLimitedException(null);
        }

        if (SearchFails.Contains(calendarId))
        {
            throw new HttpRequestException("Google could not be reached.");
        }

        if (Gone.Contains(calendarId))
        {
            throw new GoogleCalendarGoneException(calendarId);
        }

        var min = from ?? DateTimeOffset.UnixEpoch;
        var max = to ?? DateTimeOffset.UtcNow.AddYears(10);
        // Google's own search also looks in notes, which the caller has to filter out.
        IReadOnlyList<GoogleEvent> found = [.. Occurrences(calendarId, min - TimeSpan.FromDays(1), max)
            .Where(e => End(e) > min && Start(e) < max)
            .Where(e => $"{e.Title} {e.Location} {e.Description}".Contains(text, StringComparison.OrdinalIgnoreCase))
            .OrderBy(Start)];
        return new GoogleSearch(found, SearchTruncates);
    }

    /// <summary>Runs once a calendar's events are read and before they are answered, as when a save lands while Google's answer is on its way.</summary>
    public Func<Task>? AfterListing { get; set; }

    private async Task<IReadOnlyList<GoogleEvent>> AnswerLate(Func<Task> after, IReadOnlyList<GoogleEvent> listed)
    {
        AfterListing = null;
        await after();
        return listed;
    }

    public Task<GoogleEvent> InsertEventAsync(string accessToken, string calendarId, GoogleEventDraft draft, CancellationToken cancellationToken)
    {
        if (Gone.Contains(calendarId))
        {
            throw new GoogleCalendarGoneException(calendarId);
        }

        var id = draft.Id ?? $"new-{Guid.NewGuid():N}";
        if (Find(calendarId, id) is { } existing) return Task.FromResult(existing);
        Writes.Add(("insert", calendarId, id, null));
        if (draft.Recurrence is { } rule)
        {
            _series[id] = (rule, draft.TimeZone);
        }

        Put(calendarId, From(draft, id, recurringEventId: null));
        return Task.FromResult(Find(calendarId, id)!);
    }

    public async Task<GoogleEvent> PatchEventAsync(
        string accessToken, string calendarId, string eventId, string? etag, GoogleEventDraft draft, CancellationToken cancellationToken)
    {
        FailIfAsked("patch");
        Answer("patch", calendarId);
        Writes.Add(("patch", calendarId, eventId, etag));
        var current = Current(calendarId, eventId, etag);
        if (draft.Recurrence is { } rule)
        {
            _series[eventId] = (rule, draft.TimeZone);
        }

        // A patch leaves out what it does not set, so notes and people not sent stay as they were.
        Put(calendarId, From(draft, eventId, current.RecurringEventId) with
        {
            Description = draft.Description is null ? current.Description : draft.Description is "" ? null : draft.Description,
            MemberIds = draft.MemberIds ?? current.MemberIds,
            Private = draft.Private ?? current.Private,
            Countdown = draft.Countdown ?? current.Countdown,
            Remind = draft.Remind ?? current.Remind,
        });
        FailIfAsked("patch, after saving it");
        var stored = Find(calendarId, eventId)!;
        if (AfterPatch is { } after)
        {
            AfterPatch = null;
            await after();
        }

        return stored;
    }

    public Task<GoogleEvent> MoveEventAsync(
        string accessToken, string calendarId, string eventId, string toCalendarId, CancellationToken cancellationToken)
    {
        BeforeMove?.Invoke();
        BeforeMove = null;
        FailIfAsked("move");
        Answer("move", calendarId);
        Writes.Add(("move", calendarId, eventId, null));
        var current = Current(calendarId, eventId, etag: null);
        Remove(calendarId, eventId);
        Put(toCalendarId, current);
        // A series takes its occurrences that were changed on their own along.
        foreach (var changedAlone in EventsOf(calendarId).Where(e => e.RecurringEventId == eventId).ToList())
        {
            Remove(calendarId, changedAlone.Id);
            Put(toCalendarId, changedAlone);
        }
        FailIfAsked("move, after making it");
        var moved = Find(toCalendarId, eventId)!;
        AfterMove?.Invoke();
        AfterMove = null;
        return Task.FromResult(moved);
    }

    public async Task DeleteEventAsync(string accessToken, string calendarId, string eventId, string? etag, CancellationToken cancellationToken)
    {
        if (BeforeDelete is { } before)
        {
            BeforeDelete = null;
            await before();
        }

        FailIfAsked("delete");
        Writes.Add(("delete", calendarId, eventId, etag));
        if (Find(calendarId, eventId) is { } found)
        {
            Current(calendarId, eventId, etag);
            Remove(calendarId, eventId);
            if (found.RecurringEventId is not null)
            {
                _cancelled.Add(eventId);
            }

            EventsOf(calendarId).RemoveAll(e => e.RecurringEventId == eventId);
            _series.Remove(eventId);
        }
    }

    public Task<GoogleEvent?> GetEventAsync(string accessToken, string calendarId, string eventId, CancellationToken cancellationToken)
    {
        Answer("get", calendarId);
        if (FailGetAfter is { } left && (FailGetAfter = left - 1) < 0)
        {
            FailGetAfter = null;
            throw new HttpRequestException("Google could not be reached.");
        }

        return Task.FromResult(Find(calendarId, eventId));
    }

    /// <summary>The event as Google has it, refusing a change made against an older version as Google does.</summary>
    private GoogleEvent Current(string calendarId, string eventId, string? etag)
    {
        if (Gone.Contains(calendarId))
        {
            throw new GoogleCalendarGoneException(calendarId);
        }

        var current = Find(calendarId, eventId) ?? throw new GoogleEventGoneException(eventId);
        return etag is not null && etag != current.ETag ? throw new GoogleEventChangedException(eventId) : current;
    }

    private static GoogleEvent From(GoogleEventDraft draft, string id, string? recurringEventId) =>
        new(id, recurringEventId, draft.Title, draft.Location, draft.StartsAt, draft.EndsAt, draft.StartDate, draft.EndDate,
            Description: string.IsNullOrEmpty(draft.Description) ? null : draft.Description, MemberIds: draft.MemberIds ?? [], Private: draft.Private ?? false, Countdown: draft.Countdown ?? false, Remind: draft.Remind ?? EventReminders.PhoneSetting);
}
