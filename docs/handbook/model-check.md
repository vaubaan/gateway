---
title: Model check — counting on a copy of a store what the next releases move
tracks:
  - apps/gateway/src/server/model-check/
  - scripts/build-commands.mjs
last_reviewed: 2026-12-30
---

# Model check — handbook

A read-only command that counts, on a copy of a gateway's store, what the lots towards the ideal
model must move (ADR
[the-ideal-model-is-the-reference-target](../decisions/the-ideal-model-is-the-reference-target.md);
intent [decide-once-what-an-agent-may-risk-on-my-account](../intents/decide-once-what-an-agent-may-risk-on-my-account.md),
"Count what the next releases will move, on a copy of my store"). It migrates nothing and has no
migration number: its counts decide what a lot's migration may assume (whether every gateway ran
the labels move, how many accounts end without a user, which holder forms an approval carries).

## Start here

- [`counts.ts`](../../apps/gateway/src/server/model-check/counts.ts) — every count, one `SELECT
COUNT` each, grouped by the lot that needs it; `formatCounts` prints them.
- [`cli.ts`](../../apps/gateway/src/server/model-check/cli.ts) — arguments, the root refusal, the
  private copy; shipped as `/app/apps/gateway/model-check.mjs` (`scripts/build-commands.mjs`).

## Procedure

Run by whoever may reach the gateway (the operator, or this repo's agent on vps-rp for dalae and
fiabilis-ai-dev; on Vaubaan Cloud, paused, the cloud project). On a copy of the volume when possible:

```sh
cp /data/store.sqlite /data/store-copy.sqlite          # or a volume snapshot, or backup.mjs
vaubaan-entrypoint node apps/gateway/model-check.mjs --db /data/store-copy.sqlite
```

The image must carry the command: the release that ships it, or a `docker run` of a newer image on
a backup, as the dry runs of 2026-12-13 and 2026-12-15. Paste the standard output back as it is:
it holds no data of the gateway's users.

## Invariants

- **Numbers only.** A line is a fixed label and a count. No value read from a row is printed: not a
  name, an email, a service id, a label, a token's name. Labels without a type are counted per
  account in the code, never named. The header names only the path given and the time. Test
  `tests/integration/store/model-check-command.test.ts` seeds distinctive names and checks none
  reaches the report.
- **Never writes.** The given file is opened read-only once, to `VACUUM INTO` a private temporary
  folder; the copy is opened read-only and deleted. No schema migration runs, no report file is
  written beside the store (unlike `resource-tree.mjs`). Refuses root (exit 77), a store in memory
  or missing (66).
- **Any release answers.** Each count names the tables and columns it reads; one the store lacks
  (too old, or dropped by a lot) prints `absent`. The first line is the highest schema migration
  the store recorded, so a reader knows which absences to expect.
- **What migration 0073 stops on**: "migration 0073 would stop: labels without a type" and
  "…: "open" labels" count, revoked accounts included, what the start of v2.0.0-alpha.52 (R1)
  writes away; both must read 0 on R1 before the release carrying 0073 is deployed. "Unsorted
  labels, one per account and type" is what 0073 creates (after it, what exists).
- **"rules in no label on an account with no resource and no label"**: rules "into no label" whose
  account has no user label and no resource with a level, so no type migration 0074 could point
  them at; it stops on them (guard `rule_in_no_label_on_an_account_with_no_resource_and_no_label`)
  rather than drop one. Read it after a start of v2.0.0-alpha.52, which writes the level of a
  one-level plugin's resources: 0 before the next release, else a user gives the account a label
  or a refresh lists its resources first.

- **P761 counts are measured against today's holders**: owner, members of the owner group, and
  whoever an active share reaches, active users of accounts not revoked (`HOLDERS` in `counts.ts`,
  what lot 2 writes as the users of an account). They answer the operator's open questions: who
  keeps a lit bell, which mission members would no longer reach their mission, and which missions
  an old version stopped because of their creator (`orphaned`) would serve again once a token
  outlives its author.

## Traps

- `missions.status` never stores `orphaned` (a trigger refuses it; the state is gone since lot 3),
  so the command does not count it; the accounts and members lines give that picture.
- An account revoked is left out of the account and label counts, except the labels without a
  type: the release that requires one stops on any of them.
- Adding a count: give its `need` list, or an old store throws instead of reading `absent`; extend
  the test's expectations, and keep the label free of any row value.
