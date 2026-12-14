using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Wheelhouse.Api.Calendar;
using Wheelhouse.Api.Devices;
using Wheelhouse.Api.Families;
using Wheelhouse.Api.Instance;
using Wheelhouse.Api.Sessions;
using Wheelhouse.Api.Travel;

namespace Wheelhouse.Api.Tests;

/// <summary>
/// When to leave for an event. The demo works drives out from each place's name and never calls
/// Google; a family instance asks Google's routes, which these tests answer with a fake.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class TravelTests(ApiFactory factory)
{

    private static async Task<EventResponse> AddAsync(HttpClient parent, string title, string? place, bool isPrivate = false, int daysAhead = 1)
    {
        var day = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(daysAhead);
        var calendars = (await parent.GetFromJsonAsync<CalendarResponse>($"/api/calendar?from={day:yyyy-MM-dd}&to={day.AddDays(1):yyyy-MM-dd}", ApiFactory.Json))!.Calendars;
        var request = new EventRequest(calendars.First(c => c.CanWrite).Id, title, place, false, day, new TimeOnly(15, 0), day, new TimeOnly(16, 0),
            Private: isPrivate ? true : null);
        var response = await parent.PostAsJsonAsync("/api/calendar/events", request, ApiFactory.Json);
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<EventResponse>(ApiFactory.Json))!;
    }

    [Fact]
    public async Task The_demo_says_when_to_leave_from_a_steady_made_up_drive()
    {
        using var parent = await factory.DemoVisitorAsync();
        var practice = await AddAsync(parent, "Soccer practice", "Memorial Park Field 2");

        var travel = await parent.GetFromJsonAsync<TravelResponse>($"/api/travel/{practice.Id}", ApiFactory.Json);
        Assert.True((await parent.GetFromJsonAsync<SessionResponse>("/api/session", ApiFactory.Json))!.Travel);

        var minutes = (int)TravelTimes.DemoDrive("Memorial Park Field 2")!.Value.TotalMinutes;
        Assert.Equal(minutes, travel!.Minutes);
        Assert.InRange(minutes, 8, 35);
        var latest = practice.StartsAt!.Value.AddMinutes(-minutes);
        Assert.True(travel.LeaveBy <= latest && travel.LeaveBy > latest.AddMinutes(-5), "Leave by is rounded down to five minutes.");
        Assert.Equal(0, travel.LeaveBy.Minute % 5);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("Home")]
    [InlineData("Home office / Meet")]
    public async Task An_event_with_no_place_to_drive_to_has_nothing_to_say(string? place)
    {
        using var parent = await factory.DemoVisitorAsync();
        var homework = await AddAsync(parent, "Homework", place);

        var response = await parent.GetAsync($"/api/travel/{homework.Id}");

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
    }

    [Fact]
    public async Task An_event_more_than_a_week_away_has_nothing_to_say_yet()
    {
        using var parent = await factory.DemoVisitorAsync();
        var later = await AddAsync(parent, "Orchard trip", "Hillside Orchard", daysAhead: 10);

        Assert.Equal(HttpStatusCode.NoContent, (await parent.GetAsync($"/api/travel/{later.Id}")).StatusCode);
    }

    [Fact]
    public async Task Another_familys_event_is_not_found()
    {
        using var parent = await factory.DemoVisitorAsync();
        using var stranger = await factory.DemoVisitorAsync();
        var practice = await AddAsync(parent, "Soccer practice", "Memorial Park Field 2");

        Assert.Equal(HttpStatusCode.NotFound, (await stranger.GetAsync($"/api/travel/{practice.Id}")).StatusCode);
    }

    [Fact]
    public async Task A_display_learns_nothing_about_a_private_events_place()
    {
        using var parent = await factory.DemoVisitorAsync();
        var therapy = await AddAsync(parent, "Therapy", "Dr. Reyes, 12 Main St", isPrivate: true);
        var display = factory.Demo.CreateClient();
        var pairing = (await (await display.PostAsync("/api/pairing", content: null)).Content.ReadFromJsonAsync<PairingResponse>(ApiFactory.Json))!;
        (await parent.PostAsJsonAsync("/api/devices", new PairDisplayRequest(pairing.Code, "Kitchen"), ApiFactory.Json)).EnsureSuccessStatusCode();
        (await display.PostAsync($"/api/pairing/{pairing.Id}/finish", content: null)).EnsureSuccessStatusCode();

        Assert.Equal(HttpStatusCode.OK, (await parent.GetAsync($"/api/travel/{therapy.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await display.GetAsync($"/api/travel/{therapy.Id}")).StatusCode);
    }

    [Fact]
    public async Task A_family_instance_answers_not_found_while_travel_times_are_off()
    {
        await using var instance = factory.NewFamilyInstance("travel-off@example.com");
        using var parent = await ApiFactory.ParentAsync(instance,
            new Wheelhouse.Api.Auth.GoogleIdentity("travel-off", "travel-off@example.com", true, "Alex", "Alex Rivera"));

        Assert.Equal(HttpStatusCode.NotFound, (await parent.GetAsync($"/api/travel/{Guid.NewGuid()}")).StatusCode);
        // The session says so, so a screen never asks, and never takes a gone event's 404 for "off".
        Assert.False((await parent.GetFromJsonAsync<SessionResponse>("/api/session", ApiFactory.Json))!.Travel);
    }

    [Fact]
    public async Task A_family_instance_asks_google_as_the_vm_and_shares_the_answer_for_half_an_hour()
    {
        var google = new FakeGoogle("""{ "routes": [ { "duration": "1450s" } ] }""");
        var (travel, clock) = FamilyTravel(google);
        var occurrence = Occurrence(clock.GetUtcNow().AddHours(5), " Memorial Park Field 2 ");

        var first = await travel.GetAsync(Maplewood, occurrence, CancellationToken.None);
        var again = await travel.GetAsync(Maplewood, occurrence, CancellationToken.None);

        // 1,450 seconds is 25 minutes after rounding up, and Leave by is rounded down to five.
        Assert.Equal(25, first!.Minutes);
        Assert.Equal(occurrence.StartsAt!.Value.AddMinutes(-25).Minute / 5 * 5, first.LeaveBy.Minute);
        Assert.Equal(first, again);
        var route = Assert.Single(google.Routes);
        Assert.Equal("Bearer vm-token", route.Authorization);
        Assert.Equal("wheelhouse-vm", route.Project);
        Assert.Equal("routes.duration", route.FieldMask);
        using var body = JsonDocument.Parse(route.Body);
        // From the family's place to two decimals, never more precise than the weather's.
        Assert.Equal(40.73, body.RootElement.GetProperty("origin").GetProperty("location").GetProperty("latLng").GetProperty("latitude").GetDouble());
        Assert.Equal("Memorial Park Field 2", body.RootElement.GetProperty("destination").GetProperty("address").GetString());
        Assert.Equal("TRAFFIC_AWARE", body.RootElement.GetProperty("routingPreference").GetString());
        // The token is read once and kept until it runs out.
        Assert.Equal(1, google.TokenReads);
    }

    [Fact]
    public async Task No_route_is_nothing_to_say_and_a_failure_is_remembered_for_a_while()
    {
        var empty = new FakeGoogle("{}");
        var (travel, clock) = FamilyTravel(empty);
        Assert.Null(await travel.GetAsync(Maplewood, Occurrence(clock.GetUtcNow().AddHours(5), "Nowhere"), CancellationToken.None));

        var down = new FakeGoogle("", HttpStatusCode.InternalServerError);
        (travel, clock) = FamilyTravel(down);
        var occurrence = Occurrence(clock.GetUtcNow().AddHours(5), "Parkside Dental");
        await Assert.ThrowsAsync<HttpRequestException>(() => travel.GetAsync(Maplewood, occurrence, CancellationToken.None));
        await Assert.ThrowsAsync<TravelTimes.UnavailableException>(() => travel.GetAsync(Maplewood, occurrence, CancellationToken.None));
        Assert.Single(down.Routes);
    }

    [Theory]
    [InlineData(HttpStatusCode.BadRequest)]
    [InlineData(HttpStatusCode.NotFound)]
    public async Task A_place_google_will_not_route_to_is_no_route_and_holds_up_no_other_event(HttpStatusCode refusal)
    {
        var google = new FakeGoogle("""{ "routes": [ { "duration": "1450s" } ] }""", refusals: ["Grandma's"]) { RefusalStatus = refusal };
        var (travel, clock) = FamilyTravel(google);
        var grandmas = Occurrence(clock.GetUtcNow().AddHours(5), "Grandma's");

        Assert.Null(await travel.GetAsync(Maplewood, grandmas, CancellationToken.None));
        // Kept like any answer, so asking again spends no other route.
        Assert.Null(await travel.GetAsync(Maplewood, grandmas, CancellationToken.None));
        Assert.Equal(25, (await travel.GetAsync(Maplewood, Occurrence(clock.GetUtcNow().AddHours(5), "Parkside Dental"), CancellationToken.None))!.Minutes);
        Assert.Equal(2, google.Routes.Count);
    }

    [Theory]
    [InlineData("Home")]
    [InlineData("home office")]
    [InlineData("https://zoom.us/j/123456789")]
    [InlineData("Zoom")]
    [InlineData("Google Meet")]
    [InlineData("meet.google.com/abc-defg-hij")]
    [InlineData("Microsoft Teams Meeting")]
    [InlineData("www.example.com/webinar")]
    [InlineData("Online")]
    public async Task A_family_instance_never_spends_a_route_on_home_or_an_online_meeting(string place)
    {
        var google = new FakeGoogle("""{ "routes": [ { "duration": "1450s" } ] }""");
        var (travel, clock) = FamilyTravel(google);

        Assert.Null(await travel.GetAsync(Maplewood, Occurrence(clock.GetUtcNow().AddHours(5), place), CancellationToken.None));
        Assert.Empty(google.Routes);
    }

    [Theory]
    [InlineData("Memorial Park Field 2", true)]
    [InlineData("Homestead Farm", true)]
    [InlineData("Home Depot, 123 Main St", true)]
    [InlineData("Home Park Stadium", true)]
    [InlineData("At home", false)]
    [InlineData("Home (garage)", false)]
    [InlineData("Riverside Rec Center, Teams Room", true)]
    [InlineData("Home", false)]
    [InlineData("Home office / Meet", false)]
    [InlineData("Webex", false)]
    [InlineData("Virtual", false)]
    [InlineData("  ", false)]
    [InlineData(null, false)]
    public void Somewhere_to_go_is_a_place_not_home_a_link_or_a_meeting(string? place, bool expected) =>
        Assert.Equal(expected, TravelPlaces.IsSomewhereToGo(place));

    private static readonly Family Maplewood = new() { Name = "Test", TimeZone = "America/New_York", Latitude = 40.7312, Longitude = -74.2733 };

    private static EventInstance Occurrence(DateTimeOffset start, string place) => new()
    {
        Id = Guid.NewGuid(),
        GoogleEventId = "e1",
        Title = "Soccer practice",
        Location = place,
        StartsAt = start,
        EndsAt = start.AddHours(1),
    };

    private static (TravelTimes Travel, FixedTime Clock) FamilyTravel(FakeGoogle google)
    {
        var clock = new FixedTime(new DateTimeOffset(2026, 10, 12, 14, 0, 0, TimeSpan.Zero));
        var services = new ServiceCollection()
            .AddSingleton<TimeProvider>(clock)
            .AddSingleton<RoutesCredentials>()
            .AddLogging();
        services.AddHttpClient<GoogleRoutes>().ConfigurePrimaryHttpMessageHandler(() => google);
        var provider = services.BuildServiceProvider();
        var travel = new TravelTimes(
            new FixedOptions<TravelOptions>(new TravelOptions { Enabled = true }),
            Options.Create(new InstanceOptions { Mode = InstanceMode.Family }),
            provider,
            new MemoryCache(new MemoryCacheOptions()),
            clock);
        return (travel, clock);
    }

    private sealed class FixedTime(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    private sealed class FixedOptions<T>(T value) : IOptionsMonitor<T>
    {
        public T CurrentValue => value;

        public T Get(string? name) => value;

        public IDisposable? OnChange(Action<T, string?> listener) => null;
    }

    private sealed record RouteRequest(string? Authorization, string? Project, string? FieldMask, string Body);

    /// <summary>The VM's metadata server and Google's routes, answering <paramref name="routes"/> for each route.</summary>
    private sealed class FakeGoogle(string routes, HttpStatusCode status = HttpStatusCode.OK, string[]? refusals = null) : HttpMessageHandler
    {
        /// <summary>What Google answers for a destination in <c>refusals</c>.</summary>
        public HttpStatusCode RefusalStatus { get; init; } = HttpStatusCode.BadRequest;

        public List<RouteRequest> Routes { get; } = [];

        public int TokenReads { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var url = request.RequestUri!.ToString();
            if (url.StartsWith("http://169.254.169.254/", StringComparison.Ordinal))
            {
                Assert.Equal("Google", request.Headers.GetValues("Metadata-Flavor").Single());
                if (url.EndsWith("/token", StringComparison.Ordinal))
                {
                    TokenReads++;
                    return Json("""{ "access_token": "vm-token", "expires_in": 3599, "token_type": "Bearer" }""");
                }

                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("wheelhouse-vm\n") };
            }

            Assert.Equal(GoogleRoutes.ComputeRoutes, url);
            Routes.Add(new RouteRequest(
                request.Headers.Authorization?.ToString(),
                request.Headers.GetValues("X-Goog-User-Project").Single(),
                request.Headers.GetValues("X-Goog-FieldMask").Single(),
                await request.Content!.ReadAsStringAsync(cancellationToken)));
            var destination = JsonDocument.Parse(Routes[^1].Body).RootElement.GetProperty("destination").GetProperty("address").GetString();
            return refusals?.Contains(destination) == true
                ? Json("""{ "error": { "code": 400, "status": "INVALID_ARGUMENT" } }""", RefusalStatus)
                : Json(routes, status);
        }

        private static HttpResponseMessage Json(string body, HttpStatusCode status = HttpStatusCode.OK) =>
            new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
    }
}
