# 0016. Travel times from Google's Routes API, signed in as the server, from the weather place

**Status:** Accepted, December 2026

## Context

A family wants to know when to leave for an event with a place: practice at the park, the dentist. Working that out needs a routing service, which is the first outside service that learns where the family is going. Three were weighed: Google's Routes API (traffic-aware routes are billed as Compute Routes Pro, 5,000 a month free, then $10 per 1,000), Mapbox Directions (live traffic, 100,000 a month free, needs a key) and OpenRouteService (open data, no traffic, 2,000 a day, needs a key, no commercial use). Wheelhouse had just removed its last stored secret by signing in to Anthropic as the VM ([ADR 0015](0015-sign-in-to-anthropic-without-a-key.md)), and the family's events already live in Google Calendar, places included.

## Decision

- **Google's Routes API**, driving, traffic-aware, asking only for `routes.duration` (the cheapest tier). Chosen by Nathan, 2026-12-06.
- **Signed in as the VM's service account.** `GoogleRoutes` asks the Compute Engine metadata server (`169.254.169.254`) for an access token and the project id, keeps the token until a minute before it runs out, and bills the call to the VM's own project (`X-Goog-User-Project`). No key in `.env`, the backups or GitHub.
- **From the weather place, not a home address.** The trip starts at the family's place as Settings already keeps it, rounded to two decimal places (about a kilometre), so nothing new about the family is stored and Google learns no more than Open-Meteo does. The cost is a minute or two of error, which rounding Leave by down to five minutes covers.
- **To the event's place as typed**, which Google Calendar already holds, so Google learns nothing about the destination it did not have.
- **Only when it is worth asking:** a timed event with a place, still to come and within seven days, one screen at a time (details, the glance's next event). Answers are shared for 30 minutes per place and half hour of departure, a failure is remembered for two minutes, and the instance asks at most `Travel:DailyRoutes` (160) a UTC day, at most 4,960 in a 31-day month, inside Pro's free 5,000.
- **Off on a family instance until chosen** (`WHEELHOUSE_TRAVEL_ENABLED`), with the endpoint answering 404 and the screens asking nothing more. The demo never calls Google: it makes up a steady 8 to 35 minutes from each place's name.
- **A display learns nothing new.** A private event's place never reaches a paired display, so neither does a travel time worked out from it.

## Consequences

- Leave by appears in event details and on the wall's glance for the next event with a place.
- Turning it on needs the Routes API enabled in the VM's project, the VM's access scopes to include `cloud-platform`, and the service account allowed to use the project's services (deploy/README.md, "Travel times").
- `GoogleRoutes` is a fifth class allowed to use `HttpClient` (`ArchitectureTests`).
- Anything that can run code on the VM can ask the metadata server for the same token, as with ADR 0015.
- The daily cap is kept in memory, so a restart resets it; that can at most double a day's routes, still inside the free allowance.
- A home address, transit or walking times, and a reminder at Leave by are left for later.
