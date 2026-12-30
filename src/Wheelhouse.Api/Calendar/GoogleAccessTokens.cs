using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;

namespace Wheelhouse.Api.Calendar;

/// <summary>
/// Google's short-lived access tokens, kept in memory until shortly before they expire so that not
/// every save, sync and search asks for a new one. They are never stored or logged, and the refresh
/// token each came from is kept only as a hash. One Google stops accepting is forgotten.
/// </summary>
public sealed class GoogleAccessTokens(TimeProvider time)
{
    /// <summary>How long before it expires a token is no longer handed out, so it outlives the work it is asked for.</summary>
    public static readonly TimeSpan Margin = TimeSpan.FromMinutes(5);

    private readonly ConcurrentDictionary<string, (string AccessToken, DateTimeOffset Until)> _tokens = [];

    public string? Find(string refreshToken) =>
        _tokens.TryGetValue(KeyOf(refreshToken), out var kept) && time.GetUtcNow() < kept.Until ? kept.AccessToken : null;

    public void Keep(string refreshToken, string accessToken, TimeSpan expiresIn)
    {
        var now = time.GetUtcNow();
        foreach (var (key, kept) in _tokens)
        {
            if (kept.Until <= now)
            {
                _tokens.TryRemove(key, out _);
            }
        }

        if (expiresIn > Margin)
        {
            _tokens[KeyOf(refreshToken)] = (accessToken, now + expiresIn - Margin);
        }
    }

    /// <summary>Forgets a token Google refused, so the next call asks for a new one.</summary>
    public void Refused(string accessToken)
    {
        foreach (var (key, kept) in _tokens)
        {
            if (kept.AccessToken == accessToken)
            {
                _tokens.TryRemove(key, out _);
            }
        }
    }

    /// <summary>Forgets the token of a connection that is being dropped.</summary>
    public void Forget(string refreshToken) => _tokens.TryRemove(KeyOf(refreshToken), out _);

    private static string KeyOf(string refreshToken) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(refreshToken)));
}
