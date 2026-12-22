/**
 * Migration 0083 after its first dry run on the gateways (Refacto, 2026-12-22):
 *
 *   - the ids a plugin dropped from its 5.x record before alpha.54 (Notion 0.3.0, Vercel 5.0.0),
 *     still held by stored rights, drop (tombe): no tool reaches them since, so a rename would
 *     widen; they no longer stop the migration as ids no table knows;
 *   - a qualified right (`stripe[live].refund-create`) on a label of the qualifier's own type
 *     whose every rule fixes the qualifier's value is the action on that label, which widens
 *     nothing (Stripe's preset `live-and-test` wrote those labels); on any other narrower label
 *     it drops, as before;
 *   - a qualified right held on root, when the account already has the qualifier label's name
 *     at its type, every rule fixing the value and no other label's rule before them, goes to
 *     that label, never wider: it drops when the label holds the action or a mission picks the
 *     label without the root, and the missions picking the root alone lose it, counted by id in
 *     the dry run. Any other label of that name stops the migration, with what to rename (P915,
 *     option A, Renaud 2026-12-22; (a) for the stop, Refacto 2026-12-22).
 *
 * Handbook plugin-sdk-6-porting, "The migration" and "Qualified rights".
 */
import { describe, expect, it } from 'vitest';

import { dryRun } from '../../../src/server/migration-dry-run/cli.ts';
import type { ReportLine } from '../../../src/server/migration-dry-run/report-lines.ts';
import { MIGRATION_REPORTS } from '../../../src/server/migration-dry-run/reports.ts';
import { loadMigrations } from '../../../src/server/store/migrate.ts';
import { StoreBefore0083 } from '../../support/store/migration-0083';

const DAY = 86_400;

/** The ids no tool reached on alpha.54, held by rights stored before. */
const DEAD_IDS = [
  ['notion', 'notion.block-delete'],
  ['notion', 'notion.block-update'],
  ['notion', 'notion.content-append'],
  ['notion', 'notion.entry-update'],
  ['notion', 'notion.root-trash'],
  ['vercel', 'vercel.toolbar-write'],
] as const;

/** A rule of `label` at `position`, with its conditions `[field, glob, negated]`. */
function rule(
  s: StoreBefore0083,
  account: string,
  id: string,
  position: number,
  label: string,
  operator: 'and' | 'or',
  conditions: readonly (readonly [string, string, 0 | 1])[],
): void {
  s.run(
    `INSERT INTO label_rules (id, account_id, position, label_id, operator, created_at)
     VALUES (?, ?, ?, ?, ?, '2026-12-01T08:00:00.000Z')`,
    id,
    account,
    position,
    label,
    operator,
  );
  conditions.forEach(([field, glob, negated], i) => {
    s.run(
      `INSERT INTO label_rule_conditions (rule_id, position, field, glob, negated) VALUES (?, ?, ?, ?, ?)`,
      id,
      i + 1,
      field,
      glob,
      negated,
    );
  });
}

/** A Stripe account with a label `live` at `mode` holding a qualified right on the live side. */
function stripeLive(): StoreBefore0083 {
  return new StoreBefore0083()
    .account('st', 'stripe')
    .root('st-root', 'st')
    .label('st-live', 'st', 'live', 'mode')
    .right('st-live', 'stripe[live].refund-create', 'approval', 3, DAY)
    .mission('m', 'st')
    .pick('m', 'st', 'st-live');
}

describe('migration 0083: ids dropped from a 5.x record before alpha.54', () => {
  for (const [service, id] of DEAD_IDS) {
    it(`drops a right on ${id}, an id no tool reaches, and does not stop on it`, () => {
      const level = service === 'notion' ? 'space' : 'project';
      const s = new StoreBefore0083()
        .account('a', service)
        .root('a-root', 'a')
        .label('a-l', 'a', 'work', level)
        .right('a-l', id)
        .right('a-root', id);
      s.migrate();
      expect(s.rightsOf('a-l')).toEqual([]);
      expect(s.rightsOf('a-root')).toEqual([]);
    });
  }
});

