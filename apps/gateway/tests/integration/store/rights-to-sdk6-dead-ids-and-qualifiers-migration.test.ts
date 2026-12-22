/**
 * Migration 0083 after its first dry run on the gateways (Refacto, 2026-12-22):
 *
 *   - the ids a plugin dropped from its 5.x record before alpha.54 (Notion 0.3.0, Vercel 5.0.0),
 *     still held by stored rights, drop (tombe): no tool reaches them since, so a rename would
 *     widen; they no longer stop the migration as ids no table knows;
 *   - a qualified right (`stripe[live].refund-create`) on a label of the qualifier's own type
 *     whose every rule fixes the qualifier's value is the action on that label, which widens
 *     nothing (Stripe's preset `live-and-test` wrote those labels); on any other narrower label
 *     it drops, as before.
 *
 * Handbook plugin-sdk-6-porting, "The migration" and "Qualified rights".
 */
import { describe, expect, it } from 'vitest';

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
