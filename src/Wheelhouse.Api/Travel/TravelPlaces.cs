using System.Text.RegularExpressions;

namespace Wheelhouse.Api.Travel;

/// <summary>
/// Which places of events are somewhere to drive to. Home, a link and an online meeting are not, so
/// they are never sent to Google's routes (each ask spends one of the day's routes, and "Home" could
/// come back as a drive to a business of that name). The web app's <c>core/places.ts</c> keeps the
/// same rule for the weather notes, so both agree on what is outdoors.
/// </summary>
public static partial class TravelPlaces
{
    public static bool IsSomewhereToGo(string? place)
    {
        if (string.IsNullOrWhiteSpace(place))
        {
            return false;
        }

        var name = place.Trim();
        return !Home().IsMatch(name) && !Link().IsMatch(name) && !Online().IsMatch(name);
    }

    // "Home", "At home", "Home office", or one of those with a note after a separator ("Home / Meet",
    // "Home (garage)"), never a business or place whose name only starts with the word: Home Depot.
    [GeneratedRegex(@"^(at\s+)?home(\s+office)?\s*([/,·(\-–—].*)?$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Home();

    [GeneratedRegex(@"://|^www\.", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Link();

    [GeneratedRegex(@"\b(zoom|meet|google meet|microsoft teams|teams meeting|webex|facetime|skype|online|virtual)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Online();
}
