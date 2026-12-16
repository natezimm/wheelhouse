// jsdom 31.3 added window.matchMedia, which answers as a 1024 px wide window.
// The specs are written for a phone unless they stub a desktop themselves
// ("in a desktop browser"), so every spec starts with a phone-sized answer:
// no media query matches.
window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;
