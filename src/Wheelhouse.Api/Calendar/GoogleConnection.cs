using Microsoft.EntityFrameworkCore;
using Wheelhouse.Api.Data;

namespace Wheelhouse.Api.Calendar;

/// <summary>
/// The family's one shared Google account, connected once by a parent with Calendar access.
/// The API keeps only its refresh token, encrypted, and asks Google for short-lived access
/// tokens as it needs them. A family has at most one; the demo never has any.
/// </summary>
public sealed class GoogleConnection : IFamilyOwned
{
    public Guid Id { get; set; }

    public Guid FamilyId { get; set; }

    /// <summary>The shared account's address, so the parents can see which account is connected.</summary>
    public required string Email { get; set; }

    /// <summary>The refresh token, encrypted with ASP.NET Core Data Protection (see <see cref="GoogleTokens"/>).</summary>
    public required string EncryptedRefreshToken { get; set; }

    /// <summary>The scopes Google granted, separated by spaces.</summary>
    public required string Scopes { get; set; }

    public GoogleConnectionStatus Status { get; set; } = GoogleConnectionStatus.Connected;

    public DateTimeOffset ConnectedAt { get; set; }

    /// <summary>
    /// Records that Google refused this connection's refresh token, unless a parent connected again
    /// or disconnected while Google was answering: the refusal was then of a token no longer kept.
    /// </summary>
    /// <returns>Whether a parent now has to connect again.</returns>
    public async Task<bool> RefusedAsync(WheelhouseDbContext db, CancellationToken cancellationToken)
    {
        await using var transaction = db.Database.CurrentTransaction is null ? await db.Database.BeginTransactionAsync(cancellationToken) : null;
        await db.LockFamiliesAsync([FamilyId], cancellationToken);
        var kept = await db.GoogleConnections.IgnoreQueryFilters().Where(c => c.Id == Id)
            .Select(c => c.EncryptedRefreshToken).SingleOrDefaultAsync(cancellationToken);
        if (kept != EncryptedRefreshToken)
        {
            return false;
        }

        Status = GoogleConnectionStatus.NeedsReauth;
        await db.SaveChangesAsync(cancellationToken);
        if (transaction is not null)
        {
            await transaction.CommitAsync(cancellationToken);
        }

        return true;
    }
}

public enum GoogleConnectionStatus
{
    Connected,

    /// <summary>
    /// Google refused the refresh token: the account removed the app's access, changed its
    /// password, or the grant expired. A parent has to connect again.
    /// </summary>
    NeedsReauth,
}
