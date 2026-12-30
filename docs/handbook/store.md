---
title: Store — embedded SQLite, migrations, backup and restore
tracks:
  - apps/gateway/migrations/
  - apps/gateway/src/server/store/
  - apps/gateway/src/server/compose/store.ts
  - apps/gateway/src/server/restore/
  - apps/gateway/src/server/backup/
  - apps/gateway/src/server/crypto/backup-file.ts
last_reviewed: 2026-12-30
---

# Store — handbook

The gateway's only persistence: one SQLite file on the volume, migrated at boot, reached through
repositories. Spec: [vaubaan-gateway](../spec/vaubaan-gateway.md) §2, §3, §6, §8. ADRs:
[embedded-store-sqlite-and-migrations](../decisions/embedded-store-sqlite-and-migrations.md),
[scheduled-encrypted-backup-to-object-storage](../decisions/scheduled-encrypted-backup-to-object-storage.md),
[store-copied-before-a-migration](../decisions/store-copied-before-a-migration.md),
[migrations-rebuild-referenced-tables-with-foreign-keys-off](../decisions/migrations-rebuild-referenced-tables-with-foreign-keys-off.md).

## Start here

- [`store/index.ts`](../../apps/gateway/src/server/store/index.ts) — `openStore`, the repositories.
- [`store/db.ts`](../../apps/gateway/src/server/store/db.ts) — pragmas, `BEGIN IMMEDIATE`; the raw
  handle no production code outside the store prepares a statement on.
- [`repositories/context.ts`](../../apps/gateway/src/server/store/repositories/context.ts) — the
  helpers every mapper uses (`parseEnum`, sealed columns).
- [`restore/restore.ts`](../../apps/gateway/src/server/restore/restore.ts) — command and first boot.

## Invariants

- Applied migrations are immutable: a changed checksum aborts the boot, and so does a database
  recording a migration the image does not ship (downgrade). A fix is a new file.
- Migrations go forward only: there is no down migration. Going back to an older image is a
  restore of a backup made by that image or before the upgrade (`restore`), never a rollback of
  the schema in place. A start that migrates first writes `pre-migration/<store name>.<time>.<from>-to-<to>.sqlite`
  beside the store (`store/pre-migration-copy.ts`), keeps three, and stops before migrating when
  it cannot. A start the migrations refuse (an applied one changed, one the image does not ship)
  writes no copy: under a restart policy it comes back in a loop, and each copy would push out
  the one written before the refused migration.
- Every closed-set column is read through `parseEnum`: an unknown value throws `InvariantError`
  (`corrupt-rows.test.ts`). Some columns have no schema `CHECK` (`audit.act`…): the list is their
  only guard.
- Check-then-act writes are one conditional `UPDATE` whose `changes` decides; no writer sets a
  credential, status or user without a condition.
- A mission token, an account user and a request's held arguments are reached with their parent
  only (`MissionTokenKey`, `(account_id, user_id)`, `RequestKey`): no repository method takes their id alone, and one
  of another parent reads as missing (**[inv: lookups-keyed-by-parent]**).
- Single writers: mission logs, counters and events only through `repositories/mission-logs.ts`; a
  request is decided only by `decideClaim` / `decideApproval`, a counter lowered only in a claim.
- Derived, never stored: who reaches a mission (`store/reach.ts`, [authority](authority.md); the
  former `orphaned` status is refused by the type and the `0007` triggers) and the labels an item carries by pattern (`labelsOfItem` at every read; only hand-given and discovery-given ones are rows of `account_label_items`).
- Sealed columns are listed in `SEALED_COLUMNS` (`sealed-blobs.ts`), the push subscriptions of
  `notification_devices` (0030) and the URLs of `notification_addresses` (0031) included: a new
  sealed column joins that list, or `reseal`, the boot probe and the restore check never see it.
  `notification_mail` (0032) holds no secret: a row is a person who switched mail on.
- `mission_versions` (0039) is immutable by trigger and deleted only with its mission row (the
  delete trigger lets the `ON DELETE CASCADE` through, nothing else): the audit's retention never
  reaches it, and `VACUUM INTO` carries it in every backup. It holds no secret (no sealed column),
  so the restore check has nothing to open in it. One writer, `recordSync`
  ([missions](missions.md), Invariants).
- One `host` account not revoked per person and service, and one user on it: the trigger
  `account_users_host_one_person` (0070, which replaced the index of 0040 on the owner column);
  `AccountsRepo.create` turns its refusal into `HostAccountTakenError`. 0040 revoked the
  duplicates of earlier builds first (audited by the actor `migration`;
  [services/vaubaan](services/vaubaan.md)).
- Audit tables are immutable by trigger; `purgeOlderThan` is the only path that opens the delete
  window. The audit writer throws: audit is not best-effort.

## Traps

- The `Encryptor` port is async and transactions are sync: a repository seals **before**
  `BEGIN IMMEDIATE` and opens **after** `COMMIT`. Decision callbacks (`decideAndDecrement`,
  `decideClaim`, `decideApproval`) must stay synchronous: they run inside the transaction.
- One key per account, derived from the master key: ADR
  [per-org-encryption-app-level](../decisions/per-org-encryption-app-level.md) (slug kept from v4).
