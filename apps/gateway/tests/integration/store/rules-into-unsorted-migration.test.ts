/**
 * Migration 0074 — every rule places what it matches in a label: a rule "into no label" points
 * at the Unsorted label of its account's type (risk model §4.7: "A rule may send what it matches
 * to Unsorted, keeping it out of the later rules"; handbook labels-migration).
 *
 * On an account with one type the rule keeps its id and its place. On an account with two, it
 * points at the first type's Unsorted and a copy, conditions included, goes right below it for
 * the other, so it keeps every resource it matched out of the later rules. A rule on an account
 * with no type the store knows stops the migration by the guard's name: no rule is dropped.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { dryRun } from '../../../src/server/migration-dry-run/cli.ts';
import { MIGRATION_REPORTS, valueOf } from '../../../src/server/migration-dry-run/reports.ts';
import { ManualClock } from '../../../src/server/store/clock.ts';
import { MEMORY_PATH, openDb, type StoreDb } from '../../../src/server/store/db.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';
import { populateBeforeTree } from '../../support/store/tree-store.ts';

const RULES_INTO_UNSORTED = 74;
const AT = '2026-12-18T00:00:00.000Z';

const rows = (db: StoreDb, sql: string) => db.prepare(sql).all();
const version = (db: StoreDb) =>
  (db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number }).v;

describe('migration 0074: rules into no label go to Unsorted', () => {
  const clock = new ManualClock();
  const shipped = loadMigrations();
  let db: StoreDb;

  const rule = (
    id: string,
    account: string,
    position: number,
    label: string | null,
    glob: string,
  ) => {
    db.prepare(
      `INSERT INTO label_rules (id, account_id, position, label_id, operator, future, created_at)
       VALUES (?, ?, ?, ?, 'or', 'never', ?)`,
    ).run(id, account, position, label, AT);
    db.prepare(
      `INSERT INTO label_rule_conditions (rule_id, position, field, glob, negated)
       VALUES (?, 1, 'name', ?, 0)`,
    ).run(id, glob);
  };

  beforeEach(() => {
    db = openDb({ path: MEMORY_PATH });
    runMigrations(
      db,
      shipped.filter((m) => m.version < 67),
      clock,
    );
    populateBeforeTree(db);
    runMigrations(
      db,
      shipped.filter((m) => m.version < 73),
      clock,
    );
    // The start of the release before: "open" folded into root, every type written. GitHub
    // holds two types: its label's branch, and a resource's repository.
    db.exec(`
      DELETE FROM mission_open_left_out;
      DELETE FROM labels WHERE builtin = 'open';
      UPDATE labels SET level = 'root' WHERE builtin = 'account';
      UPDATE labels SET level = 'project' WHERE id = 'acc-sb-prod';
      UPDATE labels SET level = 'branch' WHERE id = 'acc-gh-prod';
      UPDATE account_resources SET level = 'project' WHERE id = 'r-1';
      UPDATE account_resources SET level = 'repository' WHERE id = 'r-2';
    `);
    runMigrations(
      db,
      shipped.filter((m) => m.version < RULES_INTO_UNSORTED),
      clock,
    );
    // rule-1 (acc-sb, position 1) puts prj_* in prod; the rules below send to no label.
    rule('sb-none', 'acc-sb', 2, null, 'prj_secret*');
    rule('gh-none', 'acc-gh', 1, null, 'acme/secret*');
    rule('gh-prod', 'acc-gh', 2, 'acc-gh-prod', 'acme/*');
  });
  afterEach(() => {
    db.close();
  });

  // Up to 0074 only: a later one reshapes the rows read here (0078 drops `label_rules.future`).
  const migrate = () =>
    runMigrations(
      db,
      shipped.filter((m) => m.version <= RULES_INTO_UNSORTED),
      clock,
    );
  const unsortedOf = (account: string, level: string) =>
    (
      db
        .prepare(
          "SELECT id FROM labels WHERE account_id = ? AND builtin = 'unsorted' AND level = ?",
        )
        .get(account, level) as { id: string }
    ).id;

  it('points a rule on a one-type account at its Unsorted label, same id, same place', () => {
    migrate();
    expect(
      rows(
        db,
        "SELECT id, position, label_id FROM label_rules WHERE account_id = 'acc-sb' ORDER BY position",
      ),
    ).toEqual([
      { id: 'rule-1', position: 1, label_id: 'acc-sb-prod' },
      { id: 'sb-none', position: 2, label_id: unsortedOf('acc-sb', 'project') },
    ]);
  });

  it('on a two-type account, puts a copy for the other type right below, conditions included', () => {
    migrate();
    const gh = rows(
      db,
      `SELECT id, position, label_id, operator, future FROM label_rules
       WHERE account_id = 'acc-gh' ORDER BY position`,
    ) as { id: string; position: number; label_id: string }[];
    expect(gh.map((r) => [r.position, r.label_id])).toEqual([
      [1, unsortedOf('acc-gh', 'branch')],
      [2, unsortedOf('acc-gh', 'repository')],
      [3, 'acc-gh-prod'],
    ]);
    expect(gh[0]!.id).toBe('gh-none');
    expect(gh[2]!.id).toBe('gh-prod');
    const copy = gh[1]!.id;
    expect(copy).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(rows(db, `SELECT operator, future FROM label_rules WHERE id = '${copy}'`)).toEqual([
      { operator: 'or', future: 'never' },
    ]);
    expect(
      rows(
        db,
        `SELECT position, field, glob, negated FROM label_rule_conditions WHERE rule_id = '${copy}'`,
      ),
    ).toEqual([{ position: 1, field: 'name', glob: 'acme/secret*', negated: 0 }]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('in a dry run, counts the rules into no label before and into Unsorted after, none lost', () => {
    const outcome = dryRun(db, shipped, MIGRATION_REPORTS);
    expect(outcome.stopped).toEqual([]);
    const section = outcome.sections.find((s) => s.label.startsWith('0074'))!;
    expect(valueOf(section.before, 'rules')).toBe(4);
    expect(valueOf(section.before, 'rules in no label')).toBe(2);
    expect(valueOf(section.after, 'rules')).toBe(5);
    expect(valueOf(section.after, 'rules into Unsorted')).toBe(3);
    expect(section.stopped).toEqual([]);
  });

  it('refuses from then on a rule with no label', () => {
    migrate();
    expect(() => rule('later', 'acc-sb', 9, null, 'x')).toThrow(/NOT NULL/);
  });

  it('stops by its guard on a rule in no label on an account with no resource and no label', () => {
    db.exec(`
      INSERT INTO accounts (id, service, display_name, status, created_at, updated_at)
      VALUES ('acc-bare', 'github', 'Bare', 'active', '${AT}', '${AT}');
    `);
    rule('bare-none', 'acc-bare', 1, null, 'acme/*');
    expect(dryRun(db, shipped, MIGRATION_REPORTS).stopped).toEqual([
      '0074_rules_into_unsorted failed: SQLITE_CONSTRAINT_CHECK (details withheld)',
    ]);
    expect(migrate).toThrow(/rule_in_no_label_on_an_account_with_no_resource_and_no_label/);
    expect(version(db)).toBe(RULES_INTO_UNSORTED - 1);
    expect(rows(db, "SELECT id, label_id FROM label_rules WHERE account_id = 'acc-bare'")).toEqual([
      { id: 'bare-none', label_id: null },
    ]);
  });
});
