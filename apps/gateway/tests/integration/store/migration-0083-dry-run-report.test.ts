/**
 * The dry-run report of migration 0083 after its first run on the gateways (Refacto,
 * 2026-12-22; handbook migration-dry-run):
 *
 *   - an unknown id stops it on one line per account and id, with the number of labels holding
 *     it, never once per label;
 *   - it gives counts and the ids of accounts and missions, never a label's name: a label name
 *     already taken is a count per account and type, with what to rename, a zone label left
 *     out is named by its type;
 *   - the rights 0083 drops that let calls pass on alpha.54 (5.x decided them on the label that
 *     held them) are counted per plugin and per mission and account: a Vercel project label
 *     holding `deploy`, now on the environment; a right qualified on a narrower label. A right
 *     that never served (a repository action on a branch label) is not among them;
 *   - it gives the rights stored before 0083 and how long 0083 took on the copy, so a run on a
 *     gateway's copy tells what its start will cost.
 */
import { describe, expect, it } from 'vitest';

import { dryRun, formatOutcome } from '../../../src/server/migration-dry-run/cli.ts';
import type { ReportLine } from '../../../src/server/migration-dry-run/report-lines.ts';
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
      "0083_rights_to_sdk6: account vc: 2 environment label names the migration writes already taken: rename the account's labels of those names before the update",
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
      .right('vc-web', 'vercel.deploy') // decided on the project in 5.x, on the environment now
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
      ['vercel rights that served in 5.x and drop, outside their label level', 2],
      ['vercel rights that served in 5.x and drop, qualified on a narrower label', 1],
      [
        'vercel rights that served in 5.x and drop, outside their label level: mission m, account vc',
        2,
      ],
      [
        'vercel rights that served in 5.x and drop, qualified on a narrower label: mission m, account vc',
        1,
      ],
    ]);
    expect(valueOf(lines, 'github rights outside their label level, dropped')).toBe(2);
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
        'stripe rights that served in 5.x and drop, qualified on a narrower label: mission m, account st',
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
});
