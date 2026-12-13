/** "Home", "At home", "Home office", or one with a note after a separator; never Home Depot. */
const HOME = /^(at\s+)?home(\s+office)?\s*([/,·(\-–—].*)?$/i;
const LINK = /:\/\/|^www\./i;
const ONLINE = /\b(zoom|meet|google meet|microsoft teams|teams meeting|webex|facetime|skype|online|virtual)\b/i;

/**
 * Whether an event's place is somewhere to go: not Home, a link or an online meeting. Only those
 * count as outdoors for the weather notes, and only those are asked when to leave for. The API's
 * `Travel/TravelPlaces.cs` keeps the same rule.
 */
export function isSomewhereToGo(place: string | null | undefined): boolean {
  const name = place?.trim();
  return !!name && !HOME.test(name) && !LINK.test(name) && !ONLINE.test(name);
}
