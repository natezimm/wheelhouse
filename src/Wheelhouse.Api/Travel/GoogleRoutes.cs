using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text.Json.Serialization;

namespace Wheelhouse.Api.Travel;

/// <summary>
/// Driving time from Google's Routes API (https://routes.googleapis.com), signed in as the VM's own
/// Google service account with an access token from the Compute Engine metadata server, so no key is
/// stored (ADR 0016). The project the call is billed to is the VM's own, read from the same server.
/// </summary>
public sealed class GoogleRoutes(HttpClient http, RoutesCredentials credentials, TimeProvider time, ILogger<GoogleRoutes> logger)
{
    public const string ComputeRoutes = "https://routes.googleapis.com/directions/v2:computeRoutes";

    /// <summary>The longest a screen waits on the metadata server and Google together.</summary>
    public static readonly TimeSpan Timeout = TimeSpan.FromSeconds(8);

    // The metadata server's fixed address rather than metadata.google.internal: a container's DNS may not
    // know that name. The address is the same on every Compute Engine VM.
    private const string Metadata = "http://169.254.169.254/computeMetadata/v1/";

    /// <summary>
    /// How long a drive from about the family's place to an address takes when leaving at a time,
    /// with the traffic Google expects then; null when Google finds no route there or will not route
    /// to that place.
    /// </summary>
    public async Task<TimeSpan?> DriveAsync(double latitude, double longitude, string destination, DateTimeOffset departure,
        CancellationToken cancellationToken)
    {
        var (token, project) = await SignInAsync(cancellationToken);
        using var request = new HttpRequestMessage(HttpMethod.Post, ComputeRoutes)
        {
            Content = JsonContent.Create(new
            {
                origin = new { location = new { latLng = new { latitude, longitude } } },
                destination = new { address = destination },
                travelMode = "DRIVE",
                routingPreference = "TRAFFIC_AWARE",
                departureTime = departure.UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture),
            }),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        request.Headers.Add("X-Goog-User-Project", project);
        // Only the time is asked for, which keeps the call in Google's cheapest Routes tier.
        request.Headers.Add("X-Goog-FieldMask", "routes.duration");

        using var response = await http.SendAsync(request, cancellationToken);
        if (response.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.NotFound)
        {
            // Google would not route to this place (one it cannot find, say). That is about this place
            // only, so it is no route here, never a failure that holds up every other event's.
            // The status only: never the place, which is the family's.
            logger.LogWarning("Google's routes refused a destination with {Status}", (int)response.StatusCode);
            return null;
        }

        response.EnsureSuccessStatusCode();
        var found = await response.Content.ReadFromJsonAsync<Found>(cancellationToken);
        var duration = found?.Routes?.FirstOrDefault()?.Duration;
        // Google writes a duration as seconds with an "s", such as "1234s".
        return duration is { Length: > 1 } && duration.EndsWith('s')
            && double.TryParse(duration[..^1], NumberStyles.Float, CultureInfo.InvariantCulture, out var seconds)
            ? TimeSpan.FromSeconds(seconds)
            : null;
    }

    private async Task<(string Token, string Project)> SignInAsync(CancellationToken cancellationToken)
    {
        if (credentials.Current is { } current && current.Expires > time.GetUtcNow())
        {
            return (current.Token, current.Project);
        }

        var project = credentials.Current?.Project ?? (await GetAsync("project/project-id", cancellationToken)).Trim();
        using var tokenRequest = new HttpRequestMessage(HttpMethod.Get, Metadata + "instance/service-accounts/default/token");
        tokenRequest.Headers.Add("Metadata-Flavor", "Google");
        using var tokenResponse = await http.SendAsync(tokenRequest, cancellationToken);
        tokenResponse.EnsureSuccessStatusCode();
        var token = await tokenResponse.Content.ReadFromJsonAsync<AccessToken>(cancellationToken)
            ?? throw new HttpRequestException("The metadata server sent no access token.");

        // A minute early, so a token never runs out on its way to Google.
        credentials.Current = new RoutesCredentials.Held(token.Value, project, time.GetUtcNow().AddSeconds(token.ExpiresIn - 60));
        return (token.Value, project);
    }

    private async Task<string> GetAsync(string path, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, Metadata + path);
        request.Headers.Add("Metadata-Flavor", "Google");
        using var response = await http.SendAsync(request, cancellationToken);
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadAsStringAsync(cancellationToken);
    }

    private sealed record AccessToken(
        [property: JsonPropertyName("access_token")] string Value,
        [property: JsonPropertyName("expires_in")] int ExpiresIn);

    private sealed record Found([property: JsonPropertyName("routes")] Route[]? Routes);

    private sealed record Route([property: JsonPropertyName("duration")] string? Duration);
}

/// <summary>The access token and project <see cref="GoogleRoutes"/> last read, kept until the token runs out.</summary>
public sealed class RoutesCredentials
{
    public sealed record Held(string Token, string Project, DateTimeOffset Expires);

    public Held? Current { get; set; }
}
