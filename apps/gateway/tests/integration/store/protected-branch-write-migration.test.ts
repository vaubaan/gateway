/**
 * Migration 0085 — a write on a protected GitHub branch is an action of its own (GitHub 9.0.0;
 * intent "Keep protected branches behind their own action", P934). No access widens and no
 * gateway stops working: a GitHub label holding `github.branch-write` that may hold a protected
 * branch (0083's notion: a protected name, a branch GitHub protects, the default branch, or no
 * rule ruling them out) gets `github.protected-branch-write` with the same ask, limit and
 * period; a label whose rules rule them out does not, nor does a label without the branch
 * write. The dry run counts both, stops on a widening, and names the narrowed labels as its
 * decided loss.
 */
import { describe, expect, it } from 'vitest';

import { dryRun } from '../../../src/server/migration-dry-run/cli.ts';
import { MIGRATION_REPORTS, valueOf } from '../../../src/server/migration-dry-run/reports.ts';
import { loadMigrations } from '../../../src/server/store/migrate.ts';
import { StoreBefore0083 } from '../../support/store/migration-0083.ts';

const PROTECTED_BRANCH_WRITE = 85;
const DAY = 86_400;
const AT = '2026-12-24T08:00:00.000Z';

type Condition = readonly [field: string, glob: string, negated?: 1];
type Rule = readonly [operator: 'and' | 'or', conditions: readonly Condition[]];

/** A store migrated through 0083 (the rights already SDK 6), seeded as R3 left a gateway. */
class StoreAt0083 extends StoreBefore0083 {
  private rules = 0;

  constructor() {
    super();
    this.migrateThrough(83);
    this.account('gh', 'github').root('gh-root', 'gh');
  }

  /** A branch label of `gh` sorted by `rules`, holding `rights`. */
  branchLabel(id: string, rules: readonly Rule[]): this {
    this.label(id, 'gh', id, 'branch');
    for (const [operator, conditions] of rules) {
      const rule = `r${++this.rules}`;
      this.run(
        `INSERT INTO label_rules (id, account_id, position, label_id, operator, created_at)
         VALUES (?, 'gh', ?, ?, ?, ?)`,
        rule,
        this.rules,
        id,
        operator,
        AT,
      );
      conditions.forEach(([field, glob, negated], j) =>
        this.run(
          `INSERT INTO label_rule_conditions (rule_id, position, field, glob, negated) VALUES (?, ?, ?, ?, ?)`,
          rule,
          j + 1,
          field,
          glob,
          negated ?? 0,
        ),
      );
    }
    return this;
  }

  /** A branch the account lists, with its protection at GitHub and its default mark. */
  branch(name: string, protection: 'protected' | 'unprotected', isDefault = false): this {
    this.run(
      `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at, level,
         fields_json, metadata_json)
       VALUES (?, 'gh', ?, ?, ?, 'branch', ?, ?)`,
      `gh-${name}`,
      `acme/web:${name}`,
      name,
      AT,
      JSON.stringify({ protection }),
      JSON.stringify({ repository: 'acme/web', default: isDefault }),
    );
    return this;
  }

  run0085(): void {
    this.migrateThrough(PROTECTED_BRANCH_WRITE);
  }
}

const WORK: readonly Rule[] = [
  [
    'or',
    [
      ['name', 'feat/*'],
      ['name', 'fix/*'],
    ],
  ],
];
const PROTECTED: readonly Rule[] = [
  [
    'or',
    [
      ['name', 'main'],
      ['name', 'release/*'],
      ['protection', 'protected'],
    ],
  ],
];

