using System.Collections.Concurrent;

namespace Wheelhouse.Api.Reminders;

/// <summary>
/// How long a browser whose push service failed waits before it is tried again. Each failure in a
/// row doubles the wait, from <see cref="First"/> up to <see cref="Longest"/>, so an outage costs a
/// few requests rather than one every pass. Kept in memory: after a restart the first pass tries again.
/// </summary>
public sealed class PushRetries(TimeProvider time)
{
    public static readonly TimeSpan First = TimeSpan.FromSeconds(30);

    public static readonly TimeSpan Longest = TimeSpan.FromMinutes(5);

    private readonly ConcurrentDictionary<Guid, (int Failures, DateTimeOffset NotBefore)> _waiting = [];

    public bool IsWaiting(Guid subscriptionId) =>
        _waiting.TryGetValue(subscriptionId, out var wait) && time.GetUtcNow() < wait.NotBefore;

    public void Succeeded(Guid subscriptionId) => _waiting.TryRemove(subscriptionId, out _);

    public void Failed(Guid subscriptionId)
    {
        // A failure long after the last one is a new one: an old outage must not make the next reminder wait longest.
        var row = _waiting.TryGetValue(subscriptionId, out var wait) && time.GetUtcNow() <= wait.NotBefore + Longest;
        var failures = (row ? wait.Failures : 0) + 1;
        var delay = TimeSpan.FromTicks(Math.Min(Longest.Ticks, First.Ticks << Math.Min(failures - 1, 10)));
        _waiting[subscriptionId] = (failures, time.GetUtcNow() + delay);
    }

    /// <summary>Forgets browsers that no longer have a subscription.</summary>
    public void KeepOnly(IReadOnlySet<Guid> subscriptionIds)
    {
        foreach (var id in _waiting.Keys.Where(id => !subscriptionIds.Contains(id)))
        {
            _waiting.TryRemove(id, out _);
        }
    }
}
