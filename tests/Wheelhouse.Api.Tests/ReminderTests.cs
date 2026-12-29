using System.Buffers.Binary;
using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Wheelhouse.Api.Auth;
using Wheelhouse.Api.Calendar;
using Wheelhouse.Api.Data;
using Wheelhouse.Api.Families;
using Wheelhouse.Api.Reminders;
using Wheelhouse.Api.Weather;

namespace Wheelhouse.Api.Tests;

[Collection(ApiCollection.Name)]
public sealed class ReminderTests(ApiFactory factory)
{
    [Fact]
    public async Task A_browser_is_reminded_once_before_an_event_with_a_message_only_it_can_read()
    {
        var push = new FakePushService();
        await using var host = HostWith(push);
        using var visitor = await VisitorAsync(host);
        var browser = new FakeBrowser();
        var family = await FamilyOf(visitor);
        var clara = family.Members.Single(m => m.DisplayName == "Clara").Id;

        (await visitor.PutAsJsonAsync("/api/reminders", browser.Subscribe(15, [clara]), ApiFactory.Json)).EnsureSuccessStatusCode();
        var startsAt = await AddEventAsync(family.Id, "Clara", "Reminder dentist", TimeSpan.FromMinutes(10), location: "Zoom");
        await AddEventAsync(family.Id, "Clara", "Reminder later", TimeSpan.FromMinutes(40));

        await SendDueAsync(host);
        await SendDueAsync(host);

        var request = Assert.Single(push.To(browser));
        var message = browser.Read(request.Body);
        Assert.Equal("Reminder dentist", message.GetProperty("title").GetString());
        var zone = TimeZoneInfo.FindSystemTimeZoneById(family.TimeZone);
        Assert.Equal($"In 10 min · {ReminderSender.ClockText(TimeZoneInfo.ConvertTime(startsAt, zone))} · Zoom", message.GetProperty("body").GetString());
        Assert.StartsWith("/?day=", message.GetProperty("url").GetString());
        Assert.Equal("aes128gcm", request.ContentEncoding);
        Assert.Equal("1800", request.Ttl);

        // Signed with the key the browser subscribed with, for the push service's origin.
        var key = (await visitor.GetFromJsonAsync<PushKeyResponse>("/api/reminders/key", ApiFactory.Json))!.PublicKey;
        Assert.Equal(key, request.VapidKey);
        var claims = VerifiedClaims(request.VapidToken, key);
        Assert.Equal("https://fcm.googleapis.com", claims.GetProperty("aud").GetString());
    }

