using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Wheelhouse.Api.Auth;
using Wheelhouse.Api.Data;

namespace Wheelhouse.Api.Travel;

public static class TravelEndpoints
{
    public static IServiceCollection AddTravel(this IServiceCollection services)
    {
        services.AddMemoryCache();
        services.AddOptions<TravelOptions>().BindConfiguration(TravelOptions.Section);
        services.AddSingleton<RoutesCredentials>();
        services.AddHttpClient<GoogleRoutes>(client => client.Timeout = GoogleRoutes.Timeout);
        services.AddScoped<TravelTimes>();
        return services;
    }

    /// <summary>Anyone in the family can ask when to leave, the wall included.</summary>
    public static IEndpointRouteBuilder MapTravel(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/travel/{eventId:guid}", GetTravel).RequireAuthorization(Policies.Family);

        return app;
    }

    /// <summary>
    /// When to leave for an event: 404 while travel times are off or the event is not the family's, no
    /// content when there is nothing to say (no place, no route, all-day, past, more than a week away, or
    /// a private event asked about by a display), and 503 when Google cannot be asked.
    /// </summary>
    private static async Task<Results<Ok<TravelResponse>, NoContent, NotFound, StatusCodeHttpResult>> GetTravel(
        Guid eventId,
        ClaimsPrincipal user,
        WheelhouseDbContext db,
        TravelTimes travel,
        ILogger<TravelTimes> logger,
        CancellationToken cancellationToken)
    {
        if (!travel.On)
        {
            return TypedResults.NotFound();
        }

        var family = await db.Families.AsNoTracking().SingleOrDefaultAsync(cancellationToken);
        var occurrence = await db.EventInstances.AsNoTracking().SingleOrDefaultAsync(e => e.Id == eventId, cancellationToken);
        if (family is null || occurrence is null)
        {
            return TypedResults.NotFound();
        }

        // A display never learns a private event's place, so it learns nothing that depends on it.
        if (occurrence.IsPrivate && user.IsDisplay())
        {
            return TypedResults.NoContent();
        }

        try
        {
            return await travel.GetAsync(family, occurrence, cancellationToken) is { } found
                ? TypedResults.Ok(found)
                : TypedResults.NoContent();
        }
        catch (TravelTimes.UnavailableException)
        {
            return TypedResults.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }
        // A browser that gave up cancelled the request itself: that is not Google failing.
        catch (Exception exception) when (!cancellationToken.IsCancellationRequested
            && exception is HttpRequestException or TaskCanceledException or System.Text.Json.JsonException)
        {
            // Never the place or the family: the exception's type and status are enough to act on.
            logger.LogWarning("Google's routes could not be reached for a travel time: {Error} {Status}",
                exception.GetType().Name, (exception as HttpRequestException)?.StatusCode);
            return TypedResults.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }
    }
}
