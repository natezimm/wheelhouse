using Anthropic.Credentials;

namespace Wheelhouse.Api.Ai;

/// <summary>
/// The VM's Google service account's identity token, from the Compute Engine metadata server, for
/// signing in to Anthropic by workload identity federation (ADR 0015). Asked again for each exchange, so
/// it is always fresh. <c>format=full</c> puts the account's email in the token, which the federation
/// rule matches together with its numeric id.
/// </summary>
public sealed class GoogleIdentityToken(Func<HttpClient> client) : IIdentityTokenProvider
{
    /// <summary>The named HttpClient it asks with, a fresh one from the factory each time.</summary>
    public const string ClientName = nameof(GoogleIdentityToken);

    /// <summary>Asks with one client throughout, as the tests do.</summary>
    public GoogleIdentityToken(HttpClient http) : this(() => http)
    {
    }

    /// <summary>The audience Anthropic expects, and the federation rule pins.</summary>
    public const string Audience = "https://api.anthropic.com";

    public static readonly TimeSpan Timeout = TimeSpan.FromSeconds(5);

    // The metadata server's fixed address rather than metadata.google.internal: a container's DNS may not
    // know that name. The address is the same on every Compute Engine VM.
    private static readonly Uri Url = new(
        "http://169.254.169.254/computeMetadata/v1/instance/service-accounts/default/identity?audience="
        + Uri.EscapeDataString(Audience) + "&format=full");

    public async Task<string> GetIdentityTokenAsync(CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, Url);
        request.Headers.Add("Metadata-Flavor", "Google");
        using var response = await client().SendAsync(request, cancellationToken);
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadAsStringAsync(cancellationToken)).Trim();
    }
}
