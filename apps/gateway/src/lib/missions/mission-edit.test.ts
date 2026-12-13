/**
 * `judgeEdit` — the creation's preview kept on what an edit moves (ADR
 * mission-editable-after-issuance, the table of point 4) — the revision, the changes and
 * their words.
 */
import { describe, expect, it } from 'vitest';

import {
  auditOfChanges,
  changeSummaryOf,
  describeMissionChange,
  diffSnapshots,
  draftOfSnapshot,
  hasChanges,
  judgeEdit,
  missionRevision,
  type MissionSnapshot,
  type MissionSnapshotAccount,
} from './mission-edit';
import type { IssuanceAccount, MissionDraft } from './model';
import { previewDraft } from './preview';
import { acmeAccount } from '../../../tests/support/missions/testing';

const NOW = new Date('2026-10-24T09:00:00.000Z');

const STAGING = { id: 'label-staging', name: 'staging', word: 'staging' } as const;
const PROD = { id: 'label-prod', name: 'prod', word: 'prod' } as const;

const ACME: MissionSnapshotAccount = {
  account_id: 'conn-acme',
  service: 'acme',
  display_name: 'Acme main',
  labels: [STAGING, PROD],
};

const BEFORE: MissionSnapshot = { name: 'Ship it', expires_at: null, accounts: [ACME] };

function contextWith(...accounts: IssuanceAccount[]) {
  return { accounts: accounts.length > 0 ? accounts : [acmeAccount()], now: NOW };
}

/** The mission's draft with Acme picking `labels`. */
function picking(labels: readonly string[], draft: Partial<MissionDraft> = {}): MissionDraft {
  return {
    ...draftOfSnapshot(BEFORE),
    ...draft,
    accounts: [{ account_id: 'conn-acme', labels }],
  };
}

function codes(j: { issues: readonly { code: string }[] }): string[] {
  return j.issues.map((i) => i.code);
}

describe('judgeEdit', () => {
  it('sends the mission back unchanged: no change, no issue', () => {
    const judged = judgeEdit(contextWith(), BEFORE, draftOfSnapshot(BEFORE));
    expect(judged.ok).toBe(true);
    expect(hasChanges(judged.changes)).toBe(false);
    expect(judged.after).toEqual(BEFORE);
  });

  it('carries over an account it does not move, even one the creator could no longer pick', () => {
    // A creation refuses it: the creator holds nothing on the account any more.
    const context = { accounts: [], now: NOW };
    expect(codes(previewDraft(context, draftOfSnapshot(BEFORE)))).toEqual(['account-unknown']);
    const judged = judgeEdit(context, BEFORE, { ...draftOfSnapshot(BEFORE), name: 'Ship it now' });
    expect(judged.issues).toEqual([]);
    expect(judged.after.accounts).toEqual(BEFORE.accounts);
    expect(judged.changes.name).toEqual({ before: 'Ship it', after: 'Ship it now' });
  });

  it('refuses a label the account does not have with the creation’s words', () => {
    const draft = picking(['staging', 'prod', 'nowhere']);
    const judged = judgeEdit(contextWith(), BEFORE, draft);
    expect(judged.ok).toBe(false);
    expect(judged.issues).toEqual(
      previewDraft(contextWith(), draft).issues.filter((i) => i.code === 'unknown-label'),
    );
  });

  it('does not let an account that needs reconnecting refuse a narrowing, but refuses a widening', () => {
    const context = contextWith(acmeAccount({ status: 'expired' }));
    const narrower = judgeEdit(context, BEFORE, picking(['staging']));
    expect(narrower.ok).toBe(true);
    expect(narrower.after.accounts[0]?.labels).toEqual([STAGING]);
    expect(narrower.changes.labels).toEqual([
      {
        account_id: 'conn-acme',
        service: 'acme',
        display_name: 'Acme main',
        added: [],
        removed: [PROD],
      },
    ]);
    const stagingOnly: MissionSnapshot = { ...BEFORE, accounts: [{ ...ACME, labels: [STAGING] }] };
    const wider = judgeEdit(context, stagingOnly, picking(['staging', 'prod']));
    expect(codes(wider)).toEqual(['account-unavailable']);
  });

  it('judges an added account like a creation: one the creator holds nothing on is refused', () => {
    const draft: MissionDraft = {
      ...draftOfSnapshot(BEFORE),
      accounts: [...draftOfSnapshot(BEFORE).accounts, { account_id: 'conn-else', labels: ['x'] }],
    };
    const judged = judgeEdit(contextWith(), BEFORE, draft);
    expect(codes(judged)).toEqual(['account-unknown']);
    expect(judged.after.accounts.map((c) => c.account_id)).toEqual(['conn-acme']);
  });

  it('adds an account the creator holds, with the labels picked, in the account order', () => {
    const second = acmeAccount({ id: 'conn-acme-2', display_name: 'Acme second' });
    const draft: MissionDraft = {
      ...draftOfSnapshot(BEFORE),
      accounts: [
        ...draftOfSnapshot(BEFORE).accounts,
        { account_id: 'conn-acme-2', labels: ['*account', 'staging'] },
      ],
    };
    const judged = judgeEdit(contextWith(acmeAccount(), second), BEFORE, draft);
    expect(judged.ok).toBe(true);
    expect(judged.after.accounts[1]?.labels.map((l) => l.id)).toEqual([
      'label-staging',
      'label-account',
    ]);
    expect(judged.changes.accounts_added.map((c) => c.display_name)).toEqual(['Acme second']);
  });

  it('refuses a past end date only when the end moves, and a blank name only when the name moves', () => {
    const expired = { ...BEFORE, expires_at: '2026-10-01T00:00:00.000Z' };
    expect(judgeEdit(contextWith(), expired, draftOfSnapshot(expired)).ok).toBe(true);
    const past = judgeEdit(contextWith(), expired, {
      ...draftOfSnapshot(expired),
      expires_at: '2026-10-02T00:00:00.000Z',
    });
    expect(codes(past)).toEqual(['invalid-expiry']);
    expect(
      codes(judgeEdit(contextWith(), BEFORE, { ...draftOfSnapshot(BEFORE), name: ' ' })),
    ).toEqual(['name-missing']);
  });

  it('refuses an account left with no label, with the creation’s words', () => {
    const judged = judgeEdit(contextWith(), BEFORE, picking([]));
    expect(codes(judged)).toEqual(['no-label-picked']);
  });

  it('refuses the same account twice, even given exactly as it stands', () => {
    const same = draftOfSnapshot(BEFORE);
    const judged = judgeEdit(contextWith(), BEFORE, {
      ...same,
      accounts: [...same.accounts, ...same.accounts],
    });
    expect(codes(judged)).toEqual(['duplicate-account']);
  });

  it('removes an account the draft leaves out, and lists it', () => {
    const gone: MissionSnapshotAccount = {
      account_id: 'conn-gone',
      service: 'other',
      display_name: 'Gone',
      labels: [{ id: 'label-x', name: 'x', word: 'x' }],
    };
    const judged = judgeEdit(
      contextWith(),
      { ...BEFORE, accounts: [...BEFORE.accounts, gone] },
      draftOfSnapshot(BEFORE),
    );
    expect(judged.ok).toBe(true);
    expect(judged.changes.accounts_removed.map((c) => c.account_id)).toEqual(['conn-gone']);
    expect(judged.after.accounts).toEqual(BEFORE.accounts);
  });
});

