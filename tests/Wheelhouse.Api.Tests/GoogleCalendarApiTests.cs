using System.Net;
using System.Text;
using Microsoft.Extensions.Options;
using Wheelhouse.Api.Auth;
using Wheelhouse.Api.Calendar;

namespace Wheelhouse.Api.Tests;

/// <summary>The real Google client, talking to a stand-in for Google's HTTP endpoints.</summary>
public sealed class GoogleCalendarApiTests
{
    private static GoogleCalendarApi ApiOver(Func<HttpRequestMessage, string, (HttpStatusCode, string)> google, List<string>? sent = null, GoogleAccessTokens? tokens = null) =>
        new(
            new HttpClient(new StandIn(google, sent ?? [])),
            Options.Create(new GoogleSignInOptions { ClientId = "client", ClientSecret = "secret" }),
            tokens ?? new GoogleAccessTokens(TimeProvider.System));

    /// <summary>An ID token as Google sends it: header, claims and signature, base64url-encoded.</summary>
    private static string IdToken(string claims) =>
        $"e30.{Convert.ToBase64String(Encoding.UTF8.GetBytes(claims)).TrimEnd('=').Replace('+', '-').Replace('/', '_')}.sig";

    [Fact]
    public async Task A_code_becomes_a_refresh_token_for_the_account_it_names()
    {
        var sent = new List<string>();
        var api = ApiOver((_, _) => (HttpStatusCode.OK,
            $$"""{"access_token":"a","refresh_token":"r","id_token":"{{IdToken("""{"email":"family.calendars@example.com"}""")}}","scope":"openid email https://www.googleapis.com/auth/calendar"}"""), sent);

        var grant = await api.ExchangeCodeAsync("the-code", "https://example.com/api/calendar/google/callback", CancellationToken.None);

        Assert.Equal(new GoogleGrant("r", "family.calendars@example.com", "openid email https://www.googleapis.com/auth/calendar"), grant);
        var form = Assert.Single(sent);
        Assert.Contains("grant_type=authorization_code", form);
        Assert.Contains("code=the-code", form);
        Assert.Contains("client_secret=secret", form);
    }

    [Fact]
    public async Task The_calendar_list_is_read_page_by_page_with_a_fresh_access_token()
    {
        var api = ApiOver((request, _) => request.RequestUri!.AbsoluteUri switch
        {
            GoogleCalendarApi.TokenEndpoint => (HttpStatusCode.OK, """{"access_token":"fresh"}"""),
            var url when url.Contains("pageToken=next") => (HttpStatusCode.OK,
                """{"items":[{"id":"kid","summary":"Kid","accessRole":"reader"}]}"""),
            _ when request.Headers.Authorization?.Parameter == "fresh" => (HttpStatusCode.OK,
                """{"items":[{"id":"me@example.com","summary":"me@example.com","summaryOverride":"Family","backgroundColor":"#9fc6e7","accessRole":"owner","primary":true}],"nextPageToken":"next"}"""),
            _ => (HttpStatusCode.Unauthorized, "{}"),
        });

        var calendars = await api.ListCalendarsAsync("refresh", CancellationToken.None);

        Assert.Equal(
            [
                new GoogleCalendarEntry("me@example.com", "Family", "#9fc6e7", CanWrite: true, Primary: true),
                new GoogleCalendarEntry("kid", "Kid", null, CanWrite: false, Primary: false),
            ],
            calendars);
    }

    [Fact]
    public async Task An_access_token_is_used_again_until_shortly_before_it_expires()
    {
        var clock = new ManualTime();
        var asked = 0;
        // Each request gets a client of its own, as on a server; the tokens are shared.
        var tokens = new GoogleAccessTokens(clock);
        GoogleCalendarApi Api() => ApiOver((_, _) => (HttpStatusCode.OK, $$"""{"access_token":"a{{++asked}}","expires_in":3599}"""), tokens: tokens);

        Assert.Equal("a1", await Api().AccessTokenAsync("refresh", CancellationToken.None));
        clock.Now += TimeSpan.FromMinutes(50);
        Assert.Equal("a1", await Api().AccessTokenAsync("refresh", CancellationToken.None));
        // Another connection has a token of its own.
        Assert.Equal("a2", await Api().AccessTokenAsync("reconnected", CancellationToken.None));
        clock.Now += TimeSpan.FromMinutes(6);
        Assert.Equal("a3", await Api().AccessTokenAsync("refresh", CancellationToken.None));
    }

