# AGENTS.md

Guidance for coding agents working in this repository. The README covers what Wheelhouse is and how to run it; this file covers what you need to change it safely. [docs/architecture.md](docs/architecture.md) draws the same architecture for people, and [docs/adr/](docs/adr/) records why the main choices were made: when a change alters one of those, update the diagram or add a decision record in the same pull request. Finished and deferred plans live in [docs/archive/](docs/archive/). [docs/security.md](docs/security.md) is the threat model: a change that opens a way in (an open endpoint, a new secret, a new outside service or kind of sign-in) updates it in the same pull request.

## Start here

**Write a contract before you change anything.** Put it in your first reply, and in `PROGRESS.md` for work that will span sessions:

- **Goal:** the outcome, in one sentence.
- **Inputs:** the files, issue or data you start from.
- **Output:** what will change: files, behavior, a pull request.
- **Constraints:** the rules below and anything the request rules out.
- **done_when:** the command whose result proves the work, such as a named test that fails now and will pass.

**Prove it with a check.**

1. Write a test that fails on the current code, run it, and show the failure. For docs-only work, done_when is the check that covers the files (`python3 scripts/check_agent_rules.py`).
2. Make the change.
3. Run the full suite: `dotnet test` (Docker must be running) and `npm test -- --watch=false` in `web/`, plus `npm run build && npm run test:e2e` there when the change reaches a screen.
4. When the change reaches what the app does, run the [verify skill](.claude/skills/verify/SKILL.md): start the app and try to break the change on the wall and the phone.
5. Run `/code-review` on the diff, or your tool's own review, and fix or answer its findings before marking the pull request ready.
6. Report every check you ran and its result. For anything still failing, give the expected result, the actual result and the output, and name any check you did not run.

Stop after three attempts at the same failure, or as soon as an attempt gives the same result as the one before, and report what you tried instead of trying again. Never edit, skip or loosen the test that grades a fix to make it pass; if that test is wrong, stop and say why. "Should pass now" is not done: done_when passing in this session is.

**Where things live**