    [Fact]
    public async Task Only_the_chosen_peoples_events_and_the_whole_familys_are_reminded()
    {
        var push = new FakePushService();
        await using var host = HostWith(push);
        using var visitor = await VisitorAsync(host);
        var browser = new FakeBrowser();
        var family = await FamilyOf(visitor);
        var clara = family.Members.Single(m => m.DisplayName == "Clara").Id;

        (await visitor.PutAsJsonAsync("/api/reminders", browser.Subscribe(30, [clara]), ApiFactory.Json)).EnsureSuccessStatusCode();
        await AddEventAsync(family.Id, "Clara", "Reminder Clara's", TimeSpan.FromMinutes(20));
        await AddEventAsync(family.Id, "Julian", "Reminder Julian's", TimeSpan.FromMinutes(20));
        await AddEventAsync(family.Id, "Julian", "Reminder Julian's with Clara", TimeSpan.FromMinutes(20), memberIds: [clara]);
        await AddEventAsync(family.Id, "Marlowe Household", "Reminder everyone's", TimeSpan.FromMinutes(20));

        await SendDueAsync(host);

        var titles = push.To(browser).Select(r => browser.Read(r.Body).GetProperty("title").GetString()).Where(t => t!.StartsWith("Reminder"));
        Assert.Equal(["Reminder Clara's", "Reminder everyone's", "Reminder Julian's with Clara"], titles.Order(StringComparer.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task An_event_moved_to_another_time_is_reminded_again_and_a_longer_lead_reaches_further()
    {
        var push = new FakePushService();
        await using var host = HostWith(push);
        using var visitor = await VisitorAsync(host);
        var browser = new FakeBrowser();
        var family = await FamilyOf(visitor);

        (await visitor.PutAsJsonAsync("/api/reminders", browser.Subscribe(10, []), ApiFactory.Json)).EnsureSuccessStatusCode();
        await AddEventAsync(family.Id, "Marlowe Household", "Reminder moved", TimeSpan.FromMinutes(5));
        await AddEventAsync(family.Id, "Marlowe Household", "Reminder far", TimeSpan.FromMinutes(50));
        await SendDueAsync(host);

        await using (var db = factory.DbContextFor(family.Id))
        {
            var moved = await db.EventInstances.SingleAsync(e => e.Title == "Reminder moved");
            moved.StartsAt = moved.StartsAt!.Value.AddMinutes(2);
            moved.EndsAt = moved.EndsAt!.Value.AddMinutes(2);
            await db.SaveChangesAsync();
        }

        (await visitor.PutAsJsonAsync("/api/reminders", browser.Subscribe(60, []), ApiFactory.Json)).EnsureSuccessStatusCode();
        await SendDueAsync(host);

        var titles = push.To(browser).Select(r => browser.Read(r.Body).GetProperty("title").GetString()).Where(t => t!.StartsWith("Reminder"));
        Assert.Equal(2, titles.Count(t => t == "Reminder moved"));
        Assert.Equal(1, titles.Count(t => t == "Reminder far"));
    }

    [Fact]
    public async Task An_events_own_reminder_time_wins_over_the_phones_and_can_turn_its_reminder_off()
    {
        var push = new FakePushService();
        await using var host = HostWith(push);
        using var visitor = await VisitorAsync(host);
        var browser = new FakeBrowser();
        var family = await FamilyOf(visitor);

        (await visitor.PutAsJsonAsync("/api/reminders", browser.Subscribe(10, []), ApiFactory.Json)).EnsureSuccessStatusCode();
        await AddEventAsync(family.Id, "Marlowe Household", "Reminder plain", TimeSpan.FromMinutes(5));
        await AddEventAsync(family.Id, "Marlowe Household", "Reminder an hour early", TimeSpan.FromMinutes(50), remind: 60);
        await AddEventAsync(family.Id, "Marlowe Household", "Reminder a day early", TimeSpan.FromHours(24) - TimeSpan.FromSeconds(15), remind: 1440);
        await AddEventAsync(family.Id, "Marlowe Household", "Reminder late", TimeSpan.FromMinutes(8), remind: 5);
        await AddEventAsync(family.Id, "Marlowe Household", "Reminder never", TimeSpan.FromMinutes(5), remind: EventReminders.None);

        await SendDueAsync(host);

        var sent = push.To(browser).Select(r => browser.Read(r.Body)).Where(m => m.GetProperty("title").GetString()!.StartsWith("Reminder"))
            .ToDictionary(m => m.GetProperty("title").GetString()!, m => m.GetProperty("body").GetString()!);
        Assert.Equal(["Reminder a day early", "Reminder an hour early", "Reminder plain"], sent.Keys.Order(StringComparer.Ordinal));
        Assert.StartsWith("In 1 day · ", sent["Reminder a day early"]);
        Assert.StartsWith("In 50 min · ", sent["Reminder an hour early"]);
    }

    [Fact]
    public async Task An_event_with_a_place_is_reminded_in_time_to_leave_and_says_when()
    {
        var push = new FakePushService();
        await using var host = HostWith(push);
        using var visitor = await VisitorAsync(host);
        var browser = new FakeBrowser();
        var family = await FamilyOf(visitor);
        var zone = TimeZoneInfo.FindSystemTimeZoneById(family.TimeZone);
        var drive = (int)Travel.TravelTimes.DemoDrive("Riverside Pool")!.Value.TotalMinutes;

        (await visitor.PutAsJsonAsync("/api/reminders", browser.Subscribe(5, []), ApiFactory.Json)).EnsureSuccessStatusCode();
        // Due: it is nearly time to leave, though the phone's five minutes are far off.
        var swim = await AddEventAsync(family.Id, "Marlowe Household", "Reminder swim", TimeSpan.FromMinutes(drive + 4), location: "Riverside Pool");
        // Not yet: there is still time before leaving.
        await AddEventAsync(family.Id, "Marlowe Household", "Reminder later swim", TimeSpan.FromMinutes(drive + 30), location: "Riverside Pool");
        // Home is no drive, so only the phone's own lead counts.
        await AddEventAsync(family.Id, "Marlowe Household", "Reminder at home", TimeSpan.FromMinutes(drive + 4), location: "Home");
        // Its reminders are off, place or not.
        await AddEventAsync(family.Id, "Marlowe Household", "Reminder never", TimeSpan.FromMinutes(drive + 4), location: "Riverside Pool", remind: EventReminders.None);

        await SendDueAsync(host);
        await SendDueAsync(host);

        var message = browser.Read(Assert.Single(push.To(browser)).Body);
        Assert.Equal("Reminder swim", message.GetProperty("title").GetString());
        var leave = swim.AddMinutes(-drive);
        leave = new DateTimeOffset(leave.UtcTicks - leave.UtcTicks % TimeSpan.FromMinutes(5).Ticks, TimeSpan.Zero);
        var expected = leave <= DateTimeOffset.UtcNow ? "Leave now" : $"Leave by {ReminderSender.ClockText(TimeZoneInfo.ConvertTime(leave, zone))}";
        Assert.Equal($"{expected} · {drive} min drive · {ReminderSender.ClockText(TimeZoneInfo.ConvertTime(swim, zone))} · Riverside Pool",
            message.GetProperty("body").GetString());
    }

    [Fact]
    public void The_longest_drive_is_asked_about_before_its_warning_is_due()
    {
        // Leaving is rounded down by up to five minutes, and the warning comes before that.
        Assert.True(ReminderSender.LeaveLooksAhead >= Travel.TravelTimes.LongestDrive + ReminderSender.LeaveWarning + TimeSpan.FromMinutes(5));
    }

    [Fact]
    public void A_reminder_for_a_drive_says_when_to_leave_or_to_leave_now()
    {
        var now = new DateTimeOffset(2026, 11, 4, 20, 0, 0, TimeSpan.Zero);
        var zone = TimeZoneInfo.FindSystemTimeZoneById("America/New_York");
        var id = Guid.NewGuid();

        var ahead = ReminderSender.Message(id, "Swim", " Riverside Pool ", now.AddMinutes(40), now, zone, new Travel.TravelResponse(25, now.AddMinutes(15)));
        var late = ReminderSender.Message(id, "Swim", "Riverside Pool", now.AddMinutes(20), now, zone, new Travel.TravelResponse(25, now.AddMinutes(-5)));

        Assert.Equal("Leave by 3:15 pm · 25 min drive · 3:40 pm · Riverside Pool", ahead.Body);
        Assert.Equal("Leave now · 25 min drive · 3:20 pm · Riverside Pool", late.Body);
    }

    [Fact]
    public async Task A_browser_its_push_service_no_longer_has_is_forgotten()
    {
        var push = new FakePushService { Answer = HttpStatusCode.Gone };
        await using var host = HostWith(push);
        using var visitor = await VisitorAsync(host);
        var browser = new FakeBrowser();

        (await visitor.PutAsJsonAsync("/api/reminders", browser.Subscribe(15, []), ApiFactory.Json)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.OK, (await visitor.PostAsJsonAsync("/api/reminders/current", new ReminderEndpointRequest(browser.Endpoint), ApiFactory.Json)).StatusCode);

        Assert.Equal(HttpStatusCode.NotFound, (await visitor.PostAsJsonAsync("/api/reminders/test", new ReminderEndpointRequest(browser.Endpoint), ApiFactory.Json)).StatusCode);
        Assert.Single(push.To(browser));
        Assert.Equal(HttpStatusCode.NotFound, (await visitor.PostAsJsonAsync("/api/reminders/current", new ReminderEndpointRequest(browser.Endpoint), ApiFactory.Json)).StatusCode);
    }

    [Theory]
    [InlineData(HttpStatusCode.ServiceUnavailable)]
    [InlineData(HttpStatusCode.TooManyRequests)]
    public async Task A_reminder_its_push_service_fails_to_take_is_sent_again_after_a_wait(HttpStatusCode failure)
    {
        var push = new FakePushService { Answer = failure };
        var clock = new ManualTime();
        await using var host = HostWith(push, clock);
        using var visitor = await VisitorAsync(host);
        var browser = new FakeBrowser();
        var family = await FamilyOf(visitor);
        (await visitor.PutAsJsonAsync("/api/reminders", browser.Subscribe(15, []), ApiFactory.Json)).EnsureSuccessStatusCode();
        await AddEventAsync(family.Id, "Marlowe Household", "Reminder dentist", TimeSpan.FromMinutes(10));
        await AddEventAsync(family.Id, "Marlowe Household", "Reminder swim", TimeSpan.FromMinutes(11));

        // The first failure ends the pass for this phone, and the next pass is inside its wait.
        await SendDueAsync(host);
        await SendDueAsync(host);
        Assert.Single(push.To(browser));

        push.Answer = HttpStatusCode.Created;
        clock.Advance(TimeSpan.FromMinutes(1));
        await SendDueAsync(host);
        await SendDueAsync(host);

        var sent = push.To(browser).Skip(1).Select(r => browser.Read(r.Body)).ToList();
        Assert.Equal(["Reminder dentist", "Reminder swim"], sent.Select(m => m.GetProperty("title").GetString()).Order());
        // Written again for the time it goes out, not the time it first failed.
        Assert.StartsWith("In 9 min · ", sent.Single(m => m.GetProperty("title").GetString() == "Reminder dentist").GetProperty("body").GetString());
    }

    [Fact]
    public void Each_failure_in_a_row_waits_longer_and_an_old_outage_is_forgotten()
    {
        var clock = new ManualTime();
        var retries = new PushRetries(clock);
        var phone = Guid.NewGuid();
        void FailsAndWaits(TimeSpan wait)
        {
            retries.Failed(phone);
            clock.Advance(wait - TimeSpan.FromSeconds(5));
            Assert.True(retries.IsWaiting(phone));
            clock.Advance(TimeSpan.FromSeconds(5));
            Assert.False(retries.IsWaiting(phone));
        }

        foreach (var seconds in (int[])[30, 60, 120, 240, 300, 300])
        {
            FailsAndWaits(TimeSpan.FromSeconds(seconds));
        }

        clock.Advance(TimeSpan.FromHours(1));
        FailsAndWaits(PushRetries.First);
    }

    [Fact]
    public async Task A_reminder_its_push_service_refuses_is_not_sent_again()
    {
        var push = new FakePushService { Answer = HttpStatusCode.BadRequest };
        var clock = new ManualTime();
        await using var host = HostWith(push, clock);
        using var visitor = await VisitorAsync(host);
        var browser = new FakeBrowser();
        (await visitor.PutAsJsonAsync("/api/reminders", browser.Subscribe(15, []), ApiFactory.Json)).EnsureSuccessStatusCode();
        await AddEventAsync((await FamilyOf(visitor)).Id, "Marlowe Household", "Reminder dentist", TimeSpan.FromMinutes(10));

        await SendDueAsync(host);
        clock.Advance(TimeSpan.FromMinutes(5));
        await SendDueAsync(host);

        Assert.Single(push.To(browser));
    }

    [Fact]
    public async Task A_reminder_cut_off_by_a_restart_goes_out_at_the_next_pass()
    {
        using var stopping = new CancellationTokenSource();
        var push = new FakePushService { Arriving = stopping.Cancel };
        await using var host = HostWith(push);
        using var visitor = await VisitorAsync(host);
        var browser = new FakeBrowser();
        (await visitor.PutAsJsonAsync("/api/reminders", browser.Subscribe(15, []), ApiFactory.Json)).EnsureSuccessStatusCode();
        await AddEventAsync((await FamilyOf(visitor)).Id, "Marlowe Household", "Reminder dentist", TimeSpan.FromMinutes(10));

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => SendDueAsync(host, stopping.Token));
        push.Arriving = null;
        await SendDueAsync(host);

        Assert.Equal(2, push.To(browser).Count());
    }

    [Fact]
    public async Task A_morning_brief_its_push_service_fails_to_take_is_sent_again()
    {
        var push = new FakePushService { Answer = HttpStatusCode.ServiceUnavailable };
        var clock = new ManualTime();
        await using var host = HostWith(push, clock);
        using var visitor = await VisitorAsync(host);
        var browser = new FakeBrowser();
        var family = await FamilyOf(visitor);
        (await visitor.PutAsJsonAsync("/api/reminders", browser.Subscribe(15, []) with { BriefMinutes = 420 }, ApiFactory.Json)).EnsureSuccessStatusCode();
        var zone = TimeZoneInfo.FindSystemTimeZoneById(family.TimeZone);
        if (TimeZoneInfo.ConvertTime(clock.GetUtcNow(), zone) is { Hour: 23, Minute: >= 55 })
        {
            // The retry must fall on the same day.
            clock.Advance(TimeSpan.FromMinutes(-10));
        }

        var minutes = (int)TimeZoneInfo.ConvertTime(clock.GetUtcNow(), zone).TimeOfDay.TotalMinutes;
        await using (var db = factory.DbContextFor(family.Id))
        {
            await db.ReminderSubscriptions.ExecuteUpdateAsync(set => set.SetProperty(s => s.BriefMinutes, minutes));
        }

        await SendDueAsync(host);
        push.Answer = HttpStatusCode.Created;
        clock.Advance(TimeSpan.FromMinutes(1));
        await SendDueAsync(host);
        await SendDueAsync(host);

        Assert.Equal(["brief", "brief"], push.To(browser).Select(r => browser.Read(r.Body).GetProperty("tag").GetString()));
    }

    [Fact]
    public async Task A_test_reminder_goes_out_on_request_and_turning_reminders_off_forgets_the_browser()
    {
        var push = new FakePushService();
        await using var host = HostWith(push);
        using var visitor = await VisitorAsync(host);
        var browser = new FakeBrowser();

        var saved = await visitor.PutAsJsonAsync("/api/reminders", browser.Subscribe(30, [Guid.NewGuid()]), ApiFactory.Json);
        var settings = (await saved.Content.ReadFromJsonAsync<ReminderResponse>(ApiFactory.Json))!;
        Assert.Equal(30, settings.LeadMinutes);
        // Someone not in the family is left out.
        Assert.Empty(settings.MemberIds);

        Assert.Equal(HttpStatusCode.NoContent, (await visitor.PostAsJsonAsync("/api/reminders/test", new ReminderEndpointRequest(browser.Endpoint), ApiFactory.Json)).StatusCode);
        Assert.Equal("Reminders are on", browser.Read(Assert.Single(push.To(browser)).Body).GetProperty("title").GetString());

        Assert.Equal(HttpStatusCode.NoContent, (await visitor.PostAsJsonAsync("/api/reminders/remove", new ReminderEndpointRequest(browser.Endpoint), ApiFactory.Json)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await visitor.PostAsJsonAsync("/api/reminders/current", new ReminderEndpointRequest(browser.Endpoint), ApiFactory.Json)).StatusCode);
    }

    [Fact]
    public async Task A_browser_moving_to_another_family_takes_its_subscription_with_it()
    {
        var push = new FakePushService();
        await using var host = HostWith(push);
        using var first = await VisitorAsync(host);
        using var second = await VisitorAsync(host);
        var browser = new FakeBrowser();

        (await first.PutAsJsonAsync("/api/reminders", browser.Subscribe(15, []), ApiFactory.Json)).EnsureSuccessStatusCode();
        (await second.PutAsJsonAsync("/api/reminders", browser.Subscribe(5, []), ApiFactory.Json)).EnsureSuccessStatusCode();

        Assert.Equal(HttpStatusCode.NotFound, (await first.PostAsJsonAsync("/api/reminders/current", new ReminderEndpointRequest(browser.Endpoint), ApiFactory.Json)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await second.PostAsJsonAsync("/api/reminders/current", new ReminderEndpointRequest(browser.Endpoint), ApiFactory.Json)).StatusCode);
    }

    [Fact]
    public async Task A_parent_who_loses_access_is_no_longer_reminded()
    {
        var push = new FakePushService();
        using var instance = factory.NewFamilyInstance("alex@example.com, sam@example.com");
        await using var host = instance.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
            services.AddHttpClient<WebPush>().ConfigurePrimaryHttpMessageHandler(() => push)));
        using var alex = await ApiFactory.ParentAsync(host, new GoogleIdentity("google-alex", "alex@example.com", EmailVerified: true, "Alex", "Alex Rivera"));
        using var sam = await ApiFactory.ParentAsync(host, new GoogleIdentity("google-sam", "sam@example.com", EmailVerified: true, "Sam", "Sam Rivera"));
        var alexBrowser = new FakeBrowser();
        var samBrowser = new FakeBrowser();
        (await alex.PutAsJsonAsync("/api/reminders", alexBrowser.Subscribe(15, []), ApiFactory.Json)).EnsureSuccessStatusCode();
        (await sam.PutAsJsonAsync("/api/reminders", samBrowser.Subscribe(15, []), ApiFactory.Json)).EnsureSuccessStatusCode();

        var family = await FamilyOf(sam);
        var alexMember = family.Members.Single(m => m.DisplayName == "Alex");
        (await sam.PutAsJsonAsync($"/api/family/members/{alexMember.Id}", new MemberRequest("Alex", alexMember.Color, MemberRole.Kid), ApiFactory.Json))
            .EnsureSuccessStatusCode();
        await SendDueAsync(host);

        await using var scope = host.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<WheelhouseDbContext>();
        var left = await db.ReminderSubscriptions.IgnoreQueryFilters().Select(s => s.Endpoint).ToListAsync();
        Assert.Equal([samBrowser.Endpoint], left);
    }

