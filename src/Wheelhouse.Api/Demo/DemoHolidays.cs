namespace Wheelhouse.Api.Demo;

/// <summary>
/// The days a United States holidays calendar in Google marks, worked out for any year, so the demo
/// can show the read-only holidays layer a real family gets by choosing Google's own holidays calendar
/// in Settings. Federal holidays plus the days families plan around (Mother's Day, Halloween, the eves).
/// </summary>
public static class DemoHolidays
{
    /// <summary>The holidays on or after <paramref name="from"/> and before <paramref name="toExclusive"/>, in date order.</summary>
    public static IReadOnlyList<(DateOnly Date, string Name)> Between(DateOnly from, DateOnly toExclusive) =>
        [.. Enumerable.Range(from.Year, toExclusive.Year - from.Year + 1)
            .SelectMany(InYear)
            .Where(h => h.Date >= from && h.Date < toExclusive)
            .OrderBy(h => h.Date)];

    public static IEnumerable<(DateOnly Date, string Name)> InYear(int year)
    {
        yield return (new(year, 1, 1), "New Year's Day");
        yield return (Nth(year, 1, DayOfWeek.Monday, 3), "Martin Luther King Jr. Day");
        yield return (new(year, 2, 14), "Valentine's Day");
        yield return (Nth(year, 2, DayOfWeek.Monday, 3), "Presidents' Day");
        yield return (Easter(year), "Easter Sunday");
        yield return (Nth(year, 5, DayOfWeek.Sunday, 2), "Mother's Day");
        yield return (Last(year, 5, DayOfWeek.Monday), "Memorial Day");
        yield return (Nth(year, 6, DayOfWeek.Sunday, 3), "Father's Day");
        yield return (new(year, 6, 19), "Juneteenth");
        yield return (new(year, 7, 4), "Independence Day");
        yield return (Nth(year, 9, DayOfWeek.Monday, 1), "Labor Day");
        yield return (Nth(year, 10, DayOfWeek.Monday, 2), "Indigenous Peoples' Day");
        yield return (new(year, 10, 31), "Halloween");
        yield return (new(year, 11, 11), "Veterans Day");
        yield return (Nth(year, 11, DayOfWeek.Thursday, 4), "Thanksgiving Day");
        yield return (new(year, 12, 24), "Christmas Eve");
        yield return (new(year, 12, 25), "Christmas Day");
        yield return (new(year, 12, 31), "New Year's Eve");
    }

    /// <summary>The <paramref name="n"/>th <paramref name="weekday"/> of a month.</summary>
    private static DateOnly Nth(int year, int month, DayOfWeek weekday, int n)
    {
        var first = new DateOnly(year, month, 1);
        return first.AddDays(((int)weekday - (int)first.DayOfWeek + 7) % 7 + 7 * (n - 1));
    }

    /// <summary>The last <paramref name="weekday"/> of a month.</summary>
    private static DateOnly Last(int year, int month, DayOfWeek weekday)
    {
        var last = new DateOnly(year, month, DateTime.DaysInMonth(year, month));
        return last.AddDays(-(((int)last.DayOfWeek - (int)weekday + 7) % 7));
    }

    /// <summary>Western Easter, by the anonymous Gregorian algorithm.</summary>
    private static DateOnly Easter(int year)
    {
        int a = year % 19, b = year / 100, c = year % 100, d = b / 4, e = b % 4;
        int f = (b + 8) / 25, g = (b - f + 1) / 3, h = (19 * a + b - d - g + 15) % 30;
        int i = c / 4, k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
        int m = (a + 11 * h + 22 * l) / 451;
        int month = (h + l - 7 * m + 114) / 31, day = (h + l - 7 * m + 114) % 31 + 1;
        return new DateOnly(year, month, day);
    }
}