describe('migration 0085: github.protected-branch-write where github.branch-write may reach a protected branch', () => {
  it('gives the Protected label the new action with the branch write’s ask, limit and period', () => {
    const s = new StoreAt0083()
      .branchLabel('protected', PROTECTED)
      .right('protected', 'github.branch-write', 'auto', 7, 3600)
      .right('protected', 'github.read-code');
    s.run0085();
    expect(s.rightsOf('protected')).toEqual([
      { risk: 'github.branch-write', gate: 'auto', quota: 7, period: 3600 },
      { risk: 'github.protected-branch-write', gate: 'auto', quota: 7, period: 3600 },
      { risk: 'github.read-code', gate: 'auto', quota: 10, period: DAY },
    ]);
  });

  it.each<[string, readonly Rule[], ...Parameters<StoreAt0083['branch']>[]]>([
    ['a rule naming main', [['or', [['name', 'main']]]]],
    ['a release/* pattern', [['or', [['name', 'release/*']]]]],
    ['a catch-all name', [['or', [['name', '*']]]]],
    ['a glob it cannot read (a ?)', [['or', [['name', 'feat?x']]]]],
    ['no rule at all', []],
    [
      'a negated protection',
      [
        [
          'and',
          [
            ['name', 'feat/*'],
            ['protection', 'unprotected', 1],
          ],
        ],
      ],
    ],
    ['a name matching a branch GitHub protects', WORK, ['feat/locked', 'protected']],
    [
      'a name matching the default branch',
      [['or', [['name', 'develop']]]],
      ['develop', 'unprotected', true],
    ],
  ])(
    'gives it to a label whose rules may take a protected branch: %s',
    (_what, rules, ...listed) => {
      const s = new StoreAt0083();
      for (const branch of listed) s.branch(...branch);
      s.branchLabel('l', rules).right('l', 'github.branch-write', 'approval', 4, DAY);
      s.run0085();
      expect(s.rightsOf('l')).toContainEqual({
        risk: 'github.protected-branch-write',
        gate: 'approval',
        quota: 4,
        period: DAY,
      });
    },
  );

  it.each<[string, readonly Rule[]]>([
    ['the Work rules', WORK],
    [
      'an and rule asking an unprotected working branch',
      [
        [
          'and',
          [
            ['name', 'feat/*'],
            ['protection', 'unprotected'],
          ],
        ],
      ],
    ],
    ['a branch placed by hand', [['or', [['name', 'feat/checkout']]]]],
  ])('does not give it to a label whose rules rule them out: %s', (_what, rules) => {
    const s = new StoreAt0083()
      .branch('main', 'protected', true)
      .branch('feat/checkout', 'unprotected')
      .branchLabel('l', rules)
      .right('l', 'github.branch-write');
    s.run0085();
    expect(s.rightsOf('l').map((r) => r.risk)).toEqual(['github.branch-write']);
  });

  it('gives it to no label without the branch write, and keeps a right already there', () => {
    const s = new StoreAt0083()
      .branchLabel('reader', PROTECTED)
      .right('reader', 'github.read-code')
      .branchLabel('held', PROTECTED)
      .right('held', 'github.branch-write', 'auto', 9)
      .right('held', 'github.protected-branch-write', 'approval', 1);
    s.run0085();
    expect(s.rightsOf('reader').map((r) => r.risk)).toEqual(['github.read-code']);
    expect(s.rightsOf('held')).toContainEqual({
      risk: 'github.protected-branch-write',
      gate: 'approval',
      quota: 1,
      period: DAY,
    });
  });

  it('in a dry run, counts the labels given it and names the narrowed ones as a loss', () => {
    const s = new StoreAt0083()
      .branchLabel('protected', PROTECTED)
      .right('protected', 'github.branch-write')
      .branchLabel('work', WORK)
      .right('work', 'github.branch-write');
    const outcome = dryRun(s.db, loadMigrations(), MIGRATION_REPORTS);
    expect(outcome.stopped).toEqual([]);
    const section = outcome.sections.find((x) => x.label.startsWith('0085'))!;
    expect(valueOf(section.before, 'GitHub labels holding github.branch-write')).toBe(2);
    expect(
      valueOf(
        section.after,
        'GitHub labels holding github.protected-branch-write and github.branch-write',
      ),
    ).toBe(1);
    expect(section.stopped).toEqual([]);
    expect(section.losses).toEqual([
      'GitHub labels holding github.branch-write without github.protected-branch-write (they write working branches only): 1',
    ]);
  });

  it('in a dry run, stops when a label would hold the new action without the branch write', () => {
    const report = MIGRATION_REPORTS.find((r) => r.version === PROTECTED_BRANCH_WRITE)!;
    const label = 'GitHub labels holding github.protected-branch-write without github.branch-write';
    const lines = (n: number, rights: number) => [
      { label, value: n },
      { label: 'label rights', value: rights },
    ];
    expect(report.stopped(lines(0, 5), lines(1, 6))).toEqual([
      `${label}: 0 before, 1 after`,
      'label rights: 5 before, 6 after, where 0 protected-branch writes were added',
    ]);
  });
});