    [Theory]
    [InlineData("http://fcm.googleapis.com/fcm/send/x", "endpoint")]
    [InlineData("https://fcm.googleapis.com.evil.example/x", "endpoint")]
    [InlineData("https://169.254.169.254/latest", "endpoint")]
    [InlineData("https://fcm.googleapis.com:8443/x", "endpoint")]
    public async Task Pushes_go_only_to_the_browsers_push_services(string endpoint, string field)
    {
        using var visitor = await factory.DemoVisitorAsync();
        var browser = new FakeBrowser();

        var response = await visitor.PutAsJsonAsync("/api/reminders", browser.Subscribe(15, []) with { Endpoint = endpoint }, ApiFactory.Json);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains(field, (await response.Content.ReadFromJsonAsync<ValidationProblemDetails>())!.Errors.Keys);
    }

    [Fact]
    public async Task Keys_that_are_not_a_point_on_the_curve_and_odd_leads_are_refused()
    {
        using var visitor = await factory.DemoVisitorAsync();
        var browser = new FakeBrowser();
        var offCurve = WebPush.Encode([4, .. new byte[64]]);

        var response = await visitor.PutAsJsonAsync("/api/reminders", browser.Subscribe(7, []) with { P256dh = offCurve }, ApiFactory.Json);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var errors = (await response.Content.ReadFromJsonAsync<ValidationProblemDetails>())!.Errors.Keys;
        Assert.Contains("keys", errors);
        Assert.Contains("leadMinutes", errors);
    }

