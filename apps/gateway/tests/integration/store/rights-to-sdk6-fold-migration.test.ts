/**
 * Migration 0083 — Gmail's mailbox labels fold into the root (docs/handbook/
 * plugin-sdk-6-porting.md, "Stored types"; Refacto, 2026-12-22). Gmail 5.x granted the mailbox,
 * SDK 6 makes it the root: a user label at `mailbox` (the labels migration wrote one per account,
 * named after the mailbox) folds into the root label. First its 5.x correspondents become
 * labels of the correspondent type (an exact address or an exact @domain; the rest is counted,
 * never converted). Then, on the effective rights (the 5.x root decided no Gmail action), an
 * action stays on the folded root only when every mission picking a folding label with rights
 * held it, the strictest; a mission with no effective right there does not pick the folded root.
 * Each case checks that no mission holds an action it did not hold before, or a looser one.
 */
import { describe, expect, it } from 'vitest';

import { dryRun } from '../../../src/server/migration-dry-run/cli.ts';
import { MIGRATION_REPORTS, valueOf } from '../../../src/server/migration-dry-run/reports.ts';
import { loadMigrations } from '../../../src/server/store/migrate.ts';
import { narrowerOrSame, StoreBefore0083, type Right } from '../../support/store/migration-0083';

const DAY = 86_400;
const right = (risk: string, gate: 'auto' | 'approval', quota: number, period = DAY): Right => ({
  risk,
  gate,
  quota,
  period,
});
const byRisk = (rights: readonly Right[]) => new Map(rights.map((r) => [r.risk, r]));

/** A Gmail account with its mailbox, its root, and a mailbox label `inbox` (migrate-labels'). */
function gmail(): StoreBefore0083 {
  return new StoreBefore0083()
    .account('gm', 'gmail')
    .resource('gm-box', 'gm', 'mailbox')
    .root('gm-root', 'gm')
    .label('gm-inbox', 'gm', 'inbox', 'mailbox');
}

