import { isSomewhereToGo } from './places';

describe('isSomewhereToGo', () => {
  it('takes a real place, ones whose names start with Home included', () => {
    for (const place of ['Memorial Park Field 2', 'Homestead Farm', 'Home Depot, 123 Main St', 'Home Park Stadium', 'Riverside Rec Center, Teams Room']) {
      expect(isSomewhereToGo(place), place).toBe(true);
    }
  });

  it('leaves out home, links and online meetings, as the API does', () => {
    for (const place of ['Home', 'home office', 'Home office / Meet', 'At home', 'Home (garage)', 'https://zoom.us/j/1', 'Zoom', 'Google Meet', 'meet.google.com/abc', 'Microsoft Teams Meeting', 'www.example.com', 'Webex', 'Online', 'Virtual', '  ', null, undefined]) {
      expect(isSomewhereToGo(place), String(place)).toBe(false);
    }
  });
});