- Commands: the table under [Commands](#commands).
- Principles: [docs/product.md](docs/product.md) (who it is for, what it will not do), [docs/design.md](docs/design.md) (look and interaction) and [docs/security.md](docs/security.md) (threat model, and what not to harden).
- Design: [docs/architecture.md](docs/architecture.md) (diagrams), [docs/architecture-notes.md](docs/architecture-notes.md) (each feature in detail) and [docs/adr/](docs/adr/) (why).
- Code: `src/Wheelhouse.Api/` (minimal APIs in feature folders), `web/src/app/` (one Angular app: `wall/`, `home/`, `shared/`, `core/` stores).
- Tests: `tests/Wheelhouse.Api.Tests` (real PostgreSQL through Testcontainers), `web/src/**/*.spec.ts`, `web/e2e/` (wall and phone), `web/e2e-visual/` (screenshots).
- Checking a change in the running app: [.claude/skills/verify/SKILL.md](.claude/skills/verify/SKILL.md).
- Operating it: [docs/runbook.md](docs/runbook.md), [deploy/](deploy/).

**Rules a check enforces.** When a rule keeps being broken, add a check (a test, a lint rule, a hook, a CI step) rather than another line of prose.

- Branch names never start with `claude`, nothing is pushed straight to `main`, and nothing is force-pushed (`--force-with-lease` on your own unmerged branch is fine). `.claude/hooks/branch_guard.py` stops those commands in Claude Code, and `agent-rules.yml` fails a pull request from such a branch.
- Docs never name a server: no IP addresses (examples use 192.0.2.0/24, 198.51.100.0/24 or 203.0.113.0/24), home folder paths, SSH user names or private instance names. `scripts/check_agent_rules.py`, run by `agent-rules.yml`, checks every tracked Markdown file, and every tracked file for the terms in the `AGENT_RULES_FORBIDDEN` repository variable. Run it before pushing.
- `.claude/settings.json` keeps Claude Code from reading `.env` files.
- Commits and pull requests carry no AI attribution: no `Co-Authored-By` or session-link lines and no "Generated with" footers. `.claude/settings.json` (`attribution`) and `.codex/config.toml` (`commit_attribution`) turn them off; Gemini CLI has no such setting, so `.gemini/settings.json` points it at this file and this rule.
- Family-owned tables have a query filter, legacy household types stay in the database mapping, and only the listed clients use `HttpClient`: `tests/Wheelhouse.Api.Tests/ArchitectureTests.cs`.
- The list of endpoints open without signing in: `tests/Wheelhouse.Api.Tests/AccessTests.cs`.

**`PROGRESS.md`** (git-ignored) carries long work between sessions: the contract, what is done, decisions, dead ends and the next step. Read it first if it exists, and delete it once the work merges.

## Commands

Run these from the repository root unless a line says otherwise. Use Node 26 LTS: `.nvmrc` drives local selection and CI, `web/package.json` declares `26.x`, and `web/Dockerfile` uses Node 26. Keep them aligned. The backend uses .NET 11/C# 15. EF Core and its PostgreSQL provider are pinned to matching 11 release candidates until the stable provider is available; keep `dotnet-ef` aligned.

| Task | Command |
| --- | --- |
| Build the API and tests | `dotnet build` |
| API tests (Docker must be running) | `dotnet test` |
| One API test class | `dotnet test --filter "FullyQualifiedName~FamilyTests"` |
| One API test | `dotnet test --filter "DisplayName~A_family_sees_only_its_own_rows"` |
| Web tests, in `web/` | `npm test -- --watch=false` |
| One web spec file, in `web/` | `npm test -- --watch=false --include src/app/core/family.spec.ts` |
| Web tests by name, in `web/` | `npm test -- --watch=false --filter "is private"` |
| Web production build, in `web/` | `npm run build` |
| Wall/phone browser checks, in `web/` (build first) | `npm run test:e2e` |
| Screenshot checks, in `web/` (build first, Docker running) | `npm run test:visual`; after a change you meant, `npm run test:visual:update` and commit the new pictures |
| Whole app at http://localhost:8080 | `docker compose up --build -d` |
| Load budget against the running app (see `docs/performance-budget.md`) | `LOAD_URL=http://127.0.0.1:8080 node web/perf/load-budget.mjs` |
| Edit, drag and series checks against the running app, in `web/` | `npx playwright test -c playwright.stack.config.mjs` (`STACK_URL` for another address) |
| Database only, for running from source | `docker compose up db -d` |
| API from source, port 5080 | `dotnet run --project src/Wheelhouse.Api` |
| Web dev server, port 4200, in `web/` | `npm start` |
| Coverage floor, after `dotnet test --collect "XPlat Code Coverage" --results-directory artifacts/coverage` | `python3 scripts/coverage-floor.py artifacts/coverage/*/coverage.cobertura.xml Wheelhouse.Api=0.94` |
| Live Google check (needs a test account's secrets, see `docs/live-google-check.md`) | `dotnet test --filter "Category=LiveGoogle"` |
| AI evaluation against the real model (needs `AI_EVAL_ANTHROPIC_KEY` locally, or GitHub's federation variables, see `docs/ai-eval.md`) | `dotnet test --filter "Category=AiEval"` |
| New migration | `dotnet tool restore`, then `dotnet ef migrations add <Name> --project src/Wheelhouse.Api --output-dir Data/Migrations` |

The Playwright browser checks use stubbed API responses to hold and reject writes at wall and phone sizes; they verify immediate rendering, draft preservation and uncertain-response reconciliation. `e2e/accessibility.spec.mjs` runs axe (WCAG 2.2 AA and its best practices) over the wall, a desktop window and a phone, their dialogs and the demo welcome, in every look light and dark, and walks the wall by keyboard: tab order, a visible ring on every stop, dialogs holding focus and handing it back. A new screen or dialog belongs in it. On CI a failed browser check (here and in `web/e2e-stack`) runs once more with a trace, and one that passes on that retry is named as flaky in the job summary and a warning (`e2e/flaky-summary.mjs`): fix it rather than lean on the retry. The screenshot checks never retry. CI installs Chromium and, when a check fails, keeps its screenshots and traces for three days in `calendar-browser-checks`. Install the browser locally with `npx playwright install chromium` before running these checks. `e2e-visual/screens.spec.mjs` photographs the wall, a desktop window and a phone (Week, Day and Month, plus the main panels) in every look and compares them with `e2e-visual/screens/`, so an accidental change to spacing, color or type fails CI's `screens` job, whose `screen-differences` artifact shows the expected, actual and difference pictures. It runs in Playwright's own Linux image (`e2e-visual/run.sh`), locally as in CI, because type renders differently on every system, and it draws the real web fonts from copies in `e2e-visual/fonts/` (`node e2e-visual/fetch-fonts.mjs` refreshes them when a theme's fonts change). A visual change updates its pictures in the same pull request, so the review shows the before and after. A new screen or look belongs in it.

The `stack` CI job builds the whole app with `docker compose`, runs `deploy/smoke.mjs` against the demo, holds a phone's first visit to the load budget (`web/perf/load-budget.mjs`, [performance budget](docs/performance-budget.md); the production build's size budgets in `web/angular.json` are the other half), runs `web/e2e-stack` (add, reload and delete; drag on the wall; renaming a whole series) against the real API and database, then restarts the API as a family instance and smoke checks that it shows nothing signed out. Last it backs up the stack's database and keys in the nightly layout and runs `deploy/restore-drill.sh` on that backup. Each browser in those checks gets its own demo copy.

`security.yml` runs CodeQL (C#, TypeScript and the workflows), a Grype scan of both images, GitHub's dependency review on pull requests and an audit of NuGet and shipped npm packages for high or critical advisories, on pull requests, `main` and every Monday; a release does not wait on it. Actions are pinned to commit SHAs with their version in a comment; release images carry an SBOM, provenance and a signed attestation ([security](docs/security.md#delivery-and-dependencies)). Locally, `dotnet list package --vulnerable --include-transitive` and, in `web/`, `npm audit --omit=dev` do the audit's part.

There is no linter. Prettier settings live in `web/.prettierrc` but are not enforced, and some files do not match them, so do not reformat files you are not otherwise changing.

CI's `api` job fails when the API tests' line coverage of `Wheelhouse.Api` falls under its floor (`scripts/coverage-floor.py`, table in the job summary). `ArchitectureTests` holds rules the compiler cannot: every table with a family id is `IFamilyOwned` and has a query filter, the legacy household types stay inside the database mapping, and only `GoogleCalendarApi`, `OpenMeteo`, `WebPush`, `GoogleIdentityToken` and `GoogleRoutes` use `HttpClient`. There is no mutation testing here: nearly every test needs the shared PostgreSQL container, which makes a run per mutant too slow to be useful.

The API tests start their own PostgreSQL with Testcontainers. They never use the Compose database. `LiveGoogleTests` are the exception that calls Google: they skip unless the `LIVE_GOOGLE_*` variables are set, and are run by hand against a test account's calendar (no CI workflow, see `docs/live-google-check.md`). When the Google client learns something new, add it there as well as to `FakeGoogle`. Before a calendar release, run the manual [parity checklist](docs/calendar-parity-checklist.md).

## Architecture

[docs/architecture-notes.md](docs/architecture-notes.md) describes each part in the detail a change needs; read the paragraphs for the area you are changing before you start. It covers, in order: PostgreSQL; One web app, two layouts; API by feature; Instance mode; Family scoping; Authorization; Calendar; Google connection; Weather; Travel times; Reminders; AI features; Observability; Client errors; Startup; Configuration is read late; Deploy; Look and feel; Motion; Themes; Calendar change numbers; Calendar live notifications; Calendar client recovery; Optimistic calendar edits; Uncertain saves and create retries; Unsaved drafts; Calendar recovery controls.

## Project rules

**Calendar-first release scope.** Chores, shared to-do lists, groceries, meals and recipes are deferred. Do not reintroduce their routes, endpoints, services, SignalR transport, demo fixtures, or tests without an explicit new feature decision. Their old design docs and [household roadmap](docs/archive/household-roadmap.md) are historical/future planning references, **not active implementation specifications**. See [calendar-only scope](docs/calendar-only-scope.md).

**Legacy data only.** `Chore`, `ChorePlan`, `ChoreCompletion`, `HouseholdList`, `ListItem`, `GroceryCategory`, `MealSlot`, `MealCommand`, `Recipe`, `GroceryBatch`, and `GroceryContribution` remain as EF persistence shapes only. Existing migrations, the model snapshot, relationships, revision columns and DB records must not be dropped or altered as collateral during calendar work. They are not live features; avoid adding behavior to those types. A dedicated future archival/data-deletion decision is required before removal of their mapping.

- **This repository will be made public.** Never commit a real family's names, email addresses, the family instance's domain, or anything from a server's `.env`. Demo data is fictional and stays that way.
- **The model never writes.** An AI feature returns a draft for an editor or read-only data. It gets no tool that changes anything, and every time, date, person or event it outputs is checked in C# before a screen shows it. A prompt change re-runs the AI evaluation.
- **Every feature ships with its demo seed data** (built in `Demo/DemoFamily`) and a minimal phone screen alongside the wall view.
- **Touch targets** are at least 56 px on the wall and 44 px on the phone.
- **Confirmed state and pending intent stay separate.** `CalendarStore` renders optimistic overlays over its last confirmed snapshot. Live reads preserve them; definite failures remove only the refused operation, and successes retain their overlay until a snapshot started after acceptance replaces it. `FamilyStore` still changes only after server acceptance.
- **API tests run against real PostgreSQL** through `ApiFactory`. The `api` collection shares one container. `DemoVisitorAsync()` gives a client signed in as a parent of its own fresh copy of the demo family, which is how a test acts as a parent without touching another test's data. `DbContextFor(familyId)` reads and writes as a given family. Each test must pass when run alone.
- **Changes reach `main` through pull requests.** CI runs on pull requests and on `main`, and must pass before a pull request merges; a release tests its tag before publishing.
