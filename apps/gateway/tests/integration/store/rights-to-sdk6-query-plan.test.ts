/**
 * Migration 0083 runs at the start, on stores holding thousands of rights. Two lookups run once
 * per row: `m83_out2` ("merging never widens") reads the other rights of a right's label merging
 * into its action, and `m83_out3` reads whether the label a root qualified right goes to already
 * holds the action. Each goes through its index, never a scan per row, which grew with the
 * square of the rights (Refacto, 2026-12-22; the timings are a report outside CI, in the commit
 * message).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { LOOKUP_INDEXES } from '../../../src/server/migration-0083/migration-text.ts';
import { StoreBefore0083 } from '../../support/store/migration-0083';

const SQL = readFileSync(
  join(import.meta.dirname, '../../../migrations/0083_rights_to_sdk6.sql'),
  'utf8',
);

/** The plan of the statement making `table`, on a store at schema 82 run up to it. */
function planOf(table: string): string[] {
  const s = new StoreBefore0083()
    .account('gh', 'github')
    .root('gh-root', 'gh')
    .label('gh-main', 'gh', 'main', 'branch')
    .right('gh-main', 'github.feature-branch-write')
    .right('gh-root', 'github.create-pr');
  const at = SQL.indexOf(`CREATE TEMP TABLE ${table} AS`);
  expect(at).toBeGreaterThan(0);
  const end = SQL.indexOf(';\n', at);
  s.db.exec(SQL.slice(0, at));
  return s.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${SQL.slice(at, end)}`).map((p) => p.detail);
}

const searches = (alias: string, index: string | undefined): unknown =>
  expect.stringMatching(
    new RegExp(
      `^SEARCH ${alias} USING (COVERING )?INDEX ${index} \\(label_id=\\? AND new_id=\\?\\)`,
    ),
  );

describe('migration 0083: the plan of its lookups', () => {
  it('looks up the rights of a label merging into an action through the index m83_out_label', () => {
    const plan = planOf('m83_out2');
    // `o2` is m83_out read again for each right; `mp` and `rq` are frozen tables of the inputs.
    expect(plan).toContainEqual(searches('o2', LOOKUP_INDEXES.m83_out));
    expect(plan.filter((d) => /^SCAN o2\b/.test(d))).toEqual([]);
  });

  it('looks up whether a reused label holds the action through the index m83_out2_label', () => {
    const plan = planOf('m83_out3');
    // `h` is m83_out2 read again for each root qualified right whose label is reused.
    expect(plan).toContainEqual(searches('h', LOOKUP_INDEXES.m83_out2));
    expect(plan.filter((d) => /^SCAN h\b/.test(d))).toEqual([]);
  });
});
