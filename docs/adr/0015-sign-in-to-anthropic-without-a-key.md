# 0015. Sign in to Anthropic without a key, by workload identity federation

**Status:** Accepted, December 2026

## Context

The AI features ([ADR 0014](0014-ai-features-with-a-budget.md)) first signed in to Anthropic with an API key in each instance's `.env`, and the AI evaluation with a key in a GitHub secret. A key is a long-lived secret: it sits in `.env`, in every nightly backup of it, and in GitHub, and anyone who copies it from any of those can spend the account's credit until someone notices and deletes it. The prepaid balance with auto-reload off limits the damage, but it does not stop the leak.

Both places Wheelhouse calls Anthropic from already have an identity of their own: the VM runs as a Google service account, and a GitHub Actions job can ask GitHub for a signed token naming the repository, workflow and branch. Anthropic accepts those tokens through workload identity federation, and the C# SDK does the exchange itself (`WorkloadIdentityCredentials` with an `IIdentityTokenProvider`).

## Decision

- **The API signs in as the VM's Google service account** when federation is configured (`Ai:Federation:RuleId` and `OrganizationId`). `GoogleIdentityToken` asks the Compute Engine metadata server, at its fixed address `169.254.169.254` since a container's DNS may not know `metadata.google.internal`, for an identity token with the audience `https://api.anthropic.com` and `format=full`, so it carries the account's email. The SDK swaps it for an Anthropic access token that lasts minutes and asks for a fresh Google token before that expires, so there is no timer or token file to keep. The rule in the Claude Console matches the account's numeric id and email, never a subject prefix.
- **The evaluation signs in as its GitHub job.** `ai-eval.yml` has `id-token: write`, and `AiEvalSignIn` asks GitHub for a new token at each exchange, since GitHub's tokens last five minutes and may be exchanged only once. The rule trusts only this repository's AI evaluation workflow started by hand. Its ids are repository variables, not secrets.
- **A key still works, and wins.** A key in `Ai:AnthropicApiKey` (or `AI_EVAL_ANTHROPIC_KEY`) is used when it is set, as the SDK's own order has it, so an instance can start with a key and move to federation by emptying the line. The client is given its credentials in code, so a stray `ANTHROPIC_API_KEY` in the environment cannot take over.
- **A refused exchange is a refused key.** A 401 or 403 from the exchange opens `AiBreaker` like a refused key, so a broken rule is not retried on every request, and the runbook says where the Console shows why.

## Consequences

- No Anthropic secret on the server, in the backups or in GitHub once both keys are deleted; nothing to rotate.
- Anything that can run code on the VM can ask the metadata server for the same token. That is the same reach a key in `.env` had, but the token is short-lived and never written down.
- The demo and a family instance on one VM sign in as the same service account and so share the rule's workspace and credit. Each still needs its own `WHEELHOUSE_AI_ENABLED`.
- `GoogleIdentityToken` is a fourth class allowed to use `HttpClient` (`ArchitectureTests`); it calls one fixed address.
- Setup moves from pasting a key to making a rule in the Console (deploy/README.md, docs/ai-eval.md), a few minutes once. Federation needs the Console's admin role.
- Running the evaluation on your own machine still takes a key, since a laptop has no workload identity.