describe('migration 0083: Gmail mailbox labels fold into the root', () => {
  it('keeps exactly the actions, limits and asks of a mission that picked the one mailbox label (and root)', () => {
    const s = gmail()
      .right('gm-inbox', 'gmail.read-mailbox', 'auto', 200)
      .right('gm-inbox', 'gmail.label-write', 'approval', 5)
      .right('gm-root', 'gmail.read-mailbox', 'auto', 1000) // outside 5.x root's level: never effective
      .mission('m', 'gm')
      .pick('m', 'gm', 'gm-inbox')
      .pick('m', 'gm', 'gm-root');
    const before = byRisk(s.rightsOf('gm-inbox'));
    s.migrate();
    expect(s.labelNamed('gm', 'inbox')).toBeUndefined();
    expect(s.picksOf('m', 'gm')).toEqual(['gm-root']);
    expect(s.missionRights('m', 'gm')).toEqual(before);
  });

  it('gives the folded root to a mission that picked only the mailbox label, with its actions', () => {
    const s = gmail()
      .right('gm-inbox', 'gmail.read-mailbox', 'auto', 200)
      .mission('m', 'gm')
      .pick('m', 'gm', 'gm-inbox');
    s.migrate();
    expect(s.picksOf('m', 'gm')).toEqual(['gm-root']);
    expect(s.missionRights('m', 'gm')).toEqual(byRisk([right('gmail.read-mailbox', 'auto', 200)]));
  });

  it('leaves out of the folded root a mission that picked only root, which decided nothing: it keeps nothing decided, as before', () => {
    const s = gmail()
      .right('gm-inbox', 'gmail.read-mailbox', 'auto', 200)
      .right('gm-root', 'gmail.label-create', 'auto', 9)
      .mission('inbox-user', 'gm')
      .pick('inbox-user', 'gm', 'gm-inbox')
      .mission('root-only', 'gm')
      .pick('root-only', 'gm', 'gm-root');
    s.migrate();
    expect(s.picksOf('root-only', 'gm')).toEqual([]);
    expect(s.missionRights('root-only', 'gm')).toEqual(new Map());
    // Still on the account: a request to reach a resource names it (mission_accounts stays).
    expect(
      s.all("SELECT 1 FROM mission_accounts WHERE mission_id = 'root-only' AND account_id = 'gm'"),
    ).toHaveLength(1);
    expect(s.missionRights('inbox-user', 'gm')).toEqual(
      byRisk([right('gmail.read-mailbox', 'auto', 200)]),
    );
  });

  it('folds several mailbox labels by the intersection, the strictest, and widens no mission', () => {
    const s = gmail()
      .label('gm-team', 'gm', 'team', 'mailbox')
      .right('gm-inbox', 'gmail.read-mailbox', 'auto', 200)
      .right('gm-inbox', 'gmail.label-write', 'auto', 50)
      .right('gm-team', 'gmail.read-mailbox', 'approval', 100)
      .mission('a', 'gm')
      .pick('a', 'gm', 'gm-inbox')
      .mission('b', 'gm')
      .pick('b', 'gm', 'gm-team');
    const beforeA = byRisk(s.rightsOf('gm-inbox'));
    const beforeB = byRisk(s.rightsOf('gm-team'));
    s.migrate();
    expect(s.rightsOf(s.rootOf('gm'))).toEqual([right('gmail.read-mailbox', 'approval', 100)]);
    expect(narrowerOrSame(s.missionRights('a', 'gm'), beforeA)).toEqual([]);
    expect(narrowerOrSame(s.missionRights('b', 'gm'), beforeB)).toEqual([]);
  });

  it('makes the intersection of the mailbox labels the root when the account had none, a label without resource included', () => {
    const s = new StoreBefore0083()
      .account('gm', 'gmail')
      .resource('gm-box', 'gm', 'mailbox')
      .label('gm-inbox', 'gm', 'inbox', 'mailbox')
      .label('gm-empty', 'gm', 'empty', 'mailbox')
      .right('gm-inbox', 'gmail.read-mailbox', 'auto', 200)
      .right('gm-inbox', 'gmail.label-write', 'auto', 5)
      .right('gm-empty', 'gmail.read-mailbox', 'auto', 300);
    s.migrate();
    expect(s.rightsOf(s.rootOf('gm'))).toEqual([right('gmail.read-mailbox', 'auto', 200)]);
  });

  it('turns the correspondents first: an exact address becomes a label rule, a wider pattern is not converted, and no mission gains', () => {
    const s = gmail()
      .accountLabel(
        'al-p',
        'gm',
        'correspondent',
        'partners',
        'user',
        '*@acme.example, *@*.wide.example',
      )
      .identifier('al-p', 'ada@lovelace.example')
      .accountLabel('al-w', 'gm', 'correspondent', 'webmail', 'user', '*@gmail.com')
      .right('gm-inbox', 'gmail[partners].send-to', 'approval', 3)
      .right('gm-inbox', 'gmail[unlabelled].send-to', 'auto', 99)
      .right('gm-inbox', 'gmail.read-mailbox', 'auto', 200)
      .mission('m', 'gm')
      .pick('m', 'gm', 'gm-inbox');
    s.migrate();
    const partners = s.labelNamed('gm', 'partners');
    expect(partners?.level).toBe('correspondent');
    expect(s.rulesOf(partners?.id ?? '')).toEqual([
      { field: 'domain', glob: 'acme.example' },
      { field: 'name', glob: 'ada@lovelace.example' },
    ]);
    expect(s.rightsOf(partners?.id ?? '')).toEqual([right('gmail.send-to', 'approval', 3)]);
    // A webmail pattern is never a whole-domain rule: the label has no rule, and nothing to hold.
    expect(s.labelNamed('gm', 'webmail')).toBeUndefined();
    expect(s.picksOf('m', 'gm').sort()).toEqual([partners?.id, 'gm-root'].sort());
    expect(s.missionRights('m', 'gm')).toEqual(
      byRisk([right('gmail.read-mailbox', 'auto', 200), right('gmail.send-to', 'approval', 3)]),
    );
  });

  it('gives no right to a correspondent label no mission line named', () => {
    const s = gmail().accountLabel(
      'al-p',
      'gm',
      'correspondent',
      'partners',
      'user',
      '*@acme.example',
    );
    s.migrate();
    expect(s.rightsOf(s.labelNamed('gm', 'partners')?.id ?? '')).toEqual([]);
  });

  it('counts in the dry run what it did not convert (by shape), what the fold reduced, and who it left out (by id)', () => {
    const s = gmail()
      .label('gm-team', 'gm', 'team', 'mailbox')
      .accountLabel(
        'al-p',
        'gm',
        'correspondent',
        'partners',
        'user',
        'ada@lovelace.example, *@*.wide.example',
      )
      .right('gm-inbox', 'gmail[partners].send-to', 'approval', 3)
      .right('gm-inbox', 'gmail.read-mailbox', 'auto', 200)
      .right('gm-inbox', 'gmail.label-write', 'auto', 5)
      .right('gm-team', 'gmail.read-mailbox', 'auto', 100)
      .mission('a', 'gm')
      .pick('a', 'gm', 'gm-inbox')
      .mission('b', 'gm')
      .pick('b', 'gm', 'gm-team')
      .mission('r', 'gm')
      .pick('r', 'gm', 'gm-root');
    const outcome = dryRun(s.db, loadMigrations(), MIGRATION_REPORTS);
    expect(outcome.stopped).toEqual([]);
    const section = outcome.sections.find((x) => x.label.startsWith('0083_'));
    const before = section?.before ?? [];
    expect(valueOf(before, 'gmail correspondent addresses converted to rules')).toBe(1);
    expect(valueOf(before, 'gmail correspondent patterns not converted, shape *@*.x.x')).toBe(1);
    expect(valueOf(before, 'gmail correspondent rights moved to their correspondent label')).toBe(
      1,
    );
    // label-write, held on inbox only: the fold takes it from the root.
    expect(valueOf(before, 'gmail rights reduced by the fold')).toBe(1);
    expect(valueOf(before, 'gmail left out of the folded root: mission r')).toBe(1);
    expect(JSON.stringify(before)).not.toContain('wide.example');
    expect(JSON.stringify(before)).not.toContain('lovelace');
    expect(section?.after.every((line) => line.value === 0)).toBe(true);
  });

  it('stops on an account with several resources at the mailbox level', () => {
    const s = gmail().resource('gm-box2', 'gm', 'mailbox');
    expect(dryRun(s.db, loadMigrations(), MIGRATION_REPORTS).stopped).toEqual([
      '0083_rights_to_sdk6: account gm: 2 resources at the level its labels fold from',
    ]);
    const t = gmail().resource('gm-box2', 'gm', 'mailbox');
    expect(() => t.migrate()).toThrow(/one_resource_at_fold_level/);
  });
});
