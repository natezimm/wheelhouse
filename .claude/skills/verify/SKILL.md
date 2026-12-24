---
name: verify
description: "Check a change to Wheelhouse by running the whole app and trying to break it on the wall and the phone. Use before shipping any change to what the app does, but not for docs or tests alone."
user-invocable: true
---

Run everything from the repository root.

1. Build and start: `docker compose up --build -d`, then open http://localhost:8080. It is up when `/health` answers `Healthy`. If an image will not build (some cloud sandboxes block Alpine's package host), run it from source instead: `docker compose up db -d --wait`, `dotnet run --project src/Wheelhouse.Api` and, in `web/`, `npm ci && npm start`, then use http://localhost:4200.
2. Open `/wall` at 1920 × 1080 and `/` at 390 × 844 in the same browser, so both show the same demo family. Use the change on each, look at a screenshot of each, and watch for page errors and failed requests. `/api/weather` may answer 503 without internet access.
3. Try to break the change with whichever of these can reach it:
   - a 200-character title with an emoji and `<b>` in it
   - Escape or Cancel halfway through an edit, then open it again
   - Save pressed twice, which must make one event
   - offline during a save, which must keep the draft and offer Check save
   - a change on the phone, which must reach the wall within a few seconds, and the other way round
   - an all-day event, one that crosses midnight, and a repeating one changed as This event and as All events
   - a private event, which a paired wall shows only as Busy; the demo has one (to pair, open `/wall` in a second browser profile, tap Pair with a phone, and type its code at `/settings/displays/pair` in the first)
   - for a screen: another theme, Night mode, and the keyboard alone
4. Run the saved checks against it: in `web/`, `STACK_URL=http://localhost:8080 npx playwright test -c playwright.stack.config.mjs` (port 4200 from source). Set `CHROMIUM_PATH` to an installed Chromium if Playwright's own is missing.
5. Stop what you started. `docker compose down` keeps the database.
6. Say what you ran and what it showed, with the screenshots. If it didn't build or start, give the error.