    [Fact]
    public async Task An_access_token_google_refuses_or_revokes_is_not_used_again()
    {
        var asked = 0;
        var api = ApiOver((request, _) => request.RequestUri!.AbsoluteUri switch
        {
            GoogleCalendarApi.TokenEndpoint => (HttpStatusCode.OK, $$"""{"access_token":"a{{++asked}}","expires_in":3599}"""),
            GoogleCalendarApi.RevokeEndpoint => (HttpStatusCode.OK, "{}"),
            _ => (HttpStatusCode.Unauthorized, "{}"),
        });

        var first = await api.AccessTokenAsync("refresh", CancellationToken.None);
        await Assert.ThrowsAsync<HttpRequestException>(() => api.ListChangesAsync(first, "kid-cal", null, CancellationToken.None));
        Assert.Equal("a2", await api.AccessTokenAsync("refresh", CancellationToken.None));

        await api.RevokeAsync("refresh", CancellationToken.None);
        Assert.Equal("a3", await api.AccessTokenAsync("refresh", CancellationToken.None));
    }

    [Fact]
    public async Task The_rules_of_every_series_are_read_page_by_page()
    {
        var asked = new List<string>();
        var api = ApiOver((request, _) =>
        {
            var url = request.RequestUri!.AbsoluteUri;
            asked.Add(url);
            return (HttpStatusCode.OK, url.Contains("pageToken=next")
                ? """{"items":[{"id":"piano","recurrence":["EXDATE;VALUE=DATE:20261224","RRULE:FREQ=WEEKLY"]}]}"""
                : """{"items":[{"id":"dentist"},{"id":"swim","recurrence":["RRULE:FREQ=DAILY"]},{"id":"swim_20261201","recurringEventId":"swim"}],"nextPageToken":"next"}""");
        });

        var rules = await api.ListSeriesRulesAsync("access", "kid-cal", new(2026, 1, 1, 0, 0, 0, TimeSpan.Zero), new(2027, 1, 1, 0, 0, 0, TimeSpan.Zero), CancellationToken.None);

        Assert.Equal(new Dictionary<string, string> { ["swim"] = "RRULE:FREQ=DAILY", ["piano"] = "RRULE:FREQ=WEEKLY" }, rules);
        Assert.Equal(2, asked.Count);
        Assert.All(asked, url => Assert.DoesNotContain("singleEvents", url));
    }

    private sealed class ManualTime : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = new(2026, 12, 1, 12, 0, 0, TimeSpan.Zero);