- Postgres portability: no parameter whose only use is a `NULL` comparison (untypable there; two
  statements instead); `appendUnlessLatest` would need `SERIALIZABLE` or an advisory lock.
- **Rebuilding a table others reference** (`accounts`, `labels`…): inside a migration's
  transaction foreign keys stay on and `DROP TABLE` cascades to every referencing row. The file
  declares `-- migrate: foreign-keys-off` on a line of its own (`store/migrate.ts`); the runner
  then checks `PRAGMA foreign_key_check` before the commit and rolls back on any dangling row. A
  view or trigger that names the rebuilt table must be dropped and recreated in the same file
  (SQLite refuses the rename otherwise).
- `0019_local_accounts` enforces no foreign keys: removing a sign-in account deletes its secrets
  itself.
- **Migration 0036 renamed the store in place** (ADR one-word-per-thing-account-service-plugin):
  `accounts`, `account_resources`, `mission_accounts`, `sign_in_accounts`, every `account_id`
  column, and the stored acts, refusal codes and JSON fields of the audit, the mission log events and
  the decisions of requests. Ids, associated data and the KDF context `vaubaan/connection-key/v1:`
  (`crypto/aead.ts`) never move: change one byte and no stored credential opens. A test that
  seeds an older version writes the old names and stops before 0036. A copy made before 0036 is
  no longer restored by this image: restore it with 2.0.0-alpha.33 or older, start it once (the
  boot migrates it), and back it up again.
- **Migration 0037 renamed provider in place** (same ADR, rename R2): `accounts.service`,
  `accounts.service_grant`, and `sign_in_provider` on `groups`, `administrators`,
  `sign_in_accounts` and `local_links`. Its rewrite of the audit's JSON goes by the sense of the
  act: an act of sign-in, people or administration says `sign_in_provider`, `config-changed` is
  left as written (an OAuth broker's `providers`), any other says `service…`; the web sessions
  are rewritten too, so nobody is signed out (`pre-service-rename-backup.test.ts`). A test that
  seeds a version before 0037 writes `provider`.
- **Migration 0043 renamed the mission log in place** (ADR
  [the-missions-session-becomes-the-mission-log](../decisions/the-missions-session-becomes-the-mission-log.md)):
  `sessions` → `mission_logs`, `session_counters` → `mission_log_counters`, `session_id` →
  `mission_log_id` on those, `events`, `requests` and `audit`, and the three `events_*` indexes.
  No stored value carries the word, so no row changes. `web_sessions` and
  `users.sessions_ended_at` are the web session's and keep theirs. A test that seeds a version
  before 0043 writes `sessions` / `session_id`.
- **Migration 0044 rewrites `mission_versions`** — the one migration that does: it splits the
  sets that mixed environments in the tables and in every stored version alike (handbook
  [missions](missions.md)), dropping the trigger `mission_versions_no_update` for the rewrite and
  recreating it as 0039 wrote it. A test that seeds a version before 0044 writes `mixed_env`.
  Migration 0048 rewrites them too (`resource_set` becomes `holding`, qualifiers that are no
  service label go): a test of an older migration runs the shipped files below its version
  (`loadMigrations().filter(…)`), never an old statement over the current schema.
- `issueToken` re-checks membership and mission status inside the insert transaction
  (`TokenNotIssuableError`), because hashing the secret leaves time for a revocation.

## Procedures

### Backup

- Never `cp gateway.sqlite`: in WAL mode, without its `-wal` it loses committed transactions.
  `store.backupTo` uses `VACUUM INTO`; an atomic snapshot of both files is fine.
- `vaubaan-entrypoint node /app/apps/gateway/backup.mjs [<name>]`: **not encrypted**, carries the
  sign-in configuration ([authentication](authentication.md)), opens only with the master-key
  versions it prints (keep them with it). Copying it off a Railway volume: the site's
  [backup and restore](https://vaubaan.com/docs/operations/backup-and-restore#make-a-copy).
- Scheduled (`backup.s3.*`, [configuration](configuration.md#configuration-keys)): each run
  encrypts, dry-runs a restore of the result and uploads nothing if it fails.

### Go back after an upgrade

- Former image, then `restore.mjs <store dir>/pre-migration/<copy>.sqlite --force`: the copy is
  the store as the upgrading start found it, under the same master key; it holds the same sealed
  secrets as the store, on the same volume (no off-site value).

### Restore

- `restore.mjs [<source>] --sha256 … [--dry-run] [--force]`, or at first boot `restore.from` +
  `restore.sha256` on an absent or empty store. The source is never printed.
- Verified before replacing: hash, integrity, every recorded migration ships here (older passes,
  newer is refused), every sealed blob opens. What is in the way becomes `<name>.replaced-<time>`.
- It never re-seals (the site's
  [move an instance](https://vaubaan.com/docs/operations/move-an-instance)); with no key file, setup mode
  receives the copy's key first ([configuration](configuration.md)).

## Debug

- **Boot fails naming `store.path`** → missing directory, SQLite < 3.37, or a migration refusal.
- **Restore exits 65 / 75** → a check failed / the store is in use (codes: `restore/cli.ts`).
