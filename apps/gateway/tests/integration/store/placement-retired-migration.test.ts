/**
 * Migration 0078 — a resource lands where the rules put it, in Unsorted when no rule sorts it.
 * Every hold (`never`, `asked`, `refused`) becomes an exact rule into its account's Unsorted
 * label of the resource's type, at the top of the account's rules, so no broader rule puts it in
 * a label; resource_holds and the rules' `future` go. The dry run counts the holds before and the
 * rules into Unsorted after, and stops when they differ; the migration stops by its guard on a
 * hold whose type has no Unsorted label.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resourcesByLabel } from '../../../src/server/accounts/label-placement.ts';
import { dryRun } from '../../../src/server/migration-dry-run/cli.ts';
import { MIGRATION_REPORTS, valueOf } from '../../../src/server/migration-dry-run/reports.ts';
import { ManualClock } from '../../../src/server/store/clock.ts';
import { MEMORY_PATH, openDb, type StoreDb } from '../../../src/server/store/db.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';
import { createAccountSortingReads } from '../../../src/server/store/repositories/account-sorting.ts';
import type { AccountResourceRecord } from '../../../src/server/store/types.ts';

const PLACEMENT_RETIRED = 78;
const AT = '2026-12-01T08:00:00.000Z';

const rows = (db: StoreDb, sql: string, ...params: string[]) => db.prepare(sql).all(...params);

describe('migration 0078: the holds become exact rules into Unsorted', () => {
  const clock = new ManualClock();
  const shipped = loadMigrations();
  let db: StoreDb;

  const run = (sql: string, ...params: (string | number | null)[]) =>
    db.prepare(sql).run(...params);

  const label = (id: string, account: string, name: string, level: string, builtin?: string) =>
    run(
      `INSERT INTO labels (id, account_id, name, builtin, level, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      account,
      name,
      builtin ?? null,
      level,
      AT,
    );
  const resource = (id: string, account: string, ref: string, name: string, level: string | null) =>
    run(
      `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at, level)
       VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      account,
      ref,
      name,
      AT,
      level,
    );
  const rule = (id: string, account: string, position: number, labelId: string, glob: string) => {
    run(
      `INSERT INTO label_rules (id, account_id, position, label_id, operator, future, created_at)
       VALUES (?, ?, ?, ?, 'or', 'auto', ?)`,
      id,
      account,
      position,
      labelId,
      AT,
    );
    run(
      `INSERT INTO label_rule_conditions (rule_id, position, field, glob, negated)
       VALUES (?, 1, 'name', ?, 0)`,
      id,
      glob,
    );
  };
  const hold = (resourceId: string, account: string, labelId: string, state: string) =>
    run(
      `INSERT INTO resource_holds (resource_id, account_id, label_id, rule_sentence, state,
         created_at, decided_at, decided_by_user_id)
       VALUES (?, ?, ?, 'spaces matching app-*', ?, ?, ?, ?)`,
      resourceId,
      account,
      labelId,
      state,
      AT,
      state === 'refused' ? AT : null,
      state === 'refused' ? 'ada' : null,
    );

  beforeEach(() => {
    db = openDb({ path: MEMORY_PATH });
    runMigrations(
      db,
      shipped.filter((m) => m.version < PLACEMENT_RETIRED),
      clock,
    );
    run(
      `INSERT INTO users (id, subject, identity_key, email, status, created_at)
       VALUES ('ada', 's', 'k', 'ada@x', 'active', ?)`,
      AT,
    );
    for (const account of ['a1', 'a2']) {
      run(
        `INSERT INTO accounts (id, service, display_name, status, created_at, updated_at)
         VALUES (?, 'depot', ?, 'active', ?, ?)`,
        account,
        account,
        AT,
        AT,
      );
    }
    // a1: "apps" catches app-* with a rule a1 had before; three of its spaces are held, one of
    // them with a name a pattern cannot read exactly. app-free was never held.
    label('a1-root', 'a1', '*root', 'root', 'root');
    label('a1-unsorted', 'a1', '*unsorted', 'space', 'unsorted');
    label('a1-apps', 'a1', 'apps', 'space');
    rule('a1-rule', 'a1', 1, 'a1-apps', 'app-*');
    resource('r-never', 'a1', 'app-never', 'app-never', 'space');
    resource('r-asked', 'a1', 'app-asked', 'app-asked', null);
    resource('r-refused', 'a1', 'app-star', 'app-*star', 'space');
    resource('r-free', 'a1', 'app-free', 'app-free', 'space');
    hold('r-never', 'a1', 'a1-apps', 'never');
    hold('r-asked', 'a1', 'a1-apps', 'asked');
    hold('r-refused', 'a1', 'a1-apps', 'refused');
    // a2: rules of its own, untouched.
    label('a2-unsorted', 'a2', '*unsorted', 'space', 'unsorted');
    label('a2-docs', 'a2', 'docs', 'space');
    rule('a2-rule', 'a2', 1, 'a2-docs', '*');
    resource('r-a2', 'a2', 'doc-1', 'doc-1', 'space');
  });
  afterEach(() => {
    db.close();
  });

  const migrate = () => runMigrations(db, shipped, clock);

  /** Where each live resource of an account is now, as the engine reads it: label name by ref. */
  const placed = (account: string): Record<string, string> => {
    const sorting = createAccountSortingReads(db).sortingOf(account);
    const discovered = (
      rows(
        db,
        `SELECT id, ref, display_name, level FROM account_resources WHERE account_id = ?`,
        account,
      ) as { id: string; ref: string; display_name: string; level: string | null }[]
    ).map(
      (r) =>
        ({
          id: r.id,
          accountId: account,
          ref: r.ref,
          labels: [],
          serviceLabel: null,
          level: r.level,
          displayName: r.display_name,
          discoveredAt: AT,
          metadata: null,
          ownerMetadata: null,
          staleSince: null,
        }) as unknown as AccountResourceRecord,
    );
    const names = new Map(
      [...sorting.labels, ...sorting.unsorted.map((u) => ({ id: u.id, name: 'Unsorted' }))].map(
        (l) => [l.id, l.name],
      ),
    );
    const out: Record<string, string> = {};
    for (const [labelId, resources] of resourcesByLabel(
      sorting,
      discovered,
      () => false,
      undefined,
    )) {
      for (const r of resources) out[r.ref] = names.get(labelId) ?? labelId;
    }
    return out;
  };

  it('writes one exact rule into Unsorted per held resource, at the top, the others below in order', () => {
    migrate();
    const a1 = rows(
      db,
      `SELECT r.id, r.position, r.label_id, r.operator, c.field, c.glob, c.negated
       FROM label_rules r JOIN label_rule_conditions c ON c.rule_id = r.id
       WHERE r.account_id = 'a1' ORDER BY r.position`,
    ) as { id: string; position: number; label_id: string; field: string; glob: string }[];
    expect(a1.map(({ id: _id, ...rest }) => rest)).toEqual([
      {
        position: 1,
        label_id: 'a1-unsorted',
        operator: 'or',
        field: 'name',
        glob: 'app-asked',
        negated: 0,
      },
      {
        position: 2,
        label_id: 'a1-unsorted',
        operator: 'or',
        field: 'name',
        glob: 'app-never',
        negated: 0,
      },
      // A name holding `*` is read by its identifier.
      {
        position: 3,
        label_id: 'a1-unsorted',
        operator: 'or',
        field: 'identifier',
        glob: 'app-star',
        negated: 0,
      },
      {
        position: 4,
        label_id: 'a1-apps',
        operator: 'or',
        field: 'name',
        glob: 'app-*',
        negated: 0,
      },
    ]);
    expect(a1[3]!.id).toBe('a1-rule');
    expect(a1[0]!.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(rows(db, `SELECT id, position FROM label_rules WHERE account_id = 'a2'`)).toEqual([
      { id: 'a2-rule', position: 1 },
    ]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('keeps every held resource out of every user label; the others land where they did', () => {
    migrate();
    expect(placed('a1')).toEqual({
      'app-never': 'Unsorted',
      // Listed without a type, it is in no label until discovery gives it one: the placement
      // reads no type from the plugin (Lot 7, step 17b). Its rule into Unsorted still stands.
      'app-star': 'Unsorted',
      'app-free': 'apps',
    });
    expect(placed('a2')).toEqual({ 'doc-1': 'docs' });
  });

  it('drops resource_holds and the rules’ future', () => {
    migrate();
    const tables = (
      rows(db, "SELECT name FROM sqlite_master WHERE type = 'table'") as { name: string }[]
    ).map((t) => t.name);
    expect(tables).not.toContain('resource_holds');
    const columns = (rows(db, 'PRAGMA table_info(label_rules)') as { name: string }[]).map(
      (c) => c.name,
    );
    expect(columns).not.toContain('future');
  });

  it('in a dry run, counts the holds per state and the rules written, none missing', () => {
    const outcome = dryRun(db, shipped, MIGRATION_REPORTS);
    expect(outcome.stopped).toEqual([]);
    const section = outcome.sections.find((s) => s.label.startsWith('0078'))!;
    expect(valueOf(section.before, 'holds never')).toBe(1);
    expect(valueOf(section.before, 'holds asked')).toBe(1);
    expect(valueOf(section.before, 'holds refused')).toBe(1);
    expect(valueOf(section.before, 'held resources')).toBe(3);
    expect(valueOf(section.before, 'rules into Unsorted')).toBe(0);
    expect(valueOf(section.after, 'rules into Unsorted')).toBe(3);
    expect(valueOf(section.before, 'resources an exact rule keeps in Unsorted')).toBe(0);
    expect(valueOf(section.after, 'resources an exact rule keeps in Unsorted')).toBe(3);
    expect(section.stopped).toEqual([]);
  });

  it('in a dry run, stops when the rules written do not number the holds', () => {
    const report = MIGRATION_REPORTS.find((r) => r.version === PLACEMENT_RETIRED)!;
    expect(
      report.stopped(
        [
          { label: 'held resources', value: 3 },
          { label: 'rules into Unsorted', value: 1 },
        ],
        [{ label: 'rules into Unsorted', value: 3 }],
      ),
    ).toEqual(['held resources: 3 before, 2 exact rules into Unsorted written']);
  });

  it('stops by its guard on a hold whose type has no Unsorted label: nothing is widened', () => {
    label('a1-branches', 'a1', 'branches', 'branch');
    resource('r-branch', 'a1', 'main', 'main', 'branch');
    hold('r-branch', 'a1', 'a1-branches', 'never');
    expect(() => migrate()).toThrow(/CHECK/);
    const tables = (
      rows(db, "SELECT name FROM sqlite_master WHERE type = 'table'") as { name: string }[]
    ).map((t) => t.name);
    expect(tables).toContain('resource_holds');
  });

  it('in a dry run, stops before 0078 on that hold, naming the account, the type and the count', () => {
    label('a1-branches', 'a1', 'branches', 'branch');
    resource('r-branch', 'a1', 'main', 'main', 'branch');
    resource('r-branch-2', 'a1', 'dev', 'dev', 'branch');
    hold('r-branch', 'a1', 'a1-branches', 'never');
    hold('r-branch-2', 'a1', 'a1-branches', 'asked');
    const holds = rows(db, 'SELECT COUNT(*) AS n FROM resource_holds');
    const outcome = dryRun(db, shipped, MIGRATION_REPORTS);
    const reason =
      'account a1: 2 held resource(s) of type branch with no Unsorted label of that type ' +
      '(the migration would stop the start; handbook gateway-release-and-migration)';
    expect(outcome.stopped).toEqual([expect.stringMatching(/^0078/) as unknown]);
    expect(outcome.stopped[0]).toContain(reason);
    expect(outcome.sections.at(-1)).toMatchObject({ after: [], stopped: [reason] });
    expect(outcome.to).toBe(PLACEMENT_RETIRED - 1);
    // Not run: the holds are still there on the copy.
    expect(rows(db, 'SELECT COUNT(*) AS n FROM resource_holds')).toEqual(holds);
  });
});