        public override DateTimeOffset GetUtcNow() => Now;
    }

    [Fact]
    public async Task An_invalid_grant_means_the_connection_was_revoked()
    {
        var api = ApiOver((_, _) => (HttpStatusCode.BadRequest, """{"error":"invalid_grant","error_description":"Token has been expired or revoked."}"""));

        await Assert.ThrowsAsync<GoogleGrantRevokedException>(() => api.ListCalendarsAsync("refresh", CancellationToken.None));
    }

    [Fact]
    public async Task Events_in_a_window_come_back_one_per_occurrence_page_by_page()
    {
        var asked = new List<string>();
        var api = ApiOver((request, _) =>
        {
            var url = request.RequestUri!.AbsoluteUri;
            asked.Add(url);
            return url.Contains("pageToken=2")
                ? (HttpStatusCode.OK, """{"items":[{"id":"trip","status":"confirmed","summary":" Field trip ","start":{"date":"2026-10-20"},"end":{"date":"2026-10-21"}}]}""")
                : (HttpStatusCode.OK, """
                    {"items":[
                      {"id":"swim_20261016T220000Z","status":"confirmed","summary":"Swim","location":"Pool","recurringEventId":"swim","start":{"dateTime":"2026-10-16T15:00:00-07:00"},"end":{"dateTime":"2026-10-16T16:00:00-07:00"}},
                      {"id":"private","status":"confirmed","start":{"dateTime":"2026-10-17T09:00:00Z"},"end":{"dateTime":"2026-10-17T10:00:00Z"}},
                      {"id":"called-off","status":"cancelled","summary":"Called off","start":{"date":"2026-10-18"},"end":{"date":"2026-10-19"}}
                    ],"nextPageToken":"2"}
                    """);
        });

        var events = await api.ListEventsAsync("access", "alex@group.calendar.google.com",
            new DateTimeOffset(2026, 9, 16, 0, 0, 0, TimeSpan.Zero), new DateTimeOffset(2027, 4, 14, 0, 0, 0, TimeSpan.Zero), CancellationToken.None);

        Assert.Equal(
            [
                new GoogleEvent("swim_20261016T220000Z", "swim", "Swim", "Pool",
                    new DateTimeOffset(2026, 10, 16, 22, 0, 0, TimeSpan.Zero), new DateTimeOffset(2026, 10, 16, 23, 0, 0, TimeSpan.Zero), null, null),
                new GoogleEvent("private", null, "Busy", null,
                    new DateTimeOffset(2026, 10, 17, 9, 0, 0, TimeSpan.Zero), new DateTimeOffset(2026, 10, 17, 10, 0, 0, TimeSpan.Zero), null, null),
                new GoogleEvent("trip", null, "Field trip", null, null, null, new DateOnly(2026, 10, 20), new DateOnly(2026, 10, 21)),
            ],
            events);
        Assert.StartsWith($"{GoogleCalendarApi.CalendarApi}calendars/alex%40group.calendar.google.com/events?", asked[0]);
        Assert.Contains("singleEvents=true", asked[0]);
        Assert.Contains("timeMin=2026-09-16T00%3A00%3A00Z", asked[0]);
    }

    [Fact]
    public async Task A_search_asks_google_for_the_text_soonest_first_with_only_the_bounds_given_and_stops_after_enough_pages()
    {
        var asked = new List<string>();
        var api = ApiOver((request, _) =>
        {
            asked.Add(request.RequestUri!.AbsoluteUri);
            var items = string.Join(",", Enumerable.Range(0, 250).Select(i =>
                $$$"""{"id":"lesson_{{{asked.Count}}}_{{{i}}}","status":"confirmed","summary":"Piano","recurringEventId":"lesson","start":{"date":"2020-01-01"},"end":{"date":"2020-01-02"}}"""));
            return (HttpStatusCode.OK, $$"""{"items":[{{items}}],"nextPageToken":"{{asked.Count + 1}}"}""");
        });

        var (events, truncated) = await api.SearchEventsAsync("access", "alex", "piano & co", null, new DateTimeOffset(2026, 8, 1, 0, 0, 0, TimeSpan.Zero), CancellationToken.None);

        Assert.Equal(GoogleCalendarApi.MaxSearchOccurrences, events.Count);
        Assert.True(truncated);
        Assert.Equal(GoogleCalendarApi.MaxSearchOccurrences / 250, asked.Count);
        Assert.Contains("q=piano%20%26%20co", asked[0]);
        Assert.Contains("orderBy=startTime", asked[0]);
        Assert.Contains("singleEvents=true", asked[0]);
        Assert.Contains("timeMax=2026-08-01T00%3A00%3A00Z", asked[0]);
        Assert.DoesNotContain("timeMin", asked[0]);
    }

    [Fact]
    public async Task Asking_what_changed_reads_every_page_and_returns_the_next_sync_token()
    {
        var asked = new List<string>();
        var api = ApiOver((request, _) =>
        {
            var url = request.RequestUri!.AbsoluteUri;
            asked.Add(url);
            return url.Contains("pageToken=2")
                ? (HttpStatusCode.OK, """{"items":[],"nextSyncToken":"after"}""")
                : (HttpStatusCode.OK, """{"items":[{"id":"swim","status":"cancelled"}],"nextPageToken":"2"}""");
        });

        var changes = await api.ListChangesAsync("access", "alex-cal", "before", CancellationToken.None);

        Assert.Equal(new GoogleChanges(Changed: true, "after"), changes);
        Assert.All(asked, url => Assert.Contains("syncToken=before", url));
    }

    [Fact]
    public async Task No_items_since_the_sync_token_means_nothing_changed()
    {
        var api = ApiOver((_, _) => (HttpStatusCode.OK, """{"items":[],"nextSyncToken":"same"}"""));

        Assert.Equal(new GoogleChanges(Changed: false, "same"), await api.ListChangesAsync("access", "alex-cal", "before", CancellationToken.None));
    }

    [Fact]
    public async Task Google_answering_gone_or_not_found_is_told_apart()
    {
        var expired = ApiOver((_, _) => (HttpStatusCode.Gone, """{"error":{"code":410}}"""));
        var missing = ApiOver((_, _) => (HttpStatusCode.NotFound, """{"error":{"code":404}}"""));

        await Assert.ThrowsAsync<GoogleSyncTokenExpiredException>(() => expired.ListChangesAsync("access", "alex-cal", "old", CancellationToken.None));
        await Assert.ThrowsAsync<GoogleCalendarGoneException>(() => missing.ListChangesAsync("access", "alex-cal", null, CancellationToken.None));
    }

    [Fact]
    public async Task A_change_names_the_version_it_was_made_to_and_clears_the_other_kind_of_time()
    {
        var sent = new List<string>();
        HttpRequestMessage? patch = null;
        var api = ApiOver((request, _) =>
        {
            patch = request;
            return (HttpStatusCode.OK, """{"id":"trip","etag":"\"2\"","status":"confirmed","summary":"Field trip","start":{"date":"2026-10-20"},"end":{"date":"2026-10-22"}}""");
        }, sent);
        var draft = new GoogleEventDraft("Field trip", null, null, null, new DateOnly(2026, 10, 20), new DateOnly(2026, 10, 22), "America/New_York");

        var stored = await api.PatchEventAsync("access", "kid-cal", "trip", "\"1\"", draft, CancellationToken.None);

        Assert.Equal(HttpMethod.Patch, patch!.Method);
        Assert.Equal($"{GoogleCalendarApi.CalendarApi}calendars/kid-cal/events/trip", patch.RequestUri!.AbsoluteUri);
        Assert.Equal("\"1\"", Assert.Single(patch.Headers.GetValues("If-Match")));
        Assert.Contains("\"start\":{\"date\":\"2026-10-20\",\"dateTime\":null,\"timeZone\":null}", Assert.Single(sent));
        Assert.Equal(new GoogleEvent("trip", null, "Field trip", null, null, null, new DateOnly(2026, 10, 20), new DateOnly(2026, 10, 22), "\"2\""), stored);
    }

    [Theory]
    [InlineData(null, "", EventReminders.PhoneSetting)]
    [InlineData(true, "popup:30", EventReminders.PhoneSetting)]
    [InlineData(false, "", EventReminders.None)]
    [InlineData(false, "email:60", EventReminders.None)]
    [InlineData(false, "popup:0", EventReminders.None)]
    [InlineData(false, "email:5,popup:60,popup:15", 15)]
    public void Googles_reminders_become_one_lead(bool? useDefault, string overrides, int remind) =>
        Assert.Equal(remind, EventReminders.FromGoogle(useDefault, overrides.Split(',', StringSplitOptions.RemoveEmptyEntries)
            .Select(o => o.Split(':')).Select(o => ((string?)o[0], int.Parse(o[1])))));

    [Fact]
    public async Task A_reminder_time_is_sent_as_googles_reminders_only_when_given_and_read_back()
    {
        var sent = new List<string>();
        var api = ApiOver((_, _) => (HttpStatusCode.OK, """
            {"id":"game","etag":"\"2\"","status":"confirmed","summary":"Game","start":{"dateTime":"2026-10-20T15:00:00Z"},"end":{"dateTime":"2026-10-20T16:00:00Z"},
             "reminders":{"useDefault":false,"overrides":[{"method":"popup","minutes":60}]}}
            """), sent);
        var draft = new GoogleEventDraft("Game", null, new DateTimeOffset(2026, 10, 20, 15, 0, 0, TimeSpan.Zero), new DateTimeOffset(2026, 10, 20, 16, 0, 0, TimeSpan.Zero),
            null, null, "UTC");

        var stored = await api.PatchEventAsync("access", "kid-cal", "game", null, draft with { Remind = 60 }, CancellationToken.None);
        await api.PatchEventAsync("access", "kid-cal", "game", null, draft with { Remind = EventReminders.None }, CancellationToken.None);
        await api.PatchEventAsync("access", "kid-cal", "game", null, draft with { Remind = EventReminders.PhoneSetting }, CancellationToken.None);
        await api.PatchEventAsync("access", "kid-cal", "game", null, draft, CancellationToken.None);

        Assert.Equal(60, stored.Remind);
        Assert.Contains("\"reminders\":{\"useDefault\":false,\"overrides\":[{\"method\":\"popup\",\"minutes\":60}]}", sent[0]);
        Assert.Contains("\"reminders\":{\"useDefault\":false,\"overrides\":[]}", sent[1]);
        Assert.Contains("\"reminders\":{\"useDefault\":true}", sent[2]);
        Assert.DoesNotContain("reminders", sent[3]);
    }

    [Fact]
    public async Task A_new_series_carries_its_rule_and_a_change_never_does()
    {
        var sent = new List<string>();
        var api = ApiOver((_, _) => (HttpStatusCode.OK,
            """{"id":"yoga","etag":"\"1\"","status":"confirmed","summary":"Yoga","start":{"dateTime":"2026-10-20T22:30:00Z"},"end":{"dateTime":"2026-10-20T23:30:00Z"}}"""), sent);
        var startsAt = new DateTimeOffset(2026, 10, 20, 22, 30, 0, TimeSpan.Zero);
        var draft = new GoogleEventDraft("Yoga", null, startsAt, startsAt.AddHours(1), null, null, "America/New_York", "RRULE:FREQ=WEEKLY");

        await api.InsertEventAsync("access", "cal", draft, CancellationToken.None);
        await api.PatchEventAsync("access", "cal", "yoga", "\"1\"", draft with { Recurrence = null }, CancellationToken.None);

        Assert.Contains("\"recurrence\":[\"RRULE:FREQ=WEEKLY\"]", sent[0]);
        Assert.Contains("\"timeZone\":\"America/New_York\"", sent[0]);
        Assert.DoesNotContain("recurrence", sent[1]);
    }

    [Fact]
    public async Task Notes_and_a_series_rule_are_read_and_notes_are_sent_only_when_set()
    {
        var sent = new List<string>();
        var api = ApiOver((_, _) => (HttpStatusCode.OK,
            """{"id":"yoga","etag":"\"1\"","status":"confirmed","summary":"Yoga","description":"Mat <b>required</b>","recurrence":["EXDATE;TZID=America/New_York:20261027T183000","RRULE:FREQ=WEEKLY;BYDAY=TU"],"start":{"dateTime":"2026-10-20T22:30:00Z"},"end":{"dateTime":"2026-10-20T23:30:00Z"}}"""), sent);
        var startsAt = new DateTimeOffset(2026, 10, 20, 22, 30, 0, TimeSpan.Zero);
        var draft = new GoogleEventDraft("Yoga", null, startsAt, startsAt.AddHours(1), null, null, "America/New_York");

        var master = await api.GetEventAsync("access", "cal", "yoga", CancellationToken.None);
        await api.PatchEventAsync("access", "cal", "yoga", "\"1\"", draft, CancellationToken.None);
        await api.PatchEventAsync("access", "cal", "yoga", "\"1\"", draft with { Description = "" }, CancellationToken.None);

        Assert.Equal(("Mat <b>required</b>", "RRULE:FREQ=WEEKLY;BYDAY=TU"), (master!.Description, master.Recurrence));
        Assert.Equal(2, sent.Count);
        Assert.DoesNotContain("description", sent[0]);
        Assert.Contains("\"description\":\"\"", sent[1]);
    }

    [Fact]
    public async Task The_people_of_an_event_are_a_hidden_tag_read_back_and_sent_only_when_set()
    {
        var (nora, julian) = (Guid.NewGuid(), Guid.NewGuid());
        var sent = new List<string>();
        var api = ApiOver((_, _) => (HttpStatusCode.OK,
            $$$"""{"id":"swim","etag":"\"1\"","status":"confirmed","summary":"Swim","extendedProperties":{"private":{"wheelhouseMembers":"{{{nora}}}, not-an-id,{{{julian}}}"},"shared":{"other":"x"}},"start":{"dateTime":"2026-10-20T22:30:00Z"},"end":{"dateTime":"2026-10-20T23:30:00Z"}}"""), sent);
        var startsAt = new DateTimeOffset(2026, 10, 20, 22, 30, 0, TimeSpan.Zero);
        var draft = new GoogleEventDraft("Swim", null, startsAt, startsAt.AddHours(1), null, null, "America/New_York");

        var swim = await api.GetEventAsync("access", "cal", "swim", CancellationToken.None);
        await api.PatchEventAsync("access", "cal", "swim", "\"1\"", draft, CancellationToken.None);
        await api.PatchEventAsync("access", "cal", "swim", "\"1\"", draft with { MemberIds = [julian] }, CancellationToken.None);
        await api.PatchEventAsync("access", "cal", "swim", "\"1\"", draft with { MemberIds = [] }, CancellationToken.None);

        Assert.Equal([nora, julian], swim!.MemberIds!);
        Assert.Equal(3, sent.Count);
        Assert.DoesNotContain("extendedProperties", sent[0]);
        Assert.Contains($"\"extendedProperties\":{{\"private\":{{\"wheelhouseMembers\":\"{julian}\"}}}}", sent[1]);
        Assert.Contains("\"wheelhouseMembers\":\"\"", sent[2]);
    }

    [Fact]
    public async Task Privacy_is_read_from_the_visibility_and_sent_only_when_set()
    {
        var sent = new List<string>();
        var api = ApiOver((_, _) => (HttpStatusCode.OK,
            """{"id":"therapy","etag":"\"1\"","status":"confirmed","summary":"Therapy","visibility":"confidential","start":{"dateTime":"2026-10-20T22:30:00Z"},"end":{"dateTime":"2026-10-20T23:30:00Z"}}"""), sent);
        var startsAt = new DateTimeOffset(2026, 10, 20, 22, 30, 0, TimeSpan.Zero);
        var draft = new GoogleEventDraft("Therapy", null, startsAt, startsAt.AddHours(1), null, null, "America/New_York");

        var therapy = await api.GetEventAsync("access", "cal", "therapy", CancellationToken.None);
        await api.PatchEventAsync("access", "cal", "therapy", "\"1\"", draft, CancellationToken.None);
        await api.PatchEventAsync("access", "cal", "therapy", "\"1\"", draft with { Private = true }, CancellationToken.None);
        await api.PatchEventAsync("access", "cal", "therapy", "\"1\"", draft with { Private = false }, CancellationToken.None);

        Assert.True(therapy!.Private);
        Assert.DoesNotContain("visibility", sent[0]);
        Assert.Contains("\"visibility\":\"private\"", sent[1]);
        Assert.Contains("\"visibility\":\"default\"", sent[2]);
    }

    [Fact]
    public async Task A_countdown_is_a_hidden_tag_kept_beside_the_people_and_sent_only_when_set()
    {
        var sent = new List<string>();
        var api = ApiOver((_, _) => (HttpStatusCode.OK,
            """{"id":"trip","etag":"\"1\"","status":"confirmed","summary":"Trip","extendedProperties":{"private":{"wheelhouseCountdown":"1"}},"start":{"date":"2026-11-14"},"end":{"date":"2026-11-16"}}"""), sent);
        var draft = new GoogleEventDraft("Trip", null, null, null, new DateOnly(2026, 11, 14), new DateOnly(2026, 11, 16), "America/New_York");
        var member = Guid.NewGuid();

        var trip = await api.GetEventAsync("access", "cal", "trip", CancellationToken.None);
        await api.PatchEventAsync("access", "cal", "trip", "\"1\"", draft, CancellationToken.None);
        await api.PatchEventAsync("access", "cal", "trip", "\"1\"", draft with { Countdown = false, MemberIds = [member] }, CancellationToken.None);

        Assert.True(trip!.Countdown);
        Assert.DoesNotContain("extendedProperties", sent[0]);
        Assert.Contains($"\"private\":{{\"wheelhouseMembers\":\"{member}\",\"wheelhouseCountdown\":\"\"}}", sent[1]);
    }

    [Fact]
    public async Task Google_refusing_a_stale_change_or_missing_the_event_is_told_apart()
    {
        var draft = new GoogleEventDraft("Swim", null, DateTimeOffset.UnixEpoch, DateTimeOffset.UnixEpoch.AddHours(1), null, null, "UTC");
        var stale = ApiOver((_, _) => (HttpStatusCode.PreconditionFailed, """{"error":{"code":412}}"""));
        var deleted = ApiOver((_, _) => (HttpStatusCode.Gone, """{"error":{"code":410}}"""));

        await Assert.ThrowsAsync<GoogleEventChangedException>(() => stale.PatchEventAsync("access", "cal", "swim", "\"1\"", draft, CancellationToken.None));
        await Assert.ThrowsAsync<GoogleEventGoneException>(() => deleted.PatchEventAsync("access", "cal", "swim", "\"1\"", draft, CancellationToken.None));
        Assert.Null(await deleted.GetEventAsync("access", "cal", "swim", CancellationToken.None));
        // Deleting what is already gone counts as done.
        await deleted.DeleteEventAsync("access", "cal", "swim", "\"1\"", CancellationToken.None);
    }

    [Fact]
    public async Task Retrying_an_insert_uses_its_stable_id_and_reads_an_already_stored_event()
    {
        var sent = new List<string>();
        var methods = new List<HttpMethod>();
        var id = EventIdentity.ForCreation(Guid.NewGuid(), Guid.NewGuid());
        var api = ApiOver((request, _) =>
        {
            methods.Add(request.Method);
            return request.Method == HttpMethod.Post
                ? (HttpStatusCode.Conflict, "{}")
                : (HttpStatusCode.OK, "{\"id\":\"" + id + "\",\"status\":\"confirmed\",\"summary\":\"Already saved\",\"start\":{\"date\":\"2026-10-20\"},\"end\":{\"date\":\"2026-10-21\"}}");
        }, sent);
        var draft = new GoogleEventDraft("New", null, null, null, new DateOnly(2026, 10, 20), new DateOnly(2026, 10, 21), "UTC", Id: id);
        var stored = await api.InsertEventAsync("access", "cal", draft, CancellationToken.None);
        Assert.Equal(id, stored.Id);
        Assert.Equal("Already saved", stored.Title);
        Assert.Equal(new[] { HttpMethod.Post, HttpMethod.Get }, methods);
        Assert.Contains("\"id\":\"" + id + "\"", Assert.Single(sent));
    }

    private sealed class StandIn(Func<HttpRequestMessage, string, (HttpStatusCode, string)> google, List<string> sent) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(cancellationToken);
            if (body.Length > 0)
            {
                sent.Add(body);
            }

            var (status, json) = google(request, body);
            return new HttpResponseMessage(status) { Content = new StringContent(json, Encoding.UTF8, "application/json") };
        }
    }
}
