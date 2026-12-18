# Calendar-only scope and data retention

**Status:** calendar-first simplification, October 2026.

## Active capabilities

- Phone Today and Calendar, wall Day/Week/Month, family/member and display settings.
- The Google Calendar connection, adding, changing and deleting events, optimistic writes, calendar SignalR, reconnecting, sync and weather.
- Separate fictional demo copies with calendar data only, dated relative to the day each is made.

## Deferred backlog

- Chores, recurring chores and to-dos.
- Named shared lists and grocery shopping.
- Meal planning, saved recipes, and meals-to-groceries.

The earlier feature specifications and the historical roadmap stay in [archive/](archive/) for future design decisions. Nothing in them is a shipped feature.

## Retired now

- Remove all phone and wall routes, buttons, pages, stores, and unit/browser tests specific to deferred features.
- Remove old household REST handlers, household SignalR endpoints/background polling, related client startup, and cross-cutting disconnect/publish hooks.
- Remove deferred-feature demo data and avoid creating grocery lists automatically for new families.
- Update smoke checks to require the calendar rather than obsolete sections.

## Non-destructive migration policy

Existing PostgreSQL records **must not be deleted**. Keep the historical EF Core entities, DbSets, navigation properties, tracking metadata, model snapshot and every migration for now. They keep the runtime model matching the deployed schema, and demo-copy cleanup still cascades through them. Keeping these definitions does not make the deferred features usable. Do **not** scaffold or apply a migration that drops a table in this scope. A future data-retention plan can decide whether to archive or export the unused tables and then remove them.

## Next

Follow the Skylight-inspired [calendar redesign plan](archive/calendar-redesign-plan.md) separately: a wall that opens on Week, Day, Week and Month switching, a phone agenda that fits every width, and event details before editing. Keep schema cleanup out of that visual PR.
