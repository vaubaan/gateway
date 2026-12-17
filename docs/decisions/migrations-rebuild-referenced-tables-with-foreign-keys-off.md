---
title: A migration that rebuilds a referenced table runs with foreign keys off and commits only when every reference still resolves
status: accepted
date: 2026-12-17
author: Renaud Pelissier
---

# A migration that rebuilds a referenced table runs with foreign keys off and commits only when every reference still resolves

## Context

SQLite changes a column's constraint, or drops a column used by a foreign key or a `CHECK`, only by
rebuilding the table. Each migration runs in one transaction with foreign keys on
([embedded-store-sqlite-and-migrations](embedded-store-sqlite-and-migrations.md)), where
`PRAGMA foreign_keys` is ignored: dropping the old table then deletes every row that references it
through `ON DELETE CASCADE`. The move to the ideal model rebuilds `accounts` and `labels`, which most
tables reference.

## Decision

A migration file that rebuilds a referenced table declares `-- migrate: foreign-keys-off` on a line
of its own. The runner turns foreign keys off around that file's transaction, runs
`PRAGMA foreign_key_check` before the commit, rolls everything back when a row points nowhere, and
turns foreign keys on again. Every other migration runs as before, foreign keys on.

## Consequences

- A rebuild follows SQLite's procedure inside the file: create `<table>_new`, copy, drop the old
  table, rename the new one, then recreate its indexes, triggers and the views that name it.
- The directive is part of the file, so of its checksum: it is never added to a migration already
  applied.
- The check covers every table, not only the rebuilt one: a file that needs it must leave the
  whole store consistent.

## Rejected alternatives

### Rebuild every referencing table in the same migration

Copying `account_resources`, `labels`, `label_rules`, `requests` and the others along with
`accounts` multiplies the SQL to review and the chances of losing a column, for the same result.

### Keep the old columns and stop reading them

Leaves `NOT NULL` and `CHECK` constraints on columns no code writes any more, which every insert
must still satisfy; the project keeps no dead shape behind a change.

### `ALTER TABLE … DROP COLUMN`

SQLite refuses it for a column used by a foreign key, an index or a `CHECK`, which are the columns
these lots remove.
