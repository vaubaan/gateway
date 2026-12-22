---
title: Migration dry run — a release's migrations rehearsed on a copy of a store
tracks:
  - apps/gateway/src/server/migration-dry-run/
  - apps/gateway/src/server/store/migrate.ts
  - scripts/build-commands.mjs
last_reviewed: 2026-12-22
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
- [`plugins-at-start.ts`](../../apps/gateway/src/server/migration-dry-run/plugins-at-start.ts) — the
  "Plugins at start" section (intent "See on a copy which plugins a release would load"): per
  service with accounts on the migrated copy, the version the start would take and whether it
  loads; `imagePluginsAtStart` gives the image's SDK, compiled plugins, `catalog-versions.json` and
  the configuration's `plugins.dir`, passed by `main.ts` only. It takes the configuration `cli.ts`
  loaded, never loads it itself: `loadProcessConfig` scrubs the secrets from the environment, so a
  second load fails on the master key and the pins read as "not read".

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
- **The plugins are read offline, after the migrations**, with the gateway's own loader
  (`loadInstalled`, `readPinnedPlugins`), in the start's order: a refused pin sets its service
  aside; else an installed version that loads (from `<data dir>/plugins` beside the given file,
  `installedDirFor`); else a pin that loads; else an outgrown or refused installed version,
  replaced by the version the release pins unless it is that same version (alpha.52 pinned the
  Brevo 1.0.0 it refused); else the compiled plugin; else the pinned catalog version, which reads
  "downloaded at the start", never fetched nor checked. Nothing is recorded, audited or
  signature-checked. A service set aside, or a pin that stops the start, makes the run STOPPED.
  It reads only `accounts` and `plugin_versions`, which a migration that failed or was blocked
  leaves as they were: it is read at the schema reached all the same, its first note saying so
  ("read at schema N, before the migration that stopped"), and skipped only on a store without
  those two tables.
- **Counts, and the ids of accounts and missions**, as the header says: a label's name, a
  resource's identifier, an address or a secret never reaches a line (a label name already taken
  is a count per account, a zone label left out is named by its type).

## Adding a report

In the commit that adds a migration which moves people, tokens or requests: an entry in
`MIGRATION_REPORTS` with its `version`, the counts `before` (just before its migration runs, so
on the tables it meets: an earlier migration of the same release has already run) and `after`
(just after it, before the next one), and `stopped` returning a fixed sentence with
numbers for each condition that must block the release — an access widened (a person reaching an
account or a mission they did not reach), a working key lost. Its test seeds a store at the last
migration before it, with distinctive names, and checks the verdict and that no name reaches the
report.

A report whose lines are per plugin or name an id takes `rows` in `before` too (0083): the
lines it builds carry counts, ids and shapes, never a value of a row. 0083's report reads the
migration's own SELECTs (`migration-0083/generate.ts`, `withDefinitions`) over the frozen inputs
the command bundles (`migrations/inputs/0083/inputs.json`, imported as JSON: the image traces
only `migrations/*.sql`), so its counts are what the migration does; its `blocked` names, by the
account's id, an id no table knows (once per account and id, with the number of labels holding
it), a stored type no table knows, a right no category takes, a user label at a root type,
several resources at Gmail's fold level, and how many label names it writes are already taken
(per account and type, with what to rename). Its `before` gives the rights stored on the copy,
every account, and each section says how long its migration took on the copy (`took`, the time
a start would spend there, on that machine). Its `before` also counts, per mission and account,
the root qualified rights a mission loses when the label of that name the account has takes
them, and, per plugin and per mission and account, the rights 0083 drops that let
calls pass on alpha.54 (`servedLevels`: 5.x decided an action on the label at its type, or at
the nearest parent type that was a 5.x grant level): a Vercel project label holding `deploy`,
now on the environment, or a right qualified on a narrower label. It counts too, per plugin,
the resources stored without a type that 0083 types, those it cannot type (refused until their
next discovery), and the rule fields it writes from the metadata (Railway's `environment`). The numbers a decision on a
loss needs come from the run, never from a query of its own.

## Traps

- A report's `before` is counted after the earlier migrations of the same release ran, not on
  the gateway's store as it is: a number to compare with the store before the release (what
  model-check printed) is read from the first migration's report.
- **A lookup 0083 makes once per row needs its index** (`LOOKUP_INDEXES` of
  `migration-0083/migration-text.ts`, made right after its temp table; a query-plan test holds
  each): without one, the start spent a time growing with the square of the rights (50 112
  synthetic rights: 78 s, 2 s with them). The report reads the same definitions as CTEs, without
  those indexes: the whole dry run took 3.5 s at 6 448 synthetic rights, 8.6 s at 25 056 and
  15.5 s at 50 112 (0083 itself 0.2, 1.0 and 2.1 s).
- Opening a store in WAL mode, even read-only, leaves SQLite's `-wal` and `-shm` files beside it.
- **On a copy of the store alone, the installed versions are not read**: run it with `--db` on the
  volume's own store (read only, copied) or copy the `plugins` folder beside the copy, else every
  installed version reads as missing and the section shows the catalog version instead. Without a
  configuration (no `VAUBAAN_*` environment), the pins are not read and the section says so.
- The plugins' code runs: loading a version imports it, as the start does. Run the command with
  the new image only.
