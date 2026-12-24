# Product principles

What Wheelhouse is for and how to settle an argument about it. The features are in the [README](../README.md); the reasons behind the larger choices are in [adr/](adr/).

## Who it is for

- **A family at home.** They glance at a wall display in the kitchen many times a day, and change things from it or from their phones.
- **The parent who runs it.** They already keep the family's events in Google Calendar, and want nothing new to maintain.
- **A visitor to the public demo.** They have a minute, no account, and should be able to try everything.

## What it promises

- **What the screen shows is true, or it says so.** An edit shows at once, but the screen keeps confirmed events and pending edits apart, undoes only the edit that failed, and says when it is offline, out of date or behind Google.
- **Nothing a person typed or saved is lost or doubled.** A failed save keeps the draft, a retried create cannot make a second event, and a change made elsewhere first is shown rather than overwritten.
- **Every screen agrees within seconds.** A change on one appears on the others by itself. One made in Google's own apps arrives within two minutes.
- **A private event stays private.** A paired wall shows only that someone is busy.

## Principles

1. **The calendar comes first.** A change that crowds the calendar, or slows the first look at it, has to earn that. The [performance budget](performance-budget.md) holds the speed.
2. **Google Calendar is the source of truth.** Wheelhouse is a better screen for the calendar a family already has, never a second copy of it. A family can stop using Wheelhouse and lose no events ([ADR 0001](adr/0001-google-calendar-is-the-source-of-truth.md)).
3. **The wall is for looking and quick edits; the phone is for setting up.** Members, calendars, looks, reminders and pairing live in the phone's Settings. The wall has no settings.
4. **A feature is done on both.** It ships with the wall and a phone screen, and with demo data that shows it.
5. **AI suggests, a person saves.** The model fills in a draft or answers a question from data the server checked. It never changes the calendar, and a family's instance leaves it off until they choose it ([ADR 0014](adr/0014-ai-features-with-a-budget.md)).
6. **The demo is the real app.** Each visitor gets a private copy of a fictional family with no sign-in, and it never touches a real account ([ADR 0004](adr/0004-demo-copies-that-expire.md)).
7. **Small enough for one person to run.** One small server, no paid service that can run up a bill, and releases, backups and alerts that need no attention on a good day.

## What it will not do

- Chores, to-do lists, groceries, meals and recipes, until a new decision brings one back ([calendar-only scope](calendar-only-scope.md)).
- Keep events that Google does not have, or replace Google Calendar's own apps.
- Give children accounts, or guess who is standing at the wall.
- Send a family's calendar anywhere the [threat model](security.md) does not name.
