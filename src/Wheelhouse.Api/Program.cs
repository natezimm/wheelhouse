using System.Text.Json.Serialization;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Wheelhouse.Api.Ai;
using Wheelhouse.Api.Auth;
using Wheelhouse.Api.Calendar;
using Wheelhouse.Api.Data;
using Wheelhouse.Api.Demo;
using Wheelhouse.Api.Devices;
using Wheelhouse.Api.Diagnostics;
using Wheelhouse.Api.Families;
using Wheelhouse.Api.Health;
using Wheelhouse.Api.Instance;
using Wheelhouse.Api.Reminders;
using Wheelhouse.Api.Sessions;
using Wheelhouse.Api.Travel;
using Wheelhouse.Api.Weather;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddOptions<InstanceOptions>().BindConfiguration(InstanceOptions.Section);

// Read the connection string when the context is first built, not here, so configuration
// added after this line (the integration tests' database) is the one that gets used.
builder.Services.AddDbContext<WheelhouseDbContext>((services, options) =>
    options.UseNpgsql(services.GetRequiredService<IConfiguration>().GetConnectionString("Wheelhouse")));

builder.Services.AddHealthChecks()
    .AddDbContextCheck<WheelhouseDbContext>("database")
    .AddCheck<CalendarSyncHealth>("calendar")
    .AddCheck<WeatherHealth>("weather")
    .AddCheck<AiHealth>("ai");

// Requests reach the API through the server's nginx, which terminates HTTPS, then the web
// container's. Take the visitor's scheme and address from the X-Forwarded headers the server's
// nginx sets, so the API knows a request came over HTTPS. Only the web container can reach the
// API, so whichever proxy sent the request is trusted.
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.KnownIPNetworks.Clear();
    options.KnownProxies.Clear();
});

builder.Services.AddWheelhouseAuth();
builder.Services.AddRateLimits();
builder.Services.AddPairing();
builder.Services.AddWeather();
builder.Services.AddTravel();
builder.Services.AddGoogleCalendar();
builder.Services.AddCalendarLive();
builder.Services.AddReminders();
builder.Services.AddAi();

// Traces, metrics and logs over OTLP, only when an endpoint is set (docs/observability.md).
builder.AddTelemetry();

builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddScoped<DemoCopies>();
builder.Services.AddHostedService<DemoCleanupService>();

// Enums travel as their names ("Parent", "Demo"), which the web app's types mirror.
builder.Services.ConfigureHttpJsonOptions(options =>
    options.SerializerOptions.Converters.Add(new JsonStringEnumConverter()));

var app = builder.Build();

var instance = app.Services.GetRequiredService<IOptions<InstanceOptions>>().Value;
app.Logger.LogInformation("Wheelhouse {Version} starting as a {Mode} instance", instance.Version ?? "from source", instance.Mode);

await app.PrepareDatabaseAsync();

app.UseForwardedHeaders();
// Early, so it times and records every request, including those turned away below.
app.UseRequestLogging();
app.UseSameOrigin();
app.UseAuthentication();
// Before authorization, so a request it turns away still counts.
app.UseRateLimiter();
app.UseAuthorization();

app.MapHealth();
app.MapRobots();
app.MapSession();
app.MapAuth();
app.MapDemo();
app.MapFamily();
app.MapDevices();
app.MapCalendar();
app.MapCalendarLive();
app.MapCalendarEvents();
app.MapGoogleConnection();
app.MapWeather();
app.MapTravel();
app.MapReminders();
app.MapAi();
app.MapClientErrors();

app.Run();

// Lets the integration tests host the API with WebApplicationFactory<Program>.
public partial class Program;

