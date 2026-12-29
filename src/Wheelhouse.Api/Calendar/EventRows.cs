using Microsoft.EntityFrameworkCore;
using Npgsql;
using Wheelhouse.Api.Data;

namespace Wheelhouse.Api.Calendar;

/// <summary>The cached occurrences a change from a screen reads and writes, on the demo and with Google alike.</summary>
public static class EventRows
{
    /// <summary>The cached occurrences of <paramref name="row"/>'s series in its calendar, itself included.</summary>
    public static Task<List<EventInstance>> SeriesOfAsync(this WheelhouseDbContext db, EventInstance row, CancellationToken cancellationToken) =>
        db.EventInstances
            .Where(e => e.CalendarSourceId == row.CalendarSourceId && e.RecurringEventId == row.RecurringEventId)
            .ToListAsync(cancellationToken);

    /// <summary>
    /// Whether a change to <paramref name="row"/>, or with <paramref name="wholeSeries"/> to its
    /// series, would reach a private event. A series counts as a whole, so a display cannot reach
    /// a private occurrence through another one.
    /// </summary>
    public static async Task<bool> TouchesPrivateAsync(
        this WheelhouseDbContext db, EventInstance row, bool wholeSeries, CancellationToken cancellationToken) =>
        row.IsPrivate
        || (wholeSeries && row.RecurringEventId is not null && await db.EventInstances.AnyAsync(
            e => e.CalendarSourceId == row.CalendarSourceId && e.RecurringEventId == row.RecurringEventId && e.IsPrivate,
            cancellationToken));

    /// <summary>Adds an occurrence to the cache, without saving.</summary>
    public static EventInstance AddEvent(this WheelhouseDbContext db, CalendarSource source, GoogleEvent stored)
    {
        var row = new EventInstance { Id = Guid.CreateVersion7(), FamilyId = source.FamilyId, CalendarSourceId = source.Id, GoogleEventId = stored.Id, Title = "" };
        CalendarSync.CopyTo(row, stored);
        db.EventInstances.Add(row);
        return row;
    }

    /// <summary>Ends cached occurrences of a series at <paramref name="day"/>, as Google ends them, with the rule it now has.</summary>
    public static void EndSeries(this WheelhouseDbContext db, IEnumerable<EventInstance> rows, DateOnly day, string rule, TimeZoneInfo zone)
    {
        foreach (var occurrence in rows)
        {
            if (EventSeries.DayOf(occurrence, zone) >= day)
            {
                db.EventInstances.Remove(occurrence);
            }
            else
            {
                occurrence.Recurrence = rule;
            }
        }
    }

    /// <summary>Puts the cached occurrences of <paramref name="row"/>'s series in another calendar.</summary>
    public static async Task MoveSeriesAsync(this WheelhouseDbContext db, EventInstance row, CalendarSource to, CancellationToken cancellationToken)
    {
        foreach (var occurrence in await db.SeriesOfAsync(row, cancellationToken))
        {
            occurrence.CalendarSourceId = to.Id;
        }
    }

    /// <summary>
    /// Saves a change that another screen's save or a sync may have overtaken. A row they already
    /// deleted stays deleted (<see cref="IsGone"/>), and a row they cached first for the same Google
    /// event gives way to this one.
    /// </summary>
    public static async Task SaveEventsAsync(this WheelhouseDbContext db, CancellationToken cancellationToken)
    {
        for (var left = 5; ; left--)
        {
            try
            {
                await db.SaveChangesAsync(cancellationToken);
                return;
            }
            catch (DbUpdateConcurrencyException exception) when (left > 0 && exception.Entries.All(e => e.Entity is EventInstance))
            {
                // PostgreSQL names one missing row a try, and a whole series can be gone, so all of them are looked up.
                var changing = db.ChangeTracker.Entries<EventInstance>().Where(e => e.State is EntityState.Modified or EntityState.Deleted).ToList();
                var ids = changing.Select(e => e.Entity.Id).ToList();
                var there = (await db.EventInstances.Where(e => ids.Contains(e.Id)).Select(e => e.Id).ToListAsync(cancellationToken)).ToHashSet();
                foreach (var entry in changing.Where(e => !there.Contains(e.Entity.Id)))
                {
                    entry.State = EntityState.Detached;
                }
            }
            catch (DbUpdateException exception) when (left > 0 && exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                var ours = db.ChangeTracker.Entries<EventInstance>().Where(e => e.State is EntityState.Added or EntityState.Modified).Select(e => e.Entity).ToList();
                var removed = 0;
                foreach (var row in ours)
                {
                    removed += await db.EventInstances
                        .Where(e => e.CalendarSourceId == row.CalendarSourceId && e.GoogleEventId == row.GoogleEventId && e.Id != row.Id)
                        .ExecuteDeleteAsync(cancellationToken);
                }

                if (removed == 0)
                {
                    throw;
                }
            }
        }
    }

    /// <summary>Whether <see cref="SaveEventsAsync"/> found the row already deleted by another save.</summary>
    public static bool IsGone(this WheelhouseDbContext db, EventInstance row) => db.Entry(row).State == EntityState.Detached;
}