    [Fact]
    public async Task A_browser_that_chose_a_morning_brief_gets_one_a_day_with_the_weather_and_its_peoples_day()
    {
        var push = new FakePushService();
        await using var host = HostWith(push);
        using var visitor = await VisitorAsync(host);
        var browser = new FakeBrowser();
        var family = await FamilyOf(visitor);
        var clara = family.Members.Single(m => m.DisplayName == "Clara").Id;

        var saved = await visitor.PutAsJsonAsync("/api/reminders", browser.Subscribe(15, [clara]) with { BriefMinutes = 420 }, ApiFactory.Json);
        Assert.Equal(420, (await saved.Content.ReadFromJsonAsync<ReminderResponse>(ApiFactory.Json))!.BriefMinutes);
        // Its time is this minute, whenever the test runs.
        var zone = TimeZoneInfo.FindSystemTimeZoneById(family.TimeZone);
        var local = TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, zone);
        await using (var db = factory.DbContextFor(family.Id))
        {
            await db.ReminderSubscriptions.ExecuteUpdateAsync(set => set.SetProperty(s => s.BriefMinutes, (int)local.TimeOfDay.TotalMinutes));
        }

        // Started this second, so no reminder is due for it, only the brief.
        await AddEventAsync(family.Id, "Clara", "Brief swim", TimeSpan.Zero, location: "Pool");
        await AddEventAsync(family.Id, "Julian", "Brief Julian's", TimeSpan.Zero);

