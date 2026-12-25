/**
 * The dry-run report of migration 0083 after its first run on the gateways (Refacto,
 * 2026-12-22; handbook migration-dry-run):
 *
 *   - an unknown id stops it on one line per account and id, with the number of labels holding
 *     it, never once per label;
 *   - it gives counts and the ids of accounts and missions, never a label's name: a label of a
 *     name it writes already taken is named by its id, with the condition of reuse it fails
 *     (one test per condition in rights-to-sdk6-dead-ids-and-qualifiers-migration), a zone
 *     label left out by its type;
 *   - the rights 0083 drops that let calls pass on alpha.54 (5.x decided them on the label that
 *     held them) are counted per plugin and per mission and account: a Vercel project label
 *     holding `deploy`, now on the environment; a right qualified on a narrower label. A right
 *     that never served (a repository action on a branch label) is not among them, nor a right
 *     on Gmail's root, which alpha.54 never asked (a call went to the one mailbox's labels);
 *   - option S1 applied (Renaud, 2026-12-23): it counts per mission the root qualified rights
 *     kept by giving a mission the label they go to, and names the missions S1 does not cover;
 *   - it gives the rights stored before 0083 and how long 0083 took on the copy, so a run on a
 *     gateway's copy tells what its start will cost;
 *   - it reads the migration's definitions as temporary tables it creates once, only in TEMP,
 *     and drops before the migration runs, even when one of its queries fails.
 */
import { describe, expect, it } from 'vitest';

import { dryRun, formatOutcome } from '../../../src/server/migration-dry-run/cli.ts';
import { REPORT_0083 } from '../../../src/server/migration-dry-run/report-0083.ts';
import type {
  MigrationReport,
  ReportLine,
} from '../../../src/server/migration-dry-run/report-lines.ts';
import { MIGRATION_REPORTS } from '../../../src/server/migration-dry-run/reports.ts';
import { loadMigrations } from '../../../src/server/store/migrate.ts';
import { StoreBefore0083 } from '../../support/store/migration-0083';

const run = (s: StoreBefore0083) => dryRun(s.db, loadMigrations(), MIGRATION_REPORTS);

function before(s: StoreBefore0083): readonly ReportLine[] {
  const outcome = run(s);
  expect(outcome.stopped).toEqual([]);
  return outcome.sections.find((x) => x.label.startsWith('0083_'))?.before ?? [];
}

const valueOf = (lines: readonly ReportLine[], label: string) =>
  lines.find((l) => l.label === label)?.value;

const DAY = 86_400;

/** A rule of one label, its conditions joined by `or`. */
function rule(
  s: StoreBefore0083,
  account: string,
  id: string,
  position: number,
  label: string,
  conditions: readonly (readonly [string, string, 0 | 1])[],
): void {
  s.run(
    `INSERT INTO label_rules (id, account_id, position, label_id, operator, created_at)
     VALUES (?, ?, ?, ?, 'or', '2026-12-01T08:00:00.000Z')`,
    id,
    account,
    position,
    label,
  );
  conditions.forEach(([field, glob, negated], i) =>
    s.run(
      `INSERT INTO label_rule_conditions (rule_id, position, field, glob, negated) VALUES (?, ?, ?, ?, ?)`,
      id,
      i + 1,
      field,
      glob,
      negated,
    ),
  );
}