describe('migration 0083: a qualified right on a label of its qualifier type', () => {
  it('is the action on that label when its one rule is the qualifier (preset live-and-test)', () => {
    const s = stripeLive();
    rule(s, 'st', 'r1', 1, 'st-live', 'or', [['mode', 'live', 0]]);
    s.migrate();
    expect(s.rightsOf('st-live')).toEqual([
      { risk: 'stripe.refund-create', gate: 'approval', quota: 3, period: DAY },
    ]);
    expect(s.picksOf('m', 'st')).toEqual(['st-live']);
    expect(s.labelNamed('st', 'test')).toBeUndefined();
  });

  it('is the action on that label when each of its rules is an `and` naming the qualifier', () => {
    const s = stripeLive();
    rule(s, 'st', 'r1', 1, 'st-live', 'and', [
      ['mode', 'live', 0],
      ['identifier', 'acct_*', 0],
    ]);
    rule(s, 'st', 'r2', 2, 'st-live', 'or', [['mode', 'live', 0]]);
    s.migrate();
    expect(s.rightsOf('st-live').map((r) => r.risk)).toEqual(['stripe.refund-create']);
  });

  it('drops when one rule of the label could sort another mode in (an `or` beside the qualifier)', () => {
    const s = stripeLive();
    rule(s, 'st', 'r1', 1, 'st-live', 'or', [
      ['mode', 'live', 0],
      ['identifier', 'acct_*', 0],
    ]);
    s.migrate();
    expect(s.rightsOf('st-live')).toEqual([]);
  });

  it('drops when a second rule of the label does not fix the qualifier', () => {
    const s = stripeLive();
    rule(s, 'st', 'r1', 1, 'st-live', 'or', [['mode', 'live', 0]]);
    rule(s, 'st', 'r2', 2, 'st-live', 'or', [['mode', '*', 0]]);
    s.migrate();
    expect(s.rightsOf('st-live')).toEqual([]);
  });

  it('drops when the condition is negated or names the other value', () => {
    const negated = stripeLive();
    rule(negated, 'st', 'r1', 1, 'st-live', 'or', [['mode', 'live', 1]]);
    negated.migrate();
    expect(negated.rightsOf('st-live')).toEqual([]);
    const other = stripeLive();
    rule(other, 'st', 'r1', 1, 'st-live', 'or', [['mode', 'test', 0]]);
    other.migrate();
    expect(other.rightsOf('st-live')).toEqual([]);
  });

  it('drops when the label has no rule (it sorts nothing it could vouch for)', () => {
    const s = stripeLive();
    s.migrate();
    expect(s.rightsOf('st-live')).toEqual([]);
  });

  it('drops on a label of another type than its qualifier (Vercel: a project label, the environment qualified)', () => {
    const s = new StoreBefore0083()
      .account('vc', 'vercel')
      .root('vc-root', 'vc')
      .label('vc-web', 'vc', 'web', 'project')
      .right('vc-web', 'vercel[prod].deploy');
    rule(s, 'vc', 'r1', 1, 'vc-web', 'or', [['name', 'production', 0]]);
    s.migrate();
    expect(s.rightsOf('vc-web')).toEqual([]);
  });
});

/** The 0083 lines of a dry run that does not stop. */
function reportOf(s: StoreBefore0083): readonly ReportLine[] {
  const outcome = dryRun(s.db, loadMigrations(), MIGRATION_REPORTS);
  expect(outcome.stopped).toEqual([]);
  return outcome.sections.find((x) => x.label.startsWith('0083_'))?.before ?? [];
}

const losses = (lines: readonly ReportLine[]) =>
  lines.filter((l) => l.label.startsWith('stripe root qualified rights a mission loses'));

/**
 * A Stripe account whose root holds `stripe[live].refund-create`, and the label `live` the
 * owner already has at `mode`, sorting only live resources; mission `m` picks both.
 */
function stripeRootAndLive(): StoreBefore0083 {
  const s = new StoreBefore0083()
    .account('st', 'stripe')
    .root('st-root', 'st')
    .label('st-live', 'st', 'live', 'mode')
    .right('st-root', 'stripe[live].refund-create', 'approval', 3, DAY)
    .mission('m', 'st')
    .pick('m', 'st', 'st-root')
    .pick('m', 'st', 'st-live');
  rule(s, 'st', 'r1', 1, 'st-live', 'or', [['mode', 'live', 0]]);
  return s;
}