        await SendDueAsync(host);
        await SendDueAsync(host);

        var message = browser.Read(Assert.Single(push.To(browser)).Body);
        Assert.Equal($"{local:dddd}: 1 event", message.GetProperty("title").GetString());
        var lines = message.GetProperty("body").GetString()!.Split('\n');
        Assert.Equal("Rain, high 66°, low 48°", lines[0]);
        Assert.EndsWith(" Brief swim · Pool", lines[1]);
        Assert.Equal(2, lines.Length);
        Assert.Equal($"/?day={local:yyyy-MM-dd}", message.GetProperty("url").GetString());
    }

    [Fact]
    public async Task A_new_member_joins_the_phones_that_followed_everyone_and_not_the_others()
    {
        var push = new FakePushService();
        await using var host = HostWith(push);
        using var visitor = await VisitorAsync(host);
        var family = await FamilyOf(visitor);
        var everyone = family.Members.Select(m => m.Id).ToList();
        var clara = family.Members.Single(m => m.DisplayName == "Clara").Id;
        var all = new FakeBrowser();
        var some = new FakeBrowser();
        (await visitor.PutAsJsonAsync("/api/reminders", all.Subscribe(15, everyone) with { BriefMinutes = 420 }, ApiFactory.Json)).EnsureSuccessStatusCode();
        (await visitor.PutAsJsonAsync("/api/reminders", some.Subscribe(15, [clara]), ApiFactory.Json)).EnsureSuccessStatusCode();

        var added = await visitor.PostAsJsonAsync("/api/family/members", new MemberRequest("Ada", "#7243B8", MemberRole.Kid), ApiFactory.Json);
        var ada = (await added.Content.ReadFromJsonAsync<MemberResponse>(ApiFactory.Json))!.Id;

        var following = await (await visitor.PostAsJsonAsync("/api/reminders/current", new ReminderEndpointRequest(all.Endpoint), ApiFactory.Json))
            .Content.ReadFromJsonAsync<ReminderResponse>(ApiFactory.Json);
        Assert.Equal([.. everyone, ada], following!.MemberIds);
        var choosing = await (await visitor.PostAsJsonAsync("/api/reminders/current", new ReminderEndpointRequest(some.Endpoint), ApiFactory.Json))
            .Content.ReadFromJsonAsync<ReminderResponse>(ApiFactory.Json);
        Assert.Equal([clara], choosing!.MemberIds);
    }

    [Fact]
    public void The_briefs_weather_is_the_days_forecast_and_the_current_words_only_without_one()
    {
        var today = new DateOnly(2026, 12, 13);
        var forecast = new WeatherResponse(38, "Clear", WeatherIcon.Moon, 50, 36, "F",
            [new ForecastDay(today.AddDays(-1), "Snow", WeatherIcon.Snow, 30, 20), new ForecastDay(today, "Rain", WeatherIcon.Rain, 52, 37)]);

        Assert.Equal("Rain, high 52°, low 37°", MorningBrief.Weather(forecast, today));
        Assert.Equal("Clear, high 50°, low 36°", MorningBrief.Weather(forecast with { Days = null }, today));
        Assert.Equal("Clear, high 50°, low 36°", MorningBrief.Weather(forecast, today.AddDays(5)));
    }

    [Fact]
    public async Task Todays_brief_goes_out_on_request_and_an_odd_time_is_refused()
    {
        var push = new FakePushService();
        await using var host = HostWith(push);
        using var visitor = await VisitorAsync(host);
        var browser = new FakeBrowser();

        var refused = await visitor.PutAsJsonAsync("/api/reminders", browser.Subscribe(15, []) with { BriefMinutes = 425 }, ApiFactory.Json);
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Contains("briefMinutes", (await refused.Content.ReadFromJsonAsync<ValidationProblemDetails>())!.Errors.Keys);

        (await visitor.PutAsJsonAsync("/api/reminders", browser.Subscribe(15, []), ApiFactory.Json)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.NoContent, (await visitor.PostAsJsonAsync("/api/reminders/brief", new ReminderEndpointRequest(browser.Endpoint), ApiFactory.Json)).StatusCode);

        var message = browser.Read(Assert.Single(push.To(browser)).Body);
        Assert.EndsWith(": nothing planned", message.GetProperty("title").GetString());
        Assert.Equal("Rain, high 66°, low 48°\nNothing on the calendar today.", message.GetProperty("body").GetString());
    }

    [Theory]
    [InlineData(null, 7, 0, false)]
    [InlineData(420, 6, 59, false)]
    [InlineData(420, 7, 0, true)]
    [InlineData(420, 9, 59, true)]
    [InlineData(420, 10, 0, false)]
    public void A_brief_is_due_from_its_time_for_three_hours(int? briefMinutes, int hour, int minute, bool due)
    {
        var local = new DateTimeOffset(2026, 12, 7, hour, minute, 0, TimeSpan.FromHours(-5));

        Assert.Equal(due, MorningBrief.IsDue(briefMinutes, null, local));
        Assert.False(MorningBrief.IsDue(briefMinutes, new DateOnly(2026, 12, 7), local));
        Assert.Equal(due, MorningBrief.IsDue(briefMinutes, new DateOnly(2026, 12, 6), local));
    }

    [Fact]
    public void A_brief_names_all_day_events_first_then_four_in_time_order()
    {
        var zone = TimeZoneInfo.FindSystemTimeZoneById("America/New_York");
        var day = new DateOnly(2026, 12, 7);
        MorningBrief.Item At(string title, int? hour, string? location = null) => new(Guid.NewGuid(), title, location,
            hour is { } h ? new DateTimeOffset(2026, 12, 7, h, 30, 0, TimeSpan.FromHours(-5)) : null, null, []);

        var message = MorningBrief.Compose([At("Piano", 16), At("Standup", 9, "Office"), At("Trash day", null), At("Swim", 15), At("Dinner", 18)], null, day, zone);

        Assert.Equal("Monday: 5 events", message.Title);
        Assert.Equal("All day Trash day\n9:30 am Standup · Office\n3:30 pm Swim\n4:30 pm Piano\nand 1 more", message.Body);
        Assert.Equal("brief", message.Tag);
    }

    [Fact]
    public void A_brief_names_timed_events_carried_over_from_yesterday()
    {
        var zone = TimeZoneInfo.FindSystemTimeZoneById("America/New_York");
        var day = new DateOnly(2026, 12, 7);
        var offset = TimeSpan.FromHours(-5);
        MorningBrief.Item Span(string title, DateTimeOffset starts, DateTimeOffset ends) => new(Guid.NewGuid(), title, null, starts, null, [], ends);

        var message = MorningBrief.Compose([
            Span("Night shift", new DateTimeOffset(2026, 12, 6, 22, 0, 0, offset), new DateTimeOffset(2026, 12, 7, 6, 0, 0, offset)),
            Span("Road trip", new DateTimeOffset(2026, 12, 5, 9, 0, 0, offset), new DateTimeOffset(2026, 12, 9, 18, 0, 0, offset)),
            Span("Swim", new DateTimeOffset(2026, 12, 7, 15, 0, 0, offset), new DateTimeOffset(2026, 12, 7, 16, 0, 0, offset)),
        ], null, day, zone);

        Assert.Equal("All day Road trip\nUntil 6 am Night shift\n3 pm Swim", message.Body);
    }

    [Theory]
    [InlineData(1, "Starting now")]
    [InlineData(15, "In 15 min")]
    [InlineData(60, "In 1 hr")]
    [InlineData(90, "In 1 hr 30 min")]
    public void A_reminder_says_how_soon(int minutes, string soon)
    {
        var now = new DateTimeOffset(2026, 11, 4, 20, 0, 0, TimeSpan.Zero);
        var zone = TimeZoneInfo.FindSystemTimeZoneById("America/New_York");

        var message = ReminderSender.Message(Guid.NewGuid(), " Swim ", null, now.AddMinutes(minutes), now, zone);

        Assert.Equal("Swim", message.Title);
        Assert.StartsWith($"{soon} · ", message.Body);
        Assert.Equal("3:15 pm", ReminderSender.ClockText(new DateTimeOffset(2026, 11, 4, 15, 15, 0, TimeSpan.FromHours(-5))));
        Assert.Equal("12 am", ReminderSender.ClockText(new DateTimeOffset(2026, 11, 4, 0, 0, 0, TimeSpan.Zero)));
    }

    /// <summary>A host whose pushes and weather go to stand-ins, so nothing leaves the test.</summary>
    private WebApplicationFactory<Program> HostWith(FakePushService push, ManualTime? clock = null) =>
        factory.Demo.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
        {
            if (clock is not null)
            {
                services.AddSingleton<TimeProvider>(clock);
            }

            services.AddHttpClient<WebPush>().ConfigurePrimaryHttpMessageHandler(() => push);
            services.AddHttpClient<OpenMeteo>().ConfigurePrimaryHttpMessageHandler(() => new PartlyCloudy());
        }));

    /// <summary>
    /// Open-Meteo's answer for a morning that is partly cloudy now, on a day forecast to rain: the brief
    /// says the day's forecast, not the sky as it goes out.
    /// </summary>
    private sealed class PartlyCloudy : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var zone = System.Web.HttpUtility.ParseQueryString(request.RequestUri!.Query)["timezone"]!;
            var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, TimeZoneInfo.FindSystemTimeZoneById(zone)).DateTime);
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent($$"""
                    {
                      "current": { "temperature_2m": 61.4, "weather_code": 2, "is_day": 1 },
                      "daily": { "time": ["{{today:yyyy-MM-dd}}"], "weather_code": [63], "temperature_2m_max": [66.2], "temperature_2m_min": [47.6] }
                    }
                    """, Encoding.UTF8, "application/json"),
            });
        }
    }

    /// <summary>
    /// A visitor of a fresh demo copy with its seeded events taken away, so only a test's own events
    /// can be due: the seed has events at fixed clock times today, which a run at that hour would meet.
    /// </summary>
    private async Task<HttpClient> VisitorAsync(WebApplicationFactory<Program> host)
    {
        var client = host.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });
        (await client.PostAsync("/api/demo/visit", content: null)).EnsureSuccessStatusCode();
        await using var db = factory.DbContextFor((await FamilyOf(client)).Id);
        await db.EventInstances.ExecuteDeleteAsync();
        return client;
    }

    private static async Task<FamilyResponse> FamilyOf(HttpClient client) =>
        (await client.GetFromJsonAsync<FamilyResponse>("/api/family", ApiFactory.Json))!;

    private static async Task SendDueAsync(WebApplicationFactory<Program> host, CancellationToken cancellationToken = default)
    {
        await using var scope = host.Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<ReminderSender>().SendDueAsync(cancellationToken);
    }

    /// <summary>Adds a timed event to the calendar named <paramref name="calendar"/>, starting <paramref name="from"/> now.</summary>
    private async Task<DateTimeOffset> AddEventAsync(Guid familyId, string calendar, string title, TimeSpan from,
        string? location = null, List<Guid>? memberIds = null, int remind = EventReminders.PhoneSetting)
    {
        await using var db = factory.DbContextFor(familyId);
        var source = await db.CalendarSources.SingleAsync(s => s.Name == calendar);
        // Whole seconds, as Google keeps them.
        var now = DateTimeOffset.UtcNow;
        var startsAt = new DateTimeOffset(now.Ticks - now.Ticks % TimeSpan.TicksPerSecond, TimeSpan.Zero) + from;
        db.EventInstances.Add(new EventInstance
        {
            Id = Guid.NewGuid(),
            FamilyId = familyId,
            CalendarSourceId = source.Id,
            GoogleEventId = Guid.NewGuid().ToString("N"),
            Title = title,
            Location = location,
            StartsAt = startsAt,
            EndsAt = startsAt.AddHours(1),
            MemberIds = memberIds ?? [],
            Remind = remind,
        });
        await db.SaveChangesAsync();
        return startsAt;
    }

    private static JsonElement VerifiedClaims(string token, string publicKey)
    {
        var parts = token.Split('.');
        var point = WebPush.Decode(publicKey);
        using var key = ECDsa.Create(new ECParameters
        {
            Curve = ECCurve.NamedCurves.nistP256,
            Q = new ECPoint { X = point[1..33], Y = point[33..65] },
        });
        Assert.True(key.VerifyData(Encoding.ASCII.GetBytes($"{parts[0]}.{parts[1]}"), WebPush.Decode(parts[2]), HashAlgorithmName.SHA256));
        return JsonDocument.Parse(WebPush.Decode(parts[1])).RootElement;
    }

    /// <summary>The real clock, moved on by hand.</summary>
    private sealed class ManualTime : TimeProvider
    {
        private TimeSpan _ahead;

        public void Advance(TimeSpan by) => _ahead += by;

        public override DateTimeOffset GetUtcNow() => base.GetUtcNow() + _ahead;
    }

    private sealed record PushRequest(string Endpoint, byte[] Body, string? ContentEncoding, string? Ttl, string VapidToken, string VapidKey);

    /// <summary>Stands in for the browser makers' push services, keeping what was sent to them.</summary>
    private sealed class FakePushService : HttpMessageHandler
    {
        private readonly ConcurrentQueue<PushRequest> _requests = new();

        public HttpStatusCode Answer { get; set; } = HttpStatusCode.Created;

        /// <summary>Runs as a push arrives, before it is answered.</summary>
        public Action? Arriving { get; set; }

        public IEnumerable<PushRequest> To(FakeBrowser browser) => _requests.Where(r => r.Endpoint == browser.Endpoint);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var vapid = request.Headers.Authorization!.Parameter!.Split(", ").Select(p => p.Split('=', 2)).ToDictionary(p => p[0], p => p[1]);
            _requests.Enqueue(new PushRequest(
                request.RequestUri!.ToString(),
                await request.Content!.ReadAsByteArrayAsync(cancellationToken),
                request.Content.Headers.ContentEncoding.SingleOrDefault(),
                request.Headers.TryGetValues("TTL", out var ttl) ? ttl.Single() : null,
                vapid["t"],
                vapid["k"]));
            Arriving?.Invoke();
            cancellationToken.ThrowIfCancellationRequested();
            return new HttpResponseMessage(Answer);
        }
    }

    /// <summary>A browser's side of Web Push: its key pair and secret, and decrypting what arrives (RFC 8291).</summary>
    private sealed class FakeBrowser
    {
        private readonly ECDiffieHellman _key = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        private readonly byte[] _auth = RandomNumberGenerator.GetBytes(16);

        public string Endpoint { get; } = $"https://fcm.googleapis.com/fcm/send/{Guid.NewGuid():N}";

        private byte[] PublicKey
        {
            get
            {
                var q = _key.ExportParameters(false).Q;
                return [4, .. q.X!, .. q.Y!];
            }
        }

        public ReminderRequest Subscribe(int lead, List<Guid> memberIds) =>
            new(Endpoint, WebPush.Encode(PublicKey), WebPush.Encode(_auth), lead, memberIds);

        public JsonElement Read(byte[] body)
        {
            var salt = body[..16];
            Assert.Equal(4096u, BinaryPrimitives.ReadUInt32BigEndian(body.AsSpan(16, 4)));
            var idLength = body[20];
            var serverKey = body[21..(21 + idLength)];
            var record = body[(21 + idLength)..];

            using var server = ECDiffieHellman.Create(new ECParameters
            {
                Curve = ECCurve.NamedCurves.nistP256,
                Q = new ECPoint { X = serverKey[1..33], Y = serverKey[33..65] },
            });
            var shared = _key.DeriveRawSecretAgreement(server.PublicKey);
            byte[] info = [.. "WebPush: info\0"u8, .. PublicKey, .. serverKey];
            var ikm = HKDF.DeriveKey(HashAlgorithmName.SHA256, shared, 32, _auth, info);
            var prk = HKDF.Extract(HashAlgorithmName.SHA256, ikm, salt);
            var contentKey = HKDF.Expand(HashAlgorithmName.SHA256, prk, 16, "Content-Encoding: aes128gcm\0"u8.ToArray());
            var nonce = HKDF.Expand(HashAlgorithmName.SHA256, prk, 12, "Content-Encoding: nonce\0"u8.ToArray());

            var plaintext = new byte[record.Length - 16];
            using var aes = new AesGcm(contentKey, 16);
            aes.Decrypt(nonce, record[..^16], record[^16..], plaintext);
            Assert.Equal(2, plaintext[^1]);
            return JsonDocument.Parse(plaintext[..^1]).RootElement;
        }
    }
}
