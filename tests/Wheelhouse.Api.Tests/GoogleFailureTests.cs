using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Wheelhouse.Api.Auth;
using Wheelhouse.Api.Calendar;
using Wheelhouse.Api.Data;
using Wheelhouse.Api.Health;

namespace Wheelhouse.Api.Tests;

/// <summary>
/// Google failing in each way the sync has to live through: asking to slow down, refusing the
/// connection, failing for one calendar of several, failing part way through a read, and the
/// worker missing passes for days. In every case the cache keeps whole answers only, the screens
/// keep showing what they had, and the next pass that works catches up.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class GoogleFailureTests(ApiFactory factory)
{
    private static readonly GoogleIdentity Alex = new("google-alex", "alex@example.com", EmailVerified: true, "Alex", "Alex Rivera");

    private static readonly DateTimeOffset Soon = new(DateTimeOffset.UtcNow.Date.AddDays(2).AddHours(15), TimeSpan.Zero);

    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    private static GoogleEvent Timed(string id, string title, DateTimeOffset startsAt, string? series = null) =>
        new(id, series, title, Location: null, startsAt, startsAt.AddHours(1), null, null);

    private static HttpRequestException ServerError() => new("Google answered 500.", null, HttpStatusCode.InternalServerError);

    private static HttpRequestException Unauthorized() => new("Google answered 401.", null, HttpStatusCode.Unauthorized);

    /// <summary>A family connected to Google showing Alex's calendar and the family calendar, each with an event, synced once.</summary>
    private async Task<GoogleFamily> SyncedAsync(TimeProvider? time = null)
    {
        var family = await GoogleFamily.StartAsync(factory, Alex);
        await GoogleFamily.ConnectAsync(family.Parent);
        var alex = (await family.FamilyAsync()).Members.Single().Id;
        (await family.Parent.PutAsJsonAsync("/api/calendar/sources", new CalendarChoicesRequest(
        [
            new CalendarChoiceRequest("alex-cal", alex),
            new CalendarChoiceRequest("family-cal", null),
        ]), ApiFactory.Json)).EnsureSuccessStatusCode();
        family.Google.Put("alex-cal", Timed("swim", "Swim practice", Soon));
        family.Google.Put("family-cal", Timed("dinner", "Family dinner", Soon.AddHours(3)));
        Assert.True(await family.SyncAsync(time));
        return family;
    }

    private static async Task<CalendarResponse> CalendarOf(HttpClient client) =>
        (await client.GetFromJsonAsync<CalendarResponse>(
            $"/api/calendar?from={Today.AddDays(-1):yyyy-MM-dd}&to={Today.AddDays(8):yyyy-MM-dd}", ApiFactory.Json))!;

    private static async Task<string[]> TitlesOf(GoogleFamily family) =>
        [.. (await CalendarOf(family.Parent)).Events.Select(e => e.Title).Order()];

    /// <summary>Each chosen calendar's sync token and last sync, as the database has them.</summary>
    private static async Task<Dictionary<string, (string? SyncToken, DateTimeOffset? LastSyncedAt)>> SourcesOf(GoogleFamily family)
    {
        var familyId = (await family.FamilyAsync()).Id;
        await using var scope = family.WithFake.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<WheelhouseDbContext>();
        return await db.CalendarSources.IgnoreQueryFilters().Where(s => s.FamilyId == familyId)
            .ToDictionaryAsync(s => s.GoogleCalendarId, s => (s.SyncToken, s.LastSyncedAt));
    }

    private static async Task<string> CalendarHealthOf(GoogleFamily family)
    {
        using var client = family.WithFake.CreateClient();
        var response = await client.GetAsync("/health");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<HealthResponse>())!.Checks["calendar"];
    }

    /// <summary>The event with a new title, at the same time, in its calendar or another.</summary>
    private static EventRequest Renamed(EventResponse e, string title, Guid? calendarId = null)
    {
        var day = DateOnly.FromDateTime(e.StartsAt!.Value.UtcDateTime);
        var start = TimeOnly.FromDateTime(e.StartsAt.Value.UtcDateTime);
        var endsAt = e.EndsAt!.Value.UtcDateTime;
        return new EventRequest(calendarId ?? e.CalendarId, title, null, false, day, start, DateOnly.FromDateTime(endsAt), TimeOnly.FromDateTime(endsAt), Version: e.Version);
    }

    private static Task<HttpResponseMessage> ChangeAsync(GoogleFamily family, EventResponse e, EventRequest request, string query = "", CancellationToken cancellationToken = default) =>
        family.Parent.PutAsJsonAsync($"/api/calendar/events/{e.Id}{query}", request, ApiFactory.Json, cancellationToken);

    private static async Task<EventResponse> EventOf(GoogleFamily family, string title) =>
        (await CalendarOf(family.Parent)).Events.First(e => e.Title == title);

    /// <summary>A weekly series on Alex's calendar, synced, by its first occurrence.</summary>
    private static async Task<EventResponse> PianoAsync(GoogleFamily family)
    {
        family.Google.PutSeries("alex-cal", Timed("piano", "Piano", Soon.AddHours(5)), "RRULE:FREQ=WEEKLY", "UTC");
        await family.SyncAsync();
        return await EventOf(family, "Piano");
    }

    private static async Task<EventResponse> SecondPianoAsync(GoogleFamily family) =>
        (await family.Parent.GetFromJsonAsync<CalendarResponse>($"/api/calendar?from={Today:yyyy-MM-dd}&to={Today.AddDays(14):yyyy-MM-dd}", ApiFactory.Json))!
            .Events.Where(e => e.Title == "Piano").ElementAt(1);

    [Theory]
    [InlineData("?series=true")]
    [InlineData("?following=true")]
    public async Task Changing_a_series_keeps_an_event_another_screen_adds_meanwhile(string query)
    {
        await using var family = await SyncedAsync();
        await PianoAsync(family);
        // The second occurrence, so that this and following splits the series.
        var piano = await SecondPianoAsync(family);
        var swim = await EventOf(family, "Swim practice");
        HttpStatusCode? added = null;
        family.Google.AfterListing = async () => added =
            (await family.Parent.PostAsJsonAsync("/api/calendar/events", Renamed(swim, "Dentist") with { Version = null }, ApiFactory.Json)).StatusCode;

        var changed = await ChangeAsync(family, piano, Renamed(piano, "Piano with Ms Lee"), query);

        Assert.Equal((HttpStatusCode.OK, HttpStatusCode.Created), (changed.StatusCode, added));
        Assert.Contains("Dentist", await TitlesOf(family));
        Assert.Contains(query == "?series=true" ? "Piano with Ms Lee" : "Piano", await TitlesOf(family));
    }

    [Fact]
    public async Task A_new_series_keeps_an_event_another_screen_adds_meanwhile()
    {
        await using var family = await SyncedAsync();
        var swim = await EventOf(family, "Swim practice");
        family.Google.AfterListing = async () =>
            (await family.Parent.PostAsJsonAsync("/api/calendar/events", Renamed(swim, "Dentist"), ApiFactory.Json)).EnsureSuccessStatusCode();

        // With an operation id, as the screens send, the create has a transaction of its own open.
        var series = await family.Parent.PostAsJsonAsync("/api/calendar/events",
            Renamed(swim, "Choir") with { Repeat = EventRepeat.Weekly, CreationId = Guid.NewGuid() }, ApiFactory.Json);

        Assert.Equal(HttpStatusCode.Created, series.StatusCode);
        Assert.Contains("Dentist", await TitlesOf(family));
        Assert.Contains("Choir", await TitlesOf(family));
    }

    [Fact]
    public async Task A_series_is_still_answered_when_other_saves_keep_landing()
    {
        await using var family = await SyncedAsync();
        var piano = await PianoAsync(family);
        var swim = await EventOf(family, "Swim practice");
        var saves = 0;
        async Task SaveAgain()
        {
            (await family.Parent.PostAsJsonAsync("/api/calendar/events", Renamed(swim, $"Save {++saves}") with { Version = null }, ApiFactory.Json)).EnsureSuccessStatusCode();
            family.Google.AfterListing = SaveAgain;
        }

        family.Google.AfterListing = SaveAgain;
        var changed = await ChangeAsync(family, piano, Renamed(piano, "Piano with Ms Lee"), "?series=true");
        family.Google.AfterListing = null;

        Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
        Assert.Equal(3, saves);
        var shown = await TitlesOf(family);
        Assert.Contains("Save 3", shown);
        Assert.Contains("Piano with Ms Lee", shown);
        Assert.DoesNotContain("Piano", shown);
    }

    [Fact]
    public async Task A_move_google_fails_leaves_the_event_as_it_was_and_the_same_save_works_again()
    {
        await using var family = await SyncedAsync();
        var swim = await EventOf(family, "Swim practice");
        var request = Renamed(swim, "Swim meet", (await EventOf(family, "Family dinner")).CalendarId);
        family.Google.Failing.Add("move");

        var failed = await ChangeAsync(family, swim, request);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, failed.StatusCode);
        Assert.Equal("Swim practice", family.Google.Find("alex-cal", "swim")!.Title);

        var retried = await ChangeAsync(family, swim, request);
        Assert.Equal(HttpStatusCode.OK, retried.StatusCode);
        Assert.Equal("Swim meet", family.Google.Find("family-cal", "swim")!.Title);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_change_google_fails_after_the_move_is_moved_back_and_the_same_save_works_again(bool series)
    {
        await using var family = await SyncedAsync();
        var original = series ? await PianoAsync(family) : await EventOf(family, "Swim practice");
        var (id, query) = series ? ("piano", "?series=true") : ("swim", "");
        var request = Renamed(original, "Renamed", (await EventOf(family, "Family dinner")).CalendarId);
        family.Google.Failing.Add("patch");

        var failed = await ChangeAsync(family, original, request, query);
        Assert.Equal(HttpStatusCode.Conflict, failed.StatusCode);
        Assert.Contains("nothing changed", await failed.Content.ReadAsStringAsync());
        Assert.Equal(original.Title, family.Google.Find("alex-cal", id)!.Title);

        var again = await EventOf(family, original.Title);
        var retried = await ChangeAsync(family, again, request with { Version = original.Version }, query);
        Assert.Equal(HttpStatusCode.OK, retried.StatusCode);
        Assert.Equal("Renamed", family.Google.Find("family-cal", id)!.Title);
    }

    [Theory]
    [InlineData("patch, after saving it")]
    [InlineData("move, after making it")]
    public async Task A_move_and_change_whose_answer_was_lost_is_seen_to_have_worked(string lost)
    {
        await using var family = await SyncedAsync();
        var swim = await EventOf(family, "Swim practice");
        var everyone = (await EventOf(family, "Family dinner")).CalendarId;
        family.Google.Failing.Add(lost);

        var changed = await ChangeAsync(family, swim, Renamed(swim, "Swim meet", everyone));

        Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
        Assert.Equal((swim.Id, everyone), (await EventOf(family, "Swim meet") is var shown ? (shown.Id, shown.CalendarId) : default));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_move_that_cannot_be_taken_back_shows_the_event_where_it_is(bool series)
    {
        await using var family = await SyncedAsync();
        var original = series ? await PianoAsync(family) : await EventOf(family, "Swim practice");
        var everyone = (await EventOf(family, "Family dinner")).CalendarId;
        family.Google.Failing.Add("patch");
        family.Google.Faults.Add(("get", "family-cal", ServerError()));

        var failed = await ChangeAsync(family, original, Renamed(original, "Renamed", everyone), series ? "?series=true" : "");

        Assert.Equal(HttpStatusCode.Conflict, failed.StatusCode);
        Assert.Contains("moved this to Family", await failed.Content.ReadAsStringAsync());
        Assert.Equal(everyone, (await EventOf(family, original.Title)).CalendarId);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_move_google_refuses_keeps_the_event_and_its_calendar(bool calendarGone)
    {
        await using var family = await SyncedAsync();
        var swim = await EventOf(family, "Swim practice");
        var everyone = (await EventOf(family, "Family dinner")).CalendarId;
        family.Google.Faults.Add(("move", null, calendarGone ? new GoogleCalendarGoneException("family-cal") : new GoogleEventGoneException("swim")));

        var refused = await ChangeAsync(family, swim, Renamed(swim, "Swim meet", everyone));

        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.Contains("move this to Family", await refused.Content.ReadAsStringAsync());
        // Still there, and its own calendar still takes changes.
        var again = await EventOf(family, "Swim practice");
        Assert.Equal(HttpStatusCode.OK, (await ChangeAsync(family, again, Renamed(again, "Swim meet"))).StatusCode);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_change_made_in_google_just_before_a_move_is_not_overwritten(bool series)
    {
        await using var family = await SyncedAsync();
        var original = series ? await PianoAsync(family) : await EventOf(family, "Swim practice");
        var id = series ? "piano" : "swim";
        var everyone = (await EventOf(family, "Family dinner")).CalendarId;
        // Someone renames it in Google after its version was checked, and a move checks none.
        family.Google.BeforeMove = () => family.Google.Put("alex-cal", family.Google.Find("alex-cal", id)! with { Title = "Theirs" });

        var overtaken = await ChangeAsync(family, original, Renamed(original, "Ours", everyone), series ? "?series=true" : "");

        Assert.Equal(HttpStatusCode.Conflict, overtaken.StatusCode);
        Assert.Equal("Theirs", family.Google.Find("alex-cal", id)?.Title);
        Assert.Null(family.Google.Find("family-cal", id));
        if (!series)
        {
            Assert.Equal("Theirs", (await overtaken.Content.ReadFromJsonAsync<EventResponse>(ApiFactory.Json))!.Title);
        }
    }

    [Fact]
    public async Task A_change_overtaken_after_the_move_is_not_said_to_be_saved()
    {
        await using var family = await SyncedAsync();
        var swim = await EventOf(family, "Swim practice");
        var everyone = (await EventOf(family, "Family dinner")).CalendarId;
        // Someone changes the event in Google between the move and the notes being saved.
        family.Google.AfterMove = () => family.Google.Put("family-cal", family.Google.Find("family-cal", "swim")!);

        var failed = await ChangeAsync(family, swim, Renamed(swim, "Swim practice", everyone) with { Description = "Bring goggles" });

        Assert.Equal(HttpStatusCode.Conflict, failed.StatusCode);
        Assert.Equal(everyone, (await EventOf(family, "Swim practice")).CalendarId);
    }

    [Fact]
    public async Task Ending_a_series_whose_events_another_save_took_away_still_works()
    {
        await using var family = await SyncedAsync();
        await PianoAsync(family);
        var familyId = (await family.FamilyAsync()).Id;
        // The series' events, over fifty, are read before Google is asked and gone when they are saved.
        family.Google.AfterPatch = async () =>
        {
            await using var scope = family.WithFake.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<WheelhouseDbContext>();
            Assert.True(await db.EventInstances.IgnoreQueryFilters().Where(e => e.FamilyId == familyId && e.RecurringEventId == "piano").ExecuteDeleteAsync() > 50);
        };

        var ended = await family.Parent.DeleteAsync($"/api/calendar/events/{(await SecondPianoAsync(family)).Id}?following=true");

        Assert.Equal(HttpStatusCode.NoContent, ended.StatusCode);
        Assert.DoesNotContain("Piano", await TitlesOf(family));
    }

    [Fact]
    public async Task An_event_two_screens_delete_at_once_is_deleted_for_both()
    {
        await using var family = await SyncedAsync();
        var swim = await EventOf(family, "Swim practice");
        HttpStatusCode? second = null;
        family.Google.BeforeDelete = async () => second = (await family.Parent.DeleteAsync($"/api/calendar/events/{swim.Id}")).StatusCode;

        var first = await family.Parent.DeleteAsync($"/api/calendar/events/{swim.Id}");

        Assert.Equal((HttpStatusCode.NoContent, HttpStatusCode.NoContent), (first.StatusCode, second));
        Assert.DoesNotContain("Swim practice", await TitlesOf(family));
    }

    [Fact]
    public async Task An_event_deleted_while_its_change_is_saved_is_not_found()
    {
        await using var family = await SyncedAsync();
        var swim = await EventOf(family, "Swim practice");
        family.Google.AfterPatch = async () => await DeletedElsewhereAsync(family, swim.Id);

        var changed = await ChangeAsync(family, swim, Renamed(swim, "Swim meet"));

        Assert.Equal(HttpStatusCode.NotFound, changed.StatusCode);
    }

    private static async Task DeletedElsewhereAsync(GoogleFamily family, Guid eventId)
    {
        await using var scope = family.WithFake.Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<WheelhouseDbContext>().EventInstances.IgnoreQueryFilters().Where(e => e.Id == eventId).ExecuteDeleteAsync();
    }

    [Fact]
    public async Task An_event_a_sync_caches_while_it_is_moved_shows_once()
    {
        await using var family = await SyncedAsync();
        var swim = await EventOf(family, "Swim practice");
        family.Google.AfterPatch = async () => await family.SyncAsync();

        var changed = await ChangeAsync(family, swim, Renamed(swim, "Swim meet", (await EventOf(family, "Family dinner")).CalendarId));

        Assert.Contains(changed.StatusCode, (HttpStatusCode[])[HttpStatusCode.OK, HttpStatusCode.NotFound]);
        await family.SyncAsync();
        Assert.Equal(["Family dinner", "Swim meet"], await TitlesOf(family));
    }

    [Theory]
    [InlineData("PUT", "")]
    [InlineData("DELETE", "")]
    [InlineData("PUT", "?following=true")]
    [InlineData("DELETE", "?following=true")]
    public async Task A_conflict_whose_new_version_cannot_be_read_asks_the_screen_to_try_again(string method, string query)
    {
        await using var family = await SyncedAsync();
        await PianoAsync(family);
        var piano = await SecondPianoAsync(family);
        family.Google.Faults.Add(("patch", null, new GoogleEventChangedException("piano")));
        // The first reads look at the event and its series before the change; the one after the conflict fails.
        family.Google.FailGetAfter = query.Length > 0 ? 2 : 0;
        if (method == "DELETE" && query.Length == 0)
        {
            family.Google.BeforeDelete = () => throw new GoogleEventChangedException("piano");
        }

        var response = method == "PUT"
            ? await ChangeAsync(family, piano, Renamed(piano, "Mine"), query)
            : await family.Parent.DeleteAsync($"/api/calendar/events/{piano.Id}{query}");

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
    }

    [Fact]
    public async Task A_change_is_finished_when_the_screen_goes_away_once_google_has_it()
    {
        await using var family = await SyncedAsync();
        var swim = await EventOf(family, "Swim practice");
        using var leaving = new CancellationTokenSource();
        family.Google.AfterPatch = async () =>
        {
            leaving.Cancel();
            // Time for the server to notice that the request was dropped.
            await Task.Delay(300);
        };

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => ChangeAsync(family, swim, Renamed(swim, "Swim meet"), cancellationToken: leaving.Token));

        for (var wait = 0; wait < 50 && !(await TitlesOf(family)).Contains("Swim meet"); wait++)
        {
            await Task.Delay(100);
        }

        Assert.Contains("Swim meet", await TitlesOf(family));
    }

    [Theory]
    [InlineData("sync")]
    [InlineData("save")]
    [InlineData("choices")]
    public async Task A_parent_reconnecting_is_not_undone_by_a_refusal_of_the_old_connection(string refused)
    {
        await using var family = await SyncedAsync();
        var swim = await EventOf(family, "Swim practice");
        family.Google.BeforeRefusal = async () => await GoogleFamily.ConnectAsync(family.Parent, "second");

        if (refused == "sync")
        {
            Assert.True(await family.SyncAsync());
        }
        else
        {
            var answer = refused == "save"
                ? await ChangeAsync(family, swim, Renamed(swim, "Swim meet"))
                : await family.Parent.GetAsync("/api/calendar/sources");
            Assert.Equal(HttpStatusCode.ServiceUnavailable, answer.StatusCode);
        }

        Assert.False((await CalendarOf(family.Parent)).NeedsReconnect);
        // The new connection works at once.
        Assert.Equal(HttpStatusCode.OK, (await ChangeAsync(family, swim, Renamed(swim, "Swim meet"))).StatusCode);
    }

    [Fact]
    public async Task Google_asking_to_slow_down_stops_the_pass_and_keeps_every_cached_event()
    {
        await using var family = await SyncedAsync();
        family.Google.Put("alex-cal", Timed("swim", "Swim meet", Soon));
        family.Google.Put("family-cal", Timed("movie", "Movie night", Soon.AddDays(1)));
        var before = await SourcesOf(family);
        family.Google.Calls.Clear();
        family.Google.Faults.Add(("changes", "alex-cal", new GoogleRateLimitedException(TimeSpan.FromMinutes(5))));

        var refused = await Assert.ThrowsAsync<GoogleRateLimitedException>(() => family.SyncAsync());

        Assert.Equal(TimeSpan.FromMinutes(5), refused.RetryAfter);
        Assert.Equal(["Family dinner", "Swim practice"], await TitlesOf(family));
        // The other calendar would be refused too, so it is not asked; neither calendar's sync token moves.
        Assert.DoesNotContain(family.Google.Calls, call => call.CalendarId == "family-cal");
        Assert.Equal(before, await SourcesOf(family));

        Assert.True(await family.SyncAsync());
        Assert.Equal(["Family dinner", "Movie night", "Swim meet"], await TitlesOf(family));
    }

    [Fact]
    public async Task One_calendar_failing_does_not_hold_up_the_others_and_catches_up_next_pass()
    {
        await using var family = await SyncedAsync();
        family.Google.Put("alex-cal", Timed("swim", "Swim meet", Soon));
        family.Google.Put("family-cal", Timed("movie", "Movie night", Soon.AddDays(1)));
        var before = await SourcesOf(family);
        // Alex's calendar comes first and fails; the family calendar after it still syncs.
        family.Google.Faults.Add(("list", "alex-cal", ServerError()));

        var failed = await Assert.ThrowsAsync<HttpRequestException>(() => family.SyncAsync());

        Assert.Equal(HttpStatusCode.InternalServerError, failed.StatusCode);
        Assert.Equal(["Family dinner", "Movie night", "Swim practice"], await TitlesOf(family));
        var after = await SourcesOf(family);
        Assert.Equal(before["alex-cal"], after["alex-cal"]);
        Assert.NotEqual(before["family-cal"].SyncToken, after["family-cal"].SyncToken);

        Assert.True(await family.SyncAsync());
        Assert.Equal(["Family dinner", "Movie night", "Swim meet"], await TitlesOf(family));
    }

    [Fact]
    public async Task Several_calendars_failing_are_all_reported()
    {
        await using var family = await SyncedAsync();
        family.Google.Put("alex-cal", Timed("swim", "Swim meet", Soon));
        family.Google.Put("family-cal", Timed("movie", "Movie night", Soon.AddDays(1)));
        family.Google.Faults.Add(("changes", "alex-cal", ServerError()));
        family.Google.Faults.Add(("list", "family-cal", new TaskCanceledException("Google took longer than 20 seconds.")));

        var failed = await Assert.ThrowsAsync<AggregateException>(() => family.SyncAsync());

        Assert.Equal(2, failed.InnerExceptions.Count);
        Assert.Equal(["Family dinner", "Swim practice"], await TitlesOf(family));
    }

    [Fact]
    public async Task A_read_that_fails_part_way_leaves_the_calendar_as_it_was_and_is_read_again()
    {
        await using var family = await SyncedAsync();
        // The events are read, but asking for the new series' rule fails: nothing half-read is kept.
        family.Google.PutSeries("alex-cal", Timed("piano", "Piano lesson", Soon.AddHours(5)), "RRULE:FREQ=WEEKLY", "UTC");
        family.Google.Remove("alex-cal", "swim");
        var before = await SourcesOf(family);
        var changeNumber = (await CalendarOf(family.Parent)).ChangeNumber;
        family.Google.Faults.Add(("get", "alex-cal", ServerError()));

        await Assert.ThrowsAsync<HttpRequestException>(() => family.SyncAsync());

        var calendar = await CalendarOf(family.Parent);
        Assert.Equal(["Family dinner", "Swim practice"], calendar.Events.Select(e => e.Title).Order());
        Assert.Equal(changeNumber, calendar.ChangeNumber);
        Assert.Equal(before["alex-cal"], (await SourcesOf(family))["alex-cal"]);

        Assert.True(await family.SyncAsync());
        var caughtUp = await CalendarOf(family.Parent);
        Assert.Equal(["Family dinner", "Piano lesson"], caughtUp.Events.Select(e => e.Title).Order());
        Assert.Equal("RRULE:FREQ=WEEKLY", caughtUp.Events.Single(e => e.Title == "Piano lesson").Recurrence);
    }

    [Fact]
    public async Task Google_unreachable_for_a_token_is_tried_again_and_never_asks_a_parent_to_reconnect()
    {
        await using var family = await SyncedAsync();
        family.Google.Faults.Add(("token", null, new HttpRequestException("No route to Google.")));

        await Assert.ThrowsAsync<HttpRequestException>(() => family.SyncAsync());

        var calendar = await CalendarOf(family.Parent);
        Assert.False(calendar.NeedsReconnect);
        Assert.Equal(["Family dinner", "Swim practice"], calendar.Events.Select(e => e.Title).Order());
        Assert.True(await family.SyncAsync());
    }

    [Fact]
    public async Task An_access_token_refused_part_way_stops_the_pass_and_the_next_pass_learns_the_grant_was_revoked()
    {
        await using var family = await SyncedAsync();
        family.Google.Put("family-cal", Timed("movie", "Movie night", Soon.AddDays(1)));
        family.Google.Calls.Clear();
        // The grant is revoked in Google while the pass runs: the token it got first stops working.
        family.Google.Faults.Add(("changes", "alex-cal", Unauthorized()));

        var refused = await Assert.ThrowsAsync<HttpRequestException>(() => family.SyncAsync());

        Assert.Equal(HttpStatusCode.Unauthorized, refused.StatusCode);
        Assert.DoesNotContain(family.Google.Calls, call => call.CalendarId == "family-cal");
        Assert.False((await CalendarOf(family.Parent)).NeedsReconnect);

        family.Google.Revoked = true;
        Assert.False(await family.SyncAsync());
        var calendar = await CalendarOf(family.Parent);
        Assert.True(calendar.NeedsReconnect);
        Assert.Equal(["Family dinner", "Swim practice"], calendar.Events.Select(e => e.Title).Order());

        // Once a parent connects again, the first pass brings in what changed meanwhile.
        family.Google.Revoked = false;
        Assert.Equal(HttpStatusCode.Redirect, (await GoogleFamily.ConnectAsync(family.Parent, code: "again")).StatusCode);
        Assert.True(await family.SyncAsync());
        calendar = await CalendarOf(family.Parent);
        Assert.False(calendar.NeedsReconnect);
        Assert.Equal(["Family dinner", "Movie night", "Swim practice"], calendar.Events.Select(e => e.Title).Order());
    }

    [Fact]
    public async Task After_days_without_a_pass_one_pass_catches_up_and_health_said_so_meanwhile()
    {
        var then = DateTimeOffset.UtcNow - TimeSpan.FromDays(10);
        await using var family = await SyncedAsync(new FixedTime(then));
        Assert.Equal("Degraded", await CalendarHealthOf(family));
        // While no pass ran, Google changed things and let the old sync token lapse.
        family.Google.Expired.Add(family.Google.SyncTokenOf("alex-cal"));
        family.Google.Remove("alex-cal", "swim");
        family.Google.Put("alex-cal", Timed("dentist", "Dentist", Soon.AddDays(1)));
        family.Google.Listed.Clear();

        Assert.True(await family.SyncAsync());

        Assert.Equal(["Dentist", "Family dinner"], await TitlesOf(family));
        // Both calendars were read in full for a window around today, not around the last pass.
        Assert.Equal(["alex-cal", "family-cal"], family.Google.Listed.Select(l => l.CalendarId).Order());
        Assert.All(family.Google.Listed, listed =>
            Assert.InRange(DateTimeOffset.UtcNow - CalendarSync.Behind - listed.From, TimeSpan.FromMinutes(-1), TimeSpan.FromMinutes(1)));
        Assert.Equal("Healthy", await CalendarHealthOf(family));
    }

    [Fact]
    public async Task A_calendar_that_never_synced_is_reported_once_the_connection_is_old_enough()
    {
        await using var family = await GoogleFamily.StartAsync(factory, Alex);
        await GoogleFamily.ConnectAsync(family.Parent);
        (await family.Parent.PutAsJsonAsync("/api/calendar/sources", new CalendarChoicesRequest(
            [new CalendarChoiceRequest("family-cal", null)]), ApiFactory.Json)).EnsureSuccessStatusCode();
        Assert.Equal("Healthy", await CalendarHealthOf(family));

        var familyId = (await family.FamilyAsync()).Id;
        await using (var scope = family.WithFake.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<WheelhouseDbContext>();
            await db.GoogleConnections.IgnoreQueryFilters().Where(c => c.FamilyId == familyId)
                .ExecuteUpdateAsync(c => c.SetProperty(x => x.ConnectedAt, DateTimeOffset.UtcNow - TimeSpan.FromHours(1)));
        }

        Assert.Equal("Degraded", await CalendarHealthOf(family));
        Assert.True(await family.SyncAsync());
        Assert.Equal("Healthy", await CalendarHealthOf(family));
    }

    [Fact]
    public async Task A_change_google_refuses_for_quota_keeps_the_calendar_writable()
    {
        await using var family = await SyncedAsync();
        var swim = (await CalendarOf(family.Parent)).Events.Single(e => e.Title == "Swim practice");
        var day = DateOnly.FromDateTime(Soon.UtcDateTime);
        family.Google.Faults.Add(("patch", "alex-cal", new GoogleRateLimitedException(null)));

        var refused = await family.Parent.PutAsJsonAsync($"/api/calendar/events/{swim.Id}",
            new EventRequest(swim.CalendarId, "Swim meet", null, false, day, new(15, 0), day, new(16, 0)), ApiFactory.Json);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, refused.StatusCode);
        var calendar = await CalendarOf(family.Parent);
        Assert.True(calendar.Calendars.Single(c => c.Id == swim.CalendarId).CanWrite);
        Assert.Equal(swim.Title, calendar.Events.Single(e => e.Id == swim.Id).Title);

        var saved = await family.Parent.PutAsJsonAsync($"/api/calendar/events/{swim.Id}",
            new EventRequest(swim.CalendarId, "Swim meet", null, false, day, new(15, 0), day, new(16, 0)), ApiFactory.Json);
        saved.EnsureSuccessStatusCode();
    }

    [Fact]
    public void Each_failure_in_a_row_doubles_the_wait_and_google_is_never_asked_sooner_than_it_said()
    {
        var time = new FixedTime(DateTimeOffset.UtcNow);
        var interval = TimeSpan.FromMinutes(2);
        var backoff = new CalendarSyncBackoff(time, Options.Create(new CalendarSyncOptions { Interval = interval }));
        var family = Guid.NewGuid();
        var other = Guid.NewGuid();

        Assert.False(backoff.IsWaiting(family));
        backoff.Failed(family, new HttpRequestException("Google answered 500."));
        Assert.Equal(time.Now + interval, backoff.NotBefore(family));
        backoff.Failed(family, new HttpRequestException("Google answered 500."));
        Assert.Equal(time.Now + 2 * interval, backoff.NotBefore(family));
        Assert.True(backoff.IsWaiting(family));
        Assert.False(backoff.IsWaiting(other));

        // Google asking to slow down doubles it once more, and what Google asked for wins when longer.
        backoff.Failed(family, new GoogleRateLimitedException(null));
        Assert.Equal(time.Now + 8 * interval, backoff.NotBefore(family));
        backoff.Failed(other, new GoogleRateLimitedException(TimeSpan.FromMinutes(20)));
        Assert.Equal(time.Now + TimeSpan.FromMinutes(20), backoff.NotBefore(other));

        for (var i = 0; i < 20; i++)
        {
            backoff.Failed(family, new HttpRequestException("Google answered 500."));
        }

        Assert.Equal(time.Now + CalendarSyncBackoff.Longest, backoff.NotBefore(family));
        time.Now += CalendarSyncBackoff.Longest;
        Assert.False(backoff.IsWaiting(family));

        backoff.Succeeded(family);
        Assert.Null(backoff.NotBefore(family));
        backoff.Failed(family, new HttpRequestException("Google answered 500."));
        Assert.Equal(time.Now + interval, backoff.NotBefore(family));
    }

    private sealed class FixedTime(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = now;

        public override DateTimeOffset GetUtcNow() => Now;
    }
}
