# Design principles

How Wheelhouse should look and behave, and where each rule lives. The details a change needs are under Look and feel, Motion and Themes in the [architecture notes](architecture-notes.md); the live reference is the app's own `/design` page, which shows every token, icon and shared control in any look.

## Principles

1. **Readable across a kitchen.** On the wall, the time, today and who is busy come first and largest. Nothing important depends on hovering or on small type.
2. **Color means a person.** Each member keeps one color on every screen and in every theme. Color is never the only sign: a picture, initial or name goes with it.
3. **Two layouts, one app.** The wall, desktop and phone share controls, words and behavior, and differ in size and arrangement. Touch targets are at least 56 px on the wall and 44 px on the phone.
4. **Tokens, never raw values.** Colors, type, space, corners, borders, shadows, icon sizes and motion come from `web/src/styles.css`. Pick the nearest step before adding one.
5. **A theme changes the look, not the layout.** Daylight, Groovy, Classic and Bold, each light and dark, set token values only. A change has to work in all eight looks.
6. **Details before editing.** Tapping an event shows it; editing is a second, deliberate step. Closing an editor with something typed in it asks first.
7. **Answer at once, then stay calm.** Controls respond to the press and edits show immediately. Loading shapes wait a moment before they appear, so a quick read never flashes. Problems are quiet pills or banners with one action, and the last good calendar stays on screen.
8. **Motion explains where something came from.** A panel arrives from its edge and a new week slides in from its side. With reduced motion things fade and nothing travels.
9. **Everyone can use it.** WCAG 2.2 AA in every look, a visible focus ring, full keyboard use, and dialogs that hold focus and hand it back.
10. **Plain words.** Say what happened and what to do next, such as "Can't save right now. Try again in a moment." No codes and no jargon.

## Where it lives, and what checks it

| Part | Source | Check |
| --- | --- | --- |
| Tokens, themes, shared classes | `web/src/styles.css` | `web/src/app/core/contrast.spec.ts` (every look, every member color) |
| Icons | `web/src/app/shared/icon.ts`; weather in `weather-icon.ts` | `web/src/app/design/design-system.spec.ts` |
| Hover and press | the interaction rules at the end of `styles.css` | `web/e2e/interaction.spec.mjs` |
| Motion | the `--motion-*` and `--ease-*` tokens | `web/e2e/motion.spec.mjs` |
| Accessibility and keyboard | every screen | `web/e2e/accessibility.spec.mjs` |
| The look of each screen | `web/e2e-visual/screens/` | `npm run test:visual`, in `web/` |

A new token, icon or shared control goes on `/design`. A new screen joins the accessibility and screenshot checks, and a visual change updates its pictures in the same pull request.