describe('the dry-run report of migration 0083', () => {
  it('names an unknown id once per account, with the number of labels holding it', () => {
    const s = new StoreBefore0083()
      .account('gh', 'github')
      .root('gh-root', 'gh')
      .label('gh-main', 'gh', 'main', 'branch')
      .right('gh-root', 'github.made-up')
      .right('gh-main', 'github.made-up');
    expect(run(s).stopped).toEqual([
      '0083_rights_to_sdk6: account gh: a right on github.made-up, an id no table and no action knows, on 2 labels',
    ]);
  });

  it('counts a label name already taken per account, never naming it', () => {
    const s = new StoreBefore0083()
      .account('vc', 'vercel')
      .root('vc-root', 'vc')
      .label('vc-prod', 'vc', 'production', 'project')
      .label('vc-prev', 'vc', 'preview', 'project')
      .right('vc-root', 'vercel[prod].deploy')
      .right('vc-root', 'vercel[preview].deploy');
    const stopped = run(s).stopped;
    expect(stopped).toEqual([
      '0083_rights_to_sdk6: account vc: the environment label the migration writes for a qualifier is taken by label vc-prev: at the type project; rename that label before the update',
      '0083_rights_to_sdk6: account vc: the environment label the migration writes for a qualifier is taken by label vc-prod: at the type project; rename that label before the update',
    ]);
    expect(stopped.join('\n')).not.toMatch(/production|preview/);
  });

  it('names a zone label left out by its type, never its name', () => {
    const s = new StoreBefore0083()
      .account('ol', 'outlook')
      .root('ol-root', 'ol')
      .resource('ol-box', 'ol', 'mailbox', { internal_domains: ['acme.example'] })
      .label('ol-mail', 'ol', 'mail', 'mailbox')
      .label('ol-other', 'ol', 'other', 'mailbox')
      .right('ol-mail', 'outlook.send-to-zone-internal')
      .right('ol-other', 'outlook.read-mailbox')
      .mission('both', 'ol')
      .pick('both', 'ol', 'ol-mail')
      .pick('both', 'ol', 'ol-other');
    const lines = before(s);
    expect(valueOf(lines, 'outlook zone labels of type correspondent left out: mission both')).toBe(
      1,
    );
    expect(JSON.stringify(lines)).not.toContain('internal');
  });

  it('counts, per mission and account, the rights that served in 5.x and drop', () => {
    const s = new StoreBefore0083()
      .account('vc', 'vercel')
      .root('vc-root', 'vc')
      .label('vc-web', 'vc', 'web', 'project')
      // Unqualified, on an id qualified in 5.x: served no call on alpha.54 (an id touched with an
      // env was qualified, one without refused), so dropped, never counted as served.
      .right('vc-web', 'vercel.deploy')
      .right('vc-web', 'vercel.env-var-write')
      .right('vc-web', 'vercel[prod].deploy') // qualified on a narrower label
      .right('vc-web', 'vercel.read-project') // kept
      .account('gh', 'github')
      .root('gh-root', 'gh')
      .label('gh-main', 'gh', 'main', 'branch')
      .right('gh-main', 'github.issue-write') // a repository action on a branch: never served
      .right('gh-root', 'github.read-code') // a branch action on root: never served
      .mission('m', 'vc', 'gh')
      .pick('m', 'vc', 'vc-web')
      .pick('m', 'gh', 'gh-main')
      .pick('m', 'gh', 'gh-root');
    const lines = before(s);
    expect(
      lines.filter((l) => l.label.includes('served in 5.x')).map((l) => [l.label, l.value]),
    ).toEqual([
      ['vercel rights that served in 5.x and drop, qualified on a narrower label', 1],
      [
        'vercel rights that served in 5.x and drop, qualified on a narrower label: mission m, account vc (vercel.deploy)',
        1,
      ],
    ]);
    expect(valueOf(lines, 'vercel rights outside their label level, dropped')).toBe(2);
    expect(valueOf(lines, 'github rights outside their label level, dropped')).toBe(2);
  });

  it('says the rights that served in 5.x and drop as decided losses, apart from the verdict, never a stop', () => {
    const s = new StoreBefore0083()
      .account('vc', 'vercel')
      .root('vc-root', 'vc')
      .label('vc-web', 'vc', 'web', 'project')
      .right('vc-web', 'vercel[prod].deploy')
      .right('vc-web', 'vercel.read-project')
      .mission('m', 'vc')
      .pick('m', 'vc', 'vc-web');
    const outcome = run(s);
    expect(outcome.stopped).toEqual([]);
    expect(formatOutcome(outcome)).toContain(
      [
        'Decided losses, taken away by design and not a reason to stop:',
        '  - 0083_rights_to_sdk6: vercel rights that served in 5.x and drop, qualified on a narrower label: 1',
        '',
        'Verdict: may go on, with the decided losses above.',
      ].join('\n'),
    );
  });

  it('counts a Stripe right kept on its label, and one on a label sorting more as served and dropped', () => {
    const s = new StoreBefore0083()
      .account('st', 'stripe')
      .root('st-root', 'st')
      .label('st-live', 'st', 'live', 'mode')
      .label('st-all', 'st', 'all', 'mode')
      .right('st-live', 'stripe[live].refund-create')
      .right('st-all', 'stripe[live].payout-create')
      .mission('m', 'st')
      .pick('m', 'st', 'st-live')
      .pick('m', 'st', 'st-all');
    for (const [id, position, label, glob] of [
      ['r1', 1, 'st-live', 'live'],
      ['r2', 2, 'st-all', '*'],
    ] as const) {
      s.run(
        `INSERT INTO label_rules (id, account_id, position, label_id, operator, created_at)
         VALUES (?, 'st', ?, ?, 'or', '2026-12-01T08:00:00.000Z')`,
        id,
        position,
        label,
      );
      s.run(
        `INSERT INTO label_rule_conditions (rule_id, position, field, glob, negated) VALUES (?, 1, 'mode', ?, 0)`,
        id,
        glob,
      );
    }
    const lines = before(s);
    expect(
      valueOf(lines, 'stripe qualified rights kept on their label, which sorts only the qualifier'),
    ).toBe(1);
    expect(
      valueOf(
        lines,
        'stripe rights that served in 5.x and drop, qualified on a narrower label: mission m, account st (stripe.payout-create)',
      ),
    ).toBe(1);
  });

  it('gives the rights stored before 0083, every account, and how long 0083 took on the copy', () => {
    const s = new StoreBefore0083()
      .account('gh', 'github')
      .root('gh-root', 'gh')
      .label('gh-main', 'gh', 'main', 'branch')
      .right('gh-root', 'github.create-pr')
      .right('gh-main', 'github.feature-branch-write')
      .account('st', 'stripe')
      .root('st-root', 'st')
      .right('st-root', 'stripe.read-balance');
    const outcome = run(s);
    const section = outcome.sections.find((x) => x.label.startsWith('0083_'));
    expect(valueOf(section?.before ?? [], 'rights stored before 0083, every account')).toBe(3);
    expect(section?.ms).toEqual(expect.any(Number));
    expect(formatOutcome(outcome)).toMatch(
      /## 0083_rights_to_sdk6\n(?: {2}.*\n)*? {2}took {3}\d+ ms on the copy\n/,
    );
  });
  it('never counts as served a right held without a qualifier on an id qualified at alpha.54, on Gmail and Stripe', () => {
    const s = new StoreBefore0083()
      .account('gm', 'gmail')
      .resource('gm-box', 'gm', 'mailbox')
      .root('gm-root', 'gm')
      // qualified_by correspondent at alpha.54: an unlabelled recipient was gmail[unlabelled].send-to
      .right('gm-root', 'gmail.send-to')
      .right('gm-root', 'gmail.read-from')
      .account('st', 'stripe')
      .root('st-root', 'st')
      .label('st-all', 'st', 'all', 'mode')
      // acceptable_in_envs [test, live]: a call on a mode was stripe[live].refund-create
      .right('st-all', 'stripe.refund-create')
      .right('st-all', 'stripe[live].payout-create')
      .mission('m', 'gm', 'st')
      .pick('m', 'gm', 'gm-root')
      .pick('m', 'st', 'st-all');
    rule(s, 'st', 'r1', 1, 'st-all', [['mode', '*', 0]]);
    const served = before(s)
      .filter((l) => l.label.includes('served in 5.x'))
      .map((l) => [l.label, l.value]);
    expect(served).toEqual([
      ['stripe rights that served in 5.x and drop, qualified on a narrower label', 1],
      [
        'stripe rights that served in 5.x and drop, qualified on a narrower label: mission m, account st (stripe.payout-create)',
        1,
      ],
    ]);
  });

  it('prints the three typing totals even at 0, so a 0 is read', () => {
    const lines = before(new StoreBefore0083().account('vc', 'vercel').root('vc-root', 'vc'));
    expect(
      [
        'resources stored without a type, typed by 0083',
        'resources stored without a type 0083 cannot tell, left without one',
        'resources given a field from their metadata',
      ].map((label) => valueOf(lines, label)),
    ).toEqual([0, 0, 0]);
  });

  it('counts, per account, the correspondent labels and their pieces converted to no rule', () => {
    const s = new StoreBefore0083()
      .account('gm', 'gmail')
      .resource('gm-box', 'gm', 'mailbox')
      .root('gm-root', 'gm')
      .accountLabel(
        'al-p',
        'gm',
        'correspondent',
        'partners',
        'user',
        '*@acme.example, *@*.wide.example',
      )
      .accountLabel('al-w', 'gm', 'correspondent', 'webmail', 'user', '*@gmail.com');
    const lines = before(s);
    expect(valueOf(lines, 'gmail correspondent labels: account gm')).toBe(2);
    expect(
      valueOf(lines, 'gmail correspondent pieces converted to no rule, not-converted: account gm'),
    ).toBe(1);
    expect(
      valueOf(lines, 'gmail correspondent pieces converted to no rule, webmail: account gm'),
    ).toBe(1);
    expect(JSON.stringify(lines)).not.toContain('partners');
  });

  /** A root qualified right the label `live` already holds, the label's own at `labelQuota`. */
  const stripeHeld = (labelQuota: number) => {
    const s = new StoreBefore0083()
      .account('st', 'stripe')
      .root('st-root', 'st')
      .label('st-live', 'st', 'live', 'mode')
      .right('st-root', 'stripe[live].refund-create', 'approval', 3, DAY)
      .right('st-live', 'stripe[live].refund-create', 'approval', labelQuota, DAY)
      .mission('m', 'st')
      .pick('m', 'st', 'st-root');
    rule(s, 'st', 'r1', 1, 'st-live', [['mode', 'live', 0]]);
    return s;
  };
  const optionS1 = (s: StoreBefore0083) =>
    before(s)
      .filter((l) => l.label.includes('option S1') || l.label.includes('a mission loses'))
      .map((l) => [l.label, l.value]);

  it('counts the root qualified rights option S1 keeps a mission, giving it the label they go to', () => {
    const s = stripeHeld(2);
    expect(optionS1(s)).toEqual([
      [
        'stripe root qualified rights kept by option S1, the mission picking the label they go to: mission m, account st',
        1,
      ],
    ]);
    s.migrate();
    expect(s.picksOf('m', 'st')).toEqual(['st-live', 'st-root']);
  });

  it('still names a mission option S1 does not cover, the label wider (a larger quota), and gives it nothing', () => {
    const s = stripeHeld(9);
    expect(optionS1(s)).toEqual([
      ['stripe root qualified rights a mission loses, held: mission m, account st', 1],
    ]);
    s.migrate();
    expect(s.picksOf('m', 'st')).toEqual(['st-root']);
  });

  it('names, per label and per mission, each action dropped because the label lacked an old id merging into it', () => {
    const s = new StoreBefore0083()
      .account('rs', 'resend')
      .root('rs-root', 'rs')
      .label('rs-news', 'rs', 'Newsletter', 'segment')
      .label('rs-old', 'rs', 'Legacy', 'segment')
      .label('rs-all', 'rs', 'Everyone', 'segment')
      // The kept ids alone: kept, the deprecated ones matched no call (MATCHED_NO_CALL_5X).
      .right('rs-news', 'resend.segment-write')
      .right('rs-news', 'resend.read-segments')
      .right('rs-old', 'resend.audience-write')
      .right('rs-old', 'resend.read-audiences')
      .right('rs-all', 'resend.segment-write')
      .right('rs-all', 'resend.audience-write')
      .mission('m', 'rs')
      .pick('m', 'rs', 'rs-news')
      .mission('n', 'rs')
      .pick('n', 'rs', 'rs-old')
      .pick('n', 'rs', 'rs-all');
    const lines = before(s);
    expect(
      lines.filter((l) => l.label.includes('the label lacked')).map((l) => [l.label, l.value]),
    ).toEqual([
      ['resend rights merging with an old id the label lacked, dropped', 2],
      [
        'resend rights merging with an old id the label lacked, dropped: account rs, label rs-old, holds resend.read-audiences, lacks resend.read-segments: resend.read-segments not granted',
        1,
      ],
      [
        'resend rights merging with an old id the label lacked, dropped: account rs, label rs-old, holds resend.audience-write, lacks resend.segment-write: resend.segment-write not granted',
        1,
      ],
      [
        'resend rights merging with an old id the label lacked, dropped: mission n, account rs, label rs-old (resend.read-segments, resend.segment-write)',
        2,
      ],
    ]);
    expect(JSON.stringify(lines)).not.toMatch(/Newsletter|Legacy|Everyone/);
    s.migrate();
    expect(s.rightsOf('rs-news').map((r) => r.risk)).toEqual([
      'resend.read-segments',
      'resend.segment-write',
    ]);
    expect(s.rightsOf('rs-old')).toEqual([]);
    expect(s.rightsOf('rs-all').map((r) => r.risk)).toEqual(['resend.segment-write']);
  });

  it('names, per label by its id and per mission, each branch-write not given because the label may hold a protected branch, with the reason', () => {
    const s = new StoreBefore0083()
      .account('gh', 'github')
      .root('gh-root', 'gh')
      .label('gh-work', 'gh', 'Work', 'branch')
      .label('gh-all', 'gh', 'Everything', 'branch')
      .label('gh-bare', 'gh', 'Bare', 'branch')
      .right('gh-work', 'github.feature-branch-write')
      .right('gh-all', 'github.feature-branch-write')
      .right('gh-bare', 'github.feature-branch-write')
      .mission('m', 'gh')
      .pick('m', 'gh', 'gh-all')
      .pick('m', 'gh', 'gh-work');
    rule(s, 'gh', 'r1', 1, 'gh-work', [
      ['name', 'feat/*', 0],
      ['name', 'fix/*', 0],
    ]);
    rule(s, 'gh', 'r2', 2, 'gh-all', [['name', 'feat/*', 0]]);
    rule(s, 'gh', 'r3', 3, 'gh-all', [['name', '*', 0]]);
    const lines = before(s);
    expect(
      lines
        .filter((l) => l.label.includes('may hold a protected branch'))
        .map((l) => [l.label, l.value]),
    ).toEqual([
      [
        'github rights not given, the label lacked the protected-branch id and may hold a protected branch',
        2,
      ],
      [
        'github rights not given, the label may hold a protected branch: account gh, label gh-all, holds github.feature-branch-write, lacks github.merge-protected, its rule at position 3 may take a protected branch: github.branch-write not granted',
        1,
      ],
      [
        'github rights not given, the label may hold a protected branch: account gh, label gh-bare, holds github.feature-branch-write, lacks github.merge-protected, it has no rule, so what it holds is not known: github.branch-write not granted',
        1,
      ],
      [
        'github rights not given, the label may hold a protected branch: mission m, account gh, label gh-all (github.branch-write)',
        1,
      ],
    ]);
    expect(JSON.stringify(lines)).not.toMatch(/Work|Everything|Bare/);
    s.migrate();
    expect(s.rightsOf('gh-work').map((r) => r.risk)).toEqual(['github.branch-write']);
    expect(s.rightsOf('gh-all')).toEqual([]);
    expect(s.rightsOf('gh-bare')).toEqual([]);
  });

  it('names, per label by its id and per mission, each branch-write given to a label whose rules may take a branch outside the 5.x feature names (option A)', () => {
    const s = new StoreBefore0083()
      .account('gh', 'github')
      .root('gh-root', 'gh')
      .label('gh-work', 'gh', 'Work', 'branch')
      .label('gh-dev', 'gh', 'Dev', 'branch')
      .label('gh-both', 'gh', 'Both', 'branch')
      .label('gh-any', 'gh', 'Anything', 'branch')
      .right('gh-work', 'github.feature-branch-write')
      .right('gh-dev', 'github.feature-branch-write')
      .right('gh-both', 'github.feature-branch-write')
      .right('gh-both', 'github.merge-protected')
      .right('gh-any', 'github.feature-branch-write')
      .right('gh-any', 'github.merge-protected')
      .right('gh-any', 'github.uncategorized-write')
      .mission('m', 'gh')
      .pick('m', 'gh', 'gh-dev')
      .pick('m', 'gh', 'gh-work');
    rule(s, 'gh', 'r1', 1, 'gh-work', [
      ['name', 'feat/*', 0],
      ['name', 'fix/*, Docs/*', 0],
    ]);
    rule(s, 'gh', 'r2', 2, 'gh-dev', [['name', 'feat/*', 0]]);
    rule(s, 'gh', 'r3', 3, 'gh-dev', [['name', 'feature-*', 0]]);
    rule(s, 'gh', 'r4', 4, 'gh-both', [['name', 'develop', 0]]);
    rule(s, 'gh', 'r5', 5, 'gh-any', [['name', '*', 0]]);
    const lines = before(s);
    const reason =
      "may take a branch outside the 5.x feature names; it now gets the label's branch-write, where 5.x asked for github.uncategorized-write";
    expect(
      lines
        .filter((l) => l.label.includes('beyond the 5.x feature names'))
        .map((l) => [l.label, l.value]),
    ).toEqual([
      [
        `github rights given beyond the 5.x feature names: account gh, label gh-both, its rule at position 4 ${reason}`,
        1,
      ],
      [
        `github rights given beyond the 5.x feature names: account gh, label gh-dev, its rule at position 3 ${reason}`,
        1,
      ],
      [
        'github rights given beyond the 5.x feature names: mission m, account gh, label gh-dev (github.branch-write)',
        1,
      ],
    ]);
    expect(JSON.stringify(lines)).not.toMatch(/Work|Dev|Both|Anything/);
    s.migrate();
    // 0083's rights: the protected write is 0085's (protected-branch-write-migration.test.ts).
    for (const label of ['gh-work', 'gh-dev', 'gh-both', 'gh-any']) {
      expect(
        s
          .rightsOf(label)
          .map((r) => r.risk)
          .filter((risk) => risk !== 'github.protected-branch-write'),
      ).toEqual(['github.branch-write']);
    }
  });

  it('never counts as served a right on the root of a fold plugin whose id the root did not decide (Gmail)', () => {
    // At alpha.54 Gmail declared singleResource: a call naming no resource went to the labels
    // of the one mailbox, and root was never asked.
    const s = new StoreBefore0083()
      .account('gm', 'gmail')
      .resource('gm-box', 'gm', 'mailbox')
      .root('gm-root', 'gm')
      .label('gm-box-label', 'gm', 'inbox', 'mailbox')
      .right('gm-root', 'gmail.read-mailbox')
      .right('gm-box-label', 'gmail.read-mailbox')
      .mission('m', 'gm')
      .pick('m', 'gm', 'gm-root')
      .pick('m', 'gm', 'gm-box-label');
    const lines = before(s);
    expect(valueOf(lines, 'gmail rights outside their label level, dropped')).toBe(1);
    expect(lines.filter((l) => l.label.includes('served in 5.x'))).toEqual([]);
  });

  it('creates its tables only in TEMP and leaves none before the migration runs, even when one of its queries fails', () => {
    const s = new StoreBefore0083().account('vc', 'vercel').root('vc-root', 'vc');
    const m83 = (schema: 'sqlite_master' | 'sqlite_temp_master') =>
      (
        s.db.prepare(`SELECT name FROM ${schema} WHERE name LIKE 'm83%'`).all() as {
          name: string;
        }[]
      ).length;
    const seen: number[] = [];
    const failing: MigrationReport = {
      ...REPORT_0083,
      before: (count, rows) => {
        seen.push(m83('sqlite_temp_master'), m83('sqlite_master'));
        REPORT_0083.before(count, rows);
        rows?.('SELECT COUNT(*) AS n FROM m83_no_such_table');
        return [];
      },
    };
    const reports = MIGRATION_REPORTS.map((r) => (r.version === 83 ? failing : r));
    const outcome = dryRun(s.db, loadMigrations(), reports);
    expect(outcome.stopped).toHaveLength(1);
    expect(outcome.stopped[0]).toMatch(/^0083_rights_to_sdk6 failed: /);
    // Its tables existed while it read them, in TEMP only.
    expect(seen[0]).toBeGreaterThan(0);
    expect(seen[1]).toBe(0);
    expect([m83('sqlite_temp_master'), m83('sqlite_master')]).toEqual([0, 0]);
    expect(() => s.migrate()).not.toThrow();
  });
});
