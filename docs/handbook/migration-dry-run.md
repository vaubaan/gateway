---
title: Migration dry run — a release's migrations rehearsed on a copy of a store
tracks:
  - apps/gateway/src/server/migration-dry-run/
  - apps/gateway/src/server/store/migrate.ts
  - scripts/build-commands.mjs
last_reviewed: 2026-12-18
---

# Migration dry run — handbook

A command shipped in the image that applies the image's pending schema migrations to a private
copy of a gateway's store and reports, migration by migration, what they moved (intent
[decide-once-what-an-agent-may-risk-on-my-account](../intents/decide-once-what-an-agent-may-risk-on-my-account.md),
"Rehearse a release's migrations on a copy of my store"). It is the dry run of every release that
migrates people, tokens or requests: its verdict is what the operator reads before the go.
[model-check](model-check.md) counts what a release _will_ move; this command shows what it _did_
move on a copy.

## Start here

- [`cli.ts`](../../apps/gateway/src/server/migration-dry-run/cli.ts) — arguments, the root
  refusal, the private copy, `dryRun` and the printed verdict; shipped as
  `/app/apps/gateway/migration-dry-run.mjs` (`scripts/build-commands.mjs`).
- [`reports.ts`](../../apps/gateway/src/server/migration-dry-run/reports.ts) — `MIGRATION_REPORTS`,
  one entry per migration that has something to say: counts before, counts after, and the reasons
  it must not go on (`stopped`); and, for a migration whose own guard would stop the start,
  `blocked`: read on the copy before it runs (`rowsOn`), it stops the dry run there, the
  migration not run, each reason naming ids and counts (0078: account, type, held resources).

## Procedure

Run with the **new** image, by whoever may reach the gateway (the cloud project on dalae and
fiabilis, the operator on the dogfood), on a copy of the store:

```sh
vaubaan-entrypoint node apps/gateway/migration-dry-run.mjs --db /copy/store.sqlite
```

Exit 0 with "Verdict: may go on." lets the release go on; exit 65 with "Verdict: STOPPED" and its
reasons blocks it on that gateway until someone reads why. Paste the standard output back as it
is: it holds no data of the gateway's users.

## Invariants

- **The given file is only read**, once, to `VACUUM INTO` a private temporary folder; the copy is
  migrated there and deleted. Refuses root (exit 77), a store in memory or missing (66).
- **Numbers only.** A report reads the copy through `count`, one number per `SELECT COUNT`. A
  failed migration is named with the runner's own sentence; an SQLite error is reduced to its code
  (a constraint message could quote a value).
- **One migration at a time.** The pending migrations run in order, each report counted around
  its own: a release that carries both a table's creation and a later change of it reports each
  on the schema it meets.
- **Only the SQL migrations run**, with the runner the gateway uses (foreign keys off for the files
  that declare it, ADR
  [migrations-rebuild-referenced-tables-with-foreign-keys-off](../decisions/migrations-rebuild-referenced-tables-with-foreign-keys-off.md)).
  The start steps (labels at start, items at start) need the plugins and the master key: the start
  log reports them.

## Adding a report

In the commit that adds a migration which moves people, tokens or requests: an entry in
`MIGRATION_REPORTS` with its `version`, the counts `before` (just before its migration runs, so
on the tables it meets: an earlier migration of the same release has already run) and `after`
(just after it, before the next one), and `stopped` returning a fixed sentence with
numbers for each condition that must block the release — an access widened (a person reaching an
account or a mission they did not reach), a working key lost. Its test seeds a store at the last
migration before it, with distinctive names, and checks the verdict and that no name reaches the
report.

## Traps

- A report's `before` is counted after the earlier migrations of the same release ran, not on
  the gateway's store as it is: a number to compare with the store before the release (what
  model-check printed) is read from the first migration's report.
- Opening a store in WAL mode, even read-only, leaves SQLite's `-wal` and `-shm` files beside it.
