---
title: Handbook — index
tracks:
  - docs/handbook/
last_reviewed: 2026-11-02
---

# Handbook — index

How the code works today, where the code does not say it: entry points,
cross-file invariants, traps, what lives outside the repo, procedures. The
what and why are in [`docs/spec/`](../spec/), the choices in
[`docs/decisions/`](../decisions/). Deploying: [`deploy/README.md`](../../deploy/README.md).
New to the code: read [architecture](../architecture.md) first, the path of a request in ten
minutes.

## Running an instance

- [configuration](configuration.md) — configuration keys, crypto, the composition root.
- [logs](logs.md) — the JSON lines on stdout and stderr: requests, uncaught errors, what is never logged.
- [store](store.md) — the embedded SQLite store, migrations, backups.
- [limits-and-counters](limits-and-counters.md) — ceilings on users, accounts, active missions; `GET /ops/stats`.
- [oauth-broker-contract](oauth-broker-contract.md) — the calls between an instance and an OAuth broker.
- [oauth-broker](oauth-broker.md) — the OAuth broker of `apps/oauth-broker`: running it in Confidential Space, releasing and verifying its image.
- [first-install](first-install.md) — the acceptance run of a first installation, and reading a refusal.
- [gateway-release-and-migration](gateway-release-and-migration.md) — release day on the hosted gateways: who does what, the per-gateway migration on Fly, the order of an SDK-major release.
- [labels-migration](labels-migration.md) — `migrate-labels`: moving a gateway's store to the labels model by hand, its dry run and report.
- [model-check](model-check.md) — `model-check.mjs`: counts, on a copy of a store, what the releases towards the ideal model move; read-only, numbers only.
- [migration-dry-run](migration-dry-run.md) — `migration-dry-run.mjs`: a release's migrations applied to a private copy of a store, each with its counts before and after and a verdict; numbers only.
- [demo-mode](demo-mode.md) — `npm run demo`: the real app with a simulated IdP and services.
- [screen-capture](screen-capture.md) — `npm run capture`: a read-only picture of every screen of a gateway, real or demo.
- [threat-model](threat-model.md) — what the gateway defends, against whom, with which control and proof.
- [known-limitations](known-limitations.md) — what has not been done and what is not there (published on the website).
- [website](website.md) — the public site, generated from the repository.
- [github-settings](github-settings.md) — the repositories' protections and security as code (`.github/settings/`), what stays manual.

## Humans

- [authentication](authentication.md) — sign-in providers, admission, web session, bootstrap token, administrators.
- [authority](authority.md) — account users, lost accounts, accounts without user.
- [accounts](accounts.md) — connecting an account, credential refresh, resources.
- [missions](missions.md) — issuing and editing a mission, members and tokens, the kit.
- [requests](requests.md) — claims and approvals: the URL, who decides, expiry.
- [audit](audit.md) — activity, retention, administrative entries.
- [web-app](web-app.md) — the frame of the interface: layouts, shell, words, design system.
- [design-tokens](design-tokens.md) — the one token sheet of the app and the site, generated with its contrast pairs.
- [notifications](notifications.md) — devices, web push, the events that notify and to whom.

## Agents

- [execution-door](execution-door.md) — `/mcp`: the call pipeline, agent label, streaming, catalog.
- [git-remote](git-remote.md) — `/git/<service>/<owner>/<repo>.git`: fetch relayed, push decided ref by ref.
- [upload-link](upload-link.md) — `/upload/<service>/<secret>`: a file larger than a call, one PUT streamed to the service.
- [services/vaubaan](services/vaubaan.md) — the gateway's own management tools: an agent prepares missions through a mission on a Vaubaan account.
- [budget-and-mission-logs](budget-and-mission-logs.md) — how an allowed call is counted against its budget.

## Engine and plugins

- [gateway-core](gateway-core.md) — the decision core: refusals, audit entry, mission context, pipeline.
- [policy-engine](policy-engine.md) — pure modules around slices and risk catalogs.
- [plugin-sdk](plugin-sdk.md) — what a plugin is written against; the one list of services.
- [plugin-sdk-6-porting](plugin-sdk-6-porting.md) — moving a 5.x plugin to SDK 6: order, choices, traps, merged ids.
- [plugin-loading](plugin-loading.md) — the two plugins compiled into the server, catalog plugins installed when a person first connects their service or by an administrator, pins, `plugins.enabled`, the boot refusals, the versions check.
- [telemetry](telemetry.md) — community telemetry, off at installation.
- [services/README](services/README.md) — index of the per-service handbooks.

The v4 handbooks are gone from the tree; the tag `v4-final` keeps them.
