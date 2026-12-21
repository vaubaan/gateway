---
title: Free-form SQL writes on Supabase go through their own tool, read by the migration reader, failing closed
status: accepted
date: 2026-12-21
author: Renaud Pelissier
---

# Free-form SQL writes on Supabase go through their own tool, read by the migration reader, failing closed

## Context

`execute_sql` runs on Supabase's read-only endpoint: that it cannot write is the service's
guarantee, not the plugin's, and a mission may hold it at the lowest risk. Data writes could only
go through `apply_migration`, which records every write in the project's migration history and
which agents read as forbidden on production. Operators need a data write that leaves no
migration behind, under the same permissions as the writes a migration makes.

## Decision

`write_sql` is a tool of its own on the writable query endpoint, and records no migration. Its SQL
is read by the migration reader: INSERT, UPDATE, DELETE or TRUNCATE alone take
`supabase.bulk-row-write` alone, every other statement takes the action a migration would give it,
and SQL the reader does not recognise takes all five write actions at once. It reuses those five
actions; `execute_sql` stays on the read-only endpoint.

## Consequences

- A write's safety rests on the migration reader's allow-list: a statement shape added to it is
  reviewed for both tools, and anything it cannot vouch for stays "every class".
- No SQL write is ever classified as a read, and no tool that runs agent SQL on the writable
  endpoint may skip the reader.
- A mission holding the five write actions already allows `write_sql`; keeping production apart
  is the mission's labels and trust levels, as for migrations.

## Rejected alternatives

### Let `execute_sql` write

Classify its SQL instead of sending it read-only. Every key holding `execute_sql` would then rely
on our parser instead of Postgres for the read-only promise.

### A dedicated `supabase.write-sql` action

One risk would carry two names, and the missions that already hold `bulk-row-write` would need a
new setting to allow the same row write.

### Writes through `apply_migration` only

Each data fix becomes a migration version the project's CLI history does not have.