describe('the revision, the summary and the words of an edit', () => {
  it('does not depend on the order of accounts or labels, and moves with any editable value', () => {
    const second: MissionSnapshotAccount = { ...ACME, account_id: 'conn-2', labels: [STAGING] };
    const two: MissionSnapshot = { ...BEFORE, accounts: [ACME, second] };
    const reordered: MissionSnapshot = {
      ...BEFORE,
      accounts: [second, { ...ACME, labels: [PROD, STAGING] }],
    };
    expect(missionRevision(reordered)).toBe(missionRevision(two));
    // The words a label reads by are not part of the revision.
    const renamed = { ...BEFORE, accounts: [{ ...ACME, display_name: 'Other words' }] };
    expect(missionRevision(renamed)).toBe(missionRevision(BEFORE));
    expect(missionRevision({ ...BEFORE, name: 'Other' })).not.toBe(missionRevision(BEFORE));
    expect(missionRevision({ ...BEFORE, expires_at: '2027-01-01T00:00:00Z' })).not.toBe(
      missionRevision(BEFORE),
    );
    expect(missionRevision({ ...BEFORE, accounts: [{ ...ACME, labels: [STAGING] }] })).not.toBe(
      missionRevision(BEFORE),
    );
  });

  it('counts the labels moved in the mission-changed summary, and says it in one sentence', () => {
    const after: MissionSnapshot = {
      ...BEFORE,
      expires_at: '2027-01-01T00:00:00.000Z',
      accounts: [
        { ...ACME, labels: [STAGING, { id: 'label-account', name: '*account', word: 'account' }] },
        { account_id: 'conn-2', service: 'acme', display_name: 'Acme 2', labels: [STAGING] },
      ],
    };
    const summary = changeSummaryOf(diffSnapshots(BEFORE, after), 2);
    expect(summary).toMatchObject({
      name_changed: false,
      expiry_changed: true,
      expires_at: '2027-01-01T00:00:00.000Z',
      accounts_added: 1,
      accounts_removed: 0,
      labels_added: 1,
      labels_removed: 1,
      requests_closed: 2,
    });
    expect(describeMissionChange(summary)).toBe(
      'Changed the mission: end date set to 2027-01-01, 1 account added, 1 label added, 1 label removed, 2 requests closed',
    );
  });

  it('keeps in the audit entry only the sections that moved, by id', () => {
    const after: MissionSnapshot = { ...BEFORE, accounts: [{ ...ACME, labels: [STAGING] }] };
    expect(auditOfChanges(BEFORE, after, diffSnapshots(BEFORE, after))).toEqual({
      before: { labels: [{ account_id: 'conn-acme', label_ids: ['label-staging', 'label-prod'] }] },
      after: { labels: [{ account_id: 'conn-acme', label_ids: ['label-staging'] }] },
    });
    const renamed = { ...BEFORE, name: 'Other' };
    expect(auditOfChanges(BEFORE, renamed, diffSnapshots(BEFORE, renamed))).toEqual({
      before: { name: 'Ship it' },
      after: { name: 'Other' },
    });
  });
});