describe('migration 0083: a root qualified right whose label name the account already has', () => {
  it('goes to that label when it sorts only the qualifier and its missions all pick the root, writing no label', () => {
    const s = stripeRootAndLive();
    const lines = reportOf(s);
    expect(losses(lines)).toEqual([]);
    s.migrate();
    expect(s.rightsOf('st-live')).toEqual([
      { risk: 'stripe.refund-create', gate: 'approval', quota: 3, period: DAY },
    ]);
    expect(s.rulesOf('st-live')).toEqual([{ field: 'mode', glob: 'live' }]);
    expect(
      s
        .all<{ n: number }>(
          "SELECT COUNT(*) AS n FROM labels WHERE account_id = 'st' AND name = 'live'",
        )
        .map((r) => r.n),
    ).toEqual([1]);
  });

  it('is not given to a mission that picks the root without the label, which the dry run counts by id', () => {
    const s = stripeRootAndLive().mission('m2', 'st').pick('m2', 'st', 'st-root');
    expect(losses(reportOf(s))).toEqual([
      {
        label: 'stripe root qualified rights a mission loses, reused: mission m2, account st',
        value: 1,
      },
    ]);
    s.migrate();
    expect(s.picksOf('m2', 'st')).not.toContain('st-live');
    expect(s.missionRights('m2', 'st').has('stripe.refund-create')).toBe(false);
    expect(s.missionRights('m', 'st').get('stripe.refund-create')).toMatchObject({ quota: 3 });
  });

  it("drops when a mission picks the label without the root (it would widen), the root's missions counted", () => {
    const s = stripeRootAndLive().mission('m3', 'st').pick('m3', 'st', 'st-live');
    expect(losses(reportOf(s))).toEqual([
      {
        label: 'stripe root qualified rights a mission loses, widens: mission m, account st',
        value: 1,
      },
    ]);
    s.migrate();
    expect(s.rightsOf('st-live')).toEqual([]);
  });

  it('drops when the label already holds the action, which keeps its own right', () => {
    const s = stripeRootAndLive().right('st-live', 'stripe.refund-create', 'auto', 9, DAY);
    expect(losses(reportOf(s))).toEqual([]);
    s.migrate();
    expect(s.rightsOf('st-live')).toEqual([
      { risk: 'stripe.refund-create', gate: 'auto', quota: 9, period: DAY },
    ]);
  });

  it("stops when a rule of another label of the type comes before the label's first rule, saying what to rename", () => {
    const s = stripeRootAndLive().label('st-all', 'st', 'all-modes', 'mode');
    s.run('UPDATE label_rules SET position = 2 WHERE id = ?', 'r1');
    rule(s, 'st', 'r0', 1, 'st-all', 'or', [['mode', '*', 0]]);
    expect(dryRun(s.db, loadMigrations(), MIGRATION_REPORTS).stopped).toEqual([
      '0083_rights_to_sdk6: account st: the mode label the migration writes for a qualifier is taken by label st-live: after a rule of label st-all; rename that label before the update',
    ]);
    expect(() => s.migrate()).toThrow(/no_label_name_taken/);
  });

  it('stops when the label of that name sorts something else, has no rule, or is of another type', () => {
    const other = stripeRootAndLive();
    other.run("UPDATE label_rule_conditions SET glob = 'test' WHERE rule_id = 'r1'");
    expect(() => other.migrate()).toThrow(/no_label_name_taken/);
    const none = stripeRootAndLive();
    none.run("DELETE FROM label_rule_conditions WHERE rule_id = 'r1'");
    none.run("DELETE FROM label_rules WHERE id = 'r1'");
    expect(() => none.migrate()).toThrow(/no_label_name_taken/);
    const elsewhere = new StoreBefore0083()
      .account('vc', 'vercel')
      .root('vc-root', 'vc')
      .label('vc-prod', 'vc', 'production', 'project')
      .right('vc-root', 'vercel[prod].deploy');
    rule(elsewhere, 'vc', 'r1', 1, 'vc-prod', 'or', [['name', 'production', 0]]);
    expect(() => elsewhere.migrate()).toThrow(/no_label_name_taken/);
  });

  const stoppedBy = (s: StoreBefore0083) =>
    dryRun(s.db, loadMigrations(), MIGRATION_REPORTS).stopped;
  /** The stop line of one label of the name the migration writes: its id, never its name. */
  const takenLine = (account: string, type: string, madeFor: string, label: string, why: string) =>
    `0083_rights_to_sdk6: account ${account}: the ${type} label the migration writes for a ${madeFor} is taken by label ${label}: ${why}; rename that label before the update`;

  it('names a label of that name at another type by its id and its type', () => {
    const s = new StoreBefore0083()
      .account('vc', 'vercel')
      .root('vc-root', 'vc')
      .label('vc-prod', 'vc', 'production', 'project')
      .right('vc-root', 'vercel[prod].deploy');
    expect(stoppedBy(s)).toEqual([
      takenLine('vc', 'environment', 'qualifier', 'vc-prod', 'at the type project'),
    ]);
  });

  it('names a label of that name with no rule', () => {
    const s = stripeRootAndLive();
    s.run("DELETE FROM label_rule_conditions WHERE rule_id = 'r1'");
    s.run("DELETE FROM label_rules WHERE id = 'r1'");
    expect(stoppedBy(s)).toEqual([takenLine('st', 'mode', 'qualifier', 'st-live', 'no rule')]);
  });

  it('names a label of that name whose rule does not fix the qualifier', () => {
    const s = stripeRootAndLive();
    s.run("UPDATE label_rule_conditions SET glob = 'test' WHERE rule_id = 'r1'");
    expect(stoppedBy(s)).toEqual([
      takenLine('st', 'mode', 'qualifier', 'st-live', 'a rule that does not fix mode = live'),
    ]);
  });

  it('names a label of the name of a zone label, which is never reused', () => {
    const s = new StoreBefore0083()
      .account('ol', 'outlook')
      .root('ol-root', 'ol')
      .resource('ol-box', 'ol', 'mailbox', { internal_domains: ['acme.example'] })
      .label('ol-mail', 'ol', 'mail', 'mailbox')
      .label('ol-int', 'ol', 'internal', 'mailbox')
      .right('ol-mail', 'outlook.send-to-zone-internal')
      .mission('m', 'ol')
      .pick('m', 'ol', 'ol-mail');
    expect(stoppedBy(s)).toEqual([
      takenLine('ol', 'correspondent', 'zone', 'ol-int', 'only a qualifier label is ever reused'),
    ]);
  });
});
