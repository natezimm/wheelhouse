using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;
using Wheelhouse.Api.Calendar;
using Wheelhouse.Api.Families;
using Wheelhouse.Api.Instance;

namespace Wheelhouse.Api.Travel;

public sealed class TravelOptions
{
    public const string Section = "Travel";

    /// <summary>Whether a family instance asks Google for driving times. The demo never does, whatever this says.</summary>
    public bool Enabled { get; set; }

    /// <summary>The most routes the instance asks Google for in a UTC day, well inside its free monthly allowance.</summary>
    // Traffic-aware routes are billed as Compute Routes Pro, free up to 5,000 a month: 160 a day stays under it in a 31-day month.
    public int DailyRoutes { get; set; } = 160;
}

/// <summary>When to leave for an event: the drive's minutes and the time to set off, rounded down to five minutes.</summary>
public sealed record TravelResponse(int Minutes, DateTimeOffset LeaveBy);

/// <summary>
/// How long the drive to an event takes, from about where the family lives (its weather place, to
/// two decimal places) to the event's place as typed. Asked of Google once per place and half hour of
/// departure for 30 minutes, so the wall and every phone share it; the demo works it out from the
/// place's name instead and never calls Google.
/// </summary>
public sealed class TravelTimes(
    IOptionsMonitor<TravelOptions> options,
    IOptions<InstanceOptions> instance,
    IServiceProvider services,
    IMemoryCache cache,
    TimeProvider time)
{
    /// <summary>Only events this close are worth asking about: traffic further ahead is a guess.</summary>
    public static readonly TimeSpan LooksAhead = TimeSpan.FromDays(7);

    public static readonly TimeSpan KeepFor = TimeSpan.FromMinutes(30);

    /// <summary>A failure is remembered this long, so a screen is not held on every look.</summary>
    public static readonly TimeSpan FailureKeptFor = TimeSpan.FromMinutes(2);

    /// <summary>Longer than this is a different trip, not a drive to an afternoon event.</summary>
    public static readonly TimeSpan LongestDrive = TimeSpan.FromHours(4);

    private static readonly Lock Counting = new();
    private static DateOnly countedDay;
    private static int countedRoutes;

    public bool On => IsOn(instance.Value.Mode, options.CurrentValue);

    /// <summary>The demo always says when to leave, from made-up drives; a family instance only once it is turned on.</summary>
    public static bool IsOn(InstanceMode mode, TravelOptions options) => mode == InstanceMode.Demo || options.Enabled;

    /// <summary>Google could not be asked: it failed moments ago, or today's routes are spent.</summary>
    public sealed class UnavailableException(string message) : Exception(message);

    /// <summary>When to leave for the event, or null when there is nothing to say: no place, no route, all-day, past or too far ahead.</summary>
    public Task<TravelResponse?> GetAsync(Family family, EventInstance occurrence, CancellationToken cancellationToken) =>
        GetAsync(family.Latitude, family.Longitude, occurrence.StartsAt, occurrence.Location, cancellationToken);

    /// <summary>When to leave from about <paramref name="latitude"/>, <paramref name="longitude"/> for <paramref name="location"/> by <paramref name="startsAt"/>.</summary>
    public async Task<TravelResponse?> GetAsync(double? latitude, double? longitude, DateTimeOffset? startsAt, string? location, CancellationToken cancellationToken)
    {
        var now = time.GetUtcNow();
        if (latitude is not { } fromLatitude || longitude is not { } fromLongitude
            || startsAt is not { } start || start <= now || start - now > LooksAhead
            || !TravelPlaces.IsSomewhereToGo(location))
        {
            return null;
        }

        var place = location!.Trim();
        return await DriveAsync(Math.Round(fromLatitude, 2), Math.Round(fromLongitude, 2), start, place, now, cancellationToken);
    }

    private async Task<TravelResponse?> DriveAsync(double latitude, double longitude, DateTimeOffset start, string place, DateTimeOffset now, CancellationToken cancellationToken)
    {
        TimeSpan? drive;
        if (instance.Value.Mode == InstanceMode.Demo)
        {
            drive = DemoDrive(place);
        }
        else
        {
            // A departure half an hour before the start is close enough for the traffic Google expects.
            var departure = start.AddMinutes(-30) < now ? now.AddMinutes(1) : start.AddMinutes(-30);
            var bucket = new DateTimeOffset(departure.UtcTicks - departure.UtcTicks % TimeSpan.FromMinutes(30).Ticks, TimeSpan.Zero);
            var key = (nameof(TravelTimes), latitude, longitude, place.ToLowerInvariant(), bucket);
            if (!cache.TryGetValue(key, out drive))
            {
                var failedKey = (nameof(TravelTimes), "failed");
                if (cache.TryGetValue(failedKey, out _))
                {
                    throw new UnavailableException("Google's routes failed moments ago.");
                }

                if (!TakeRoute(now, options.CurrentValue.DailyRoutes))
                {
                    throw new UnavailableException("Today's routes are spent.");
                }

                try
                {
                    drive = await services.GetRequiredService<GoogleRoutes>()
                        .DriveAsync(latitude, longitude, place, departure, cancellationToken);
                }
                catch (Exception exception) when (!cancellationToken.IsCancellationRequested
                    && exception is HttpRequestException or TaskCanceledException or System.Text.Json.JsonException)
                {
                    cache.Set(failedKey, true, FailureKeptFor);
                    throw;
                }

                cache.Set(key, drive, KeepFor);
            }
        }

        if (drive is not { } minutes || minutes <= TimeSpan.Zero || minutes > LongestDrive)
        {
            return null;
        }

        var whole = (int)Math.Ceiling(minutes.TotalMinutes);
        var leave = start.AddMinutes(-whole);
        leave = new DateTimeOffset(leave.UtcTicks - leave.UtcTicks % TimeSpan.FromMinutes(5).Ticks, TimeSpan.Zero);
        return new TravelResponse(whole, leave);
    }

    /// <summary>
    /// A steady made-up drive for a demo place, 8 to 35 minutes by its name, so each place keeps its
    /// time across visits. "Home" and an online meeting are no drive at all.
    /// </summary>
    public static TimeSpan? DemoDrive(string place)
    {
        if (!TravelPlaces.IsSomewhereToGo(place))
        {
            return null;
        }

        var name = place.ToLowerInvariant();

        var hash = 0;
        foreach (var c in name)
        {
            hash = unchecked(hash * 31 + c);
        }

        return TimeSpan.FromMinutes(8 + (int)((uint)hash % 28));
    }

    private static bool TakeRoute(DateTimeOffset now, int allowed)
    {
        lock (Counting)
        {
            var today = DateOnly.FromDateTime(now.UtcDateTime);
            if (today != countedDay)
            {
                countedDay = today;
                countedRoutes = 0;
            }

            if (countedRoutes >= allowed)
            {
                return false;
            }

            countedRoutes++;
            return true;
        }
    }
}
