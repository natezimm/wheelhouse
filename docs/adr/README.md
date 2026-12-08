# Architecture decision records

Short records of the choices that shape Wheelhouse: the context at the time, what was decided, and what it costs. A new record gets the next number; a record that no longer holds is marked superseded rather than deleted.

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-google-calendar-is-the-source-of-truth.md) | Google Calendar is the source of truth, with a local cache | Accepted |
| [0002](0002-family-scoping-in-the-db-context.md) | Family scoping by query filter in the DbContext | Accepted |
| [0003](0003-per-family-change-numbers.md) | Per-family change numbers drive live updates | Accepted |
| [0004](0004-demo-copies-that-expire.md) | The public demo gives each visitor a copy that expires | Accepted |
| [0005](0005-calendar-first-scope-keeps-legacy-tables.md) | Calendar-first scope keeps the legacy tables | Accepted |
| [0006](0006-reminders-by-web-push.md) | Reminders by Web Push, with no third-party service | Accepted |
| [0007](0007-event-reminder-time-in-googles-field.md) | An event's own reminder time lives in Google's reminders field | Accepted |
| [0008](0008-the-cache-is-disposable.md) | Google is the source of truth; the cache is disposable, and sync survives Google failing | Accepted |
| [0009](0009-nightly-dumps-to-an-add-only-bucket.md) | Nightly dumps to a bucket the server can only add to | Accepted |
| [0010](0010-alerts-from-cloud-monitoring-uptime-checks.md) | Alerts come from Cloud Monitoring uptime checks of `/health` | Accepted |
| [0011](0011-performance-budget-in-ci.md) | A performance budget in CI: sizes held tightly, time loosely | Accepted |
| [0012](0012-threat-model-and-security-tradeoffs.md) | A written threat model, and the security tradeoffs it accepts | Accepted |
| [0013](0013-opentelemetry-without-a-collector.md) | OpenTelemetry, sent straight to a free hosted backend | Accepted |
| [0014](0014-ai-features-with-a-budget.md) | AI features through Microsoft.Extensions.AI, behind a budget that cannot overspend | Accepted |
| [0015](0015-sign-in-to-anthropic-without-a-key.md) | Sign in to Anthropic without a key, by workload identity federation | Accepted |
| [0016](0016-travel-times-from-google-routes-without-a-key.md) | Travel times from Google's Routes API, signed in as the server, from the weather place | Accepted |
