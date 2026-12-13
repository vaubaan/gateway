/**
 * The versions of a mission's configuration (spec §4.2 "History"): sameness, the
 * changes a version is listed with, the detail lines, and the restore bounded by the
 * creator's authority now.
 */
import { describe, expect, it } from 'vitest';

import { draftOfSnapshot, hasChanges, type MissionSnapshot } from './mission-edit';
import {
  canonicalConfig,
  changesBetween,
  judgeRestore,
  sameConfig,
  snapshotOfConfig,
  versionChanges,
  versionDetailLines,
  type ConfigNames,
  type MissionVersionConfig,
} from './versions';
import { ACME_LABELS, acmeAccount } from '../../../tests/support/missions/testing';

const NOW = new Date('2026-11-15T09:00:00.000Z');

const V1: MissionVersionConfig = {
  name: 'Ship it',
  expires_at: null,
  accounts: [{ account_id: 'conn-acme', label_ids: ['label-staging'] }],
};

/** V1 with prod picked too. */
const V2: MissionVersionConfig = {
  ...V1,
  accounts: [{ account_id: 'conn-acme', label_ids: ['label-staging', 'label-prod'] }],
};

const NAMES: ConfigNames = {
  account: () => ({ service: 'acme', display_name: 'Acme main' }),
  label: (_account, id) => ACME_LABELS.find((l) => l.id === id),
};

/** The mission as it stands now: V2. */
const CURRENT: MissionSnapshot = snapshotOfConfig(V2, NAMES);

describe('sameness', () => {
  it('ignores the order of accounts and of label ids', () => {
    const shuffled: MissionVersionConfig = {
      ...V2,
      accounts: [
        { account_id: 'conn-z', label_ids: ['b', 'a'] },
        { account_id: 'conn-acme', label_ids: ['label-prod', 'label-staging'] },
      ],
    };
    const ordered: MissionVersionConfig = {
      ...V2,
      accounts: [...V2.accounts, { account_id: 'conn-z', label_ids: ['a', 'b'] }],
    };
    expect(sameConfig(ordered, shuffled)).toBe(true);
    expect(canonicalConfig(ordered)).toBe(canonicalConfig(shuffled));
  });

  it('reads one instant written two ways as the same end', () => {
    const a = { ...V1, expires_at: '2027-01-01T00:00:00.000Z' };
    const b = { ...V1, expires_at: '2027-01-01T00:00:00Z' };
    expect(sameConfig(a, b)).toBe(true);
  });

  it('tells apart a moved name, end, account or label', () => {
    expect(sameConfig(V1, V2)).toBe(false);
    expect(sameConfig(V1, { ...V1, name: 'Other' })).toBe(false);
    expect(sameConfig(V1, { ...V1, expires_at: '2027-01-01T00:00:00Z' })).toBe(false);
    expect(sameConfig(V1, { ...V1, accounts: [] })).toBe(false);
  });
});

describe('the changes a version is listed with', () => {
  it('is null for a first version', () => {
    expect(versionChanges(null, V1)).toBeNull();
  });

  it('is the summary of a mission-changed event between two versions', () => {
    const changes = versionChanges(V1, V2);
    expect(changes).toMatchObject({ labels_added: 1, accounts_added: 0, requests_closed: 0 });
    expect(changes?.labels_removed).toBeUndefined();
    expect(versionChanges(V2, V1)?.labels_removed).toBe(1);
  });

  it('words each change on its own line, labels by their words', () => {
    const v3: MissionVersionConfig = {
      name: 'Ship it now',
      expires_at: '2027-01-01T00:00:00.000Z',
      accounts: [{ account_id: 'conn-acme', label_ids: ['label-prod', 'label-account'] }],
    };
    expect(versionDetailLines(changesBetween(V2, v3, NAMES))).toEqual([
      'Renamed from “Ship it” to “Ship it now”',
      'Ends: never → 2027-01-01',
      'Acme main: picks “account”',
      'Acme main: no longer picks “staging”',
    ]);
    const other: MissionVersionConfig = {
      ...V1,
      accounts: [{ account_id: 'conn-other', label_ids: ['label-x'] }],
    };
    expect(versionDetailLines(changesBetween(V1, other, NAMES))).toEqual([
      'Account added: Acme main',
      'Account removed: Acme main',
    ]);
  });

  it('names a label removed from its account since by what it was', () => {
    const lines = versionDetailLines(
      changesBetween(
        V1,
        { ...V1, accounts: [{ account_id: 'conn-acme', label_ids: [] }] },
        {
          ...NAMES,
          label: () => undefined,
        },
      ),
    );
    expect(lines).toEqual(['Acme main: no longer picks “a label since removed”']);
  });
});

describe('judgeRestore', () => {
  it('brings a past version back as an edit', () => {
    const restored = judgeRestore({ accounts: [acmeAccount()], now: NOW }, CURRENT, V1);
    expect(restored.judgement.ok).toBe(true);
    expect(restored.dropped).toEqual({ accounts: [], labels: [], expiry_kept: false });
    expect(restored.draft.accounts).toEqual([{ account_id: 'conn-acme', labels: ['staging'] }]);
    expect(restored.judgement.after.accounts[0]?.labels.map((l) => l.id)).toEqual([
      'label-staging',
    ]);
    expect(restored.judgement.changes.labels[0]?.removed.map((l) => l.id)).toEqual(['label-prod']);
  });

  it('leaves out a label removed from its account since, and says so', () => {
    const withoutProd = acmeAccount({ labels: ACME_LABELS.filter((l) => l.id !== 'label-prod') });
    const current = snapshotOfConfig(V1, NAMES);
    const restored = judgeRestore({ accounts: [withoutProd], now: NOW }, current, V2);
    expect(restored.dropped.labels).toEqual([{ account_id: 'conn-acme', label_id: 'label-prod' }]);
    expect(restored.draft.accounts).toEqual([{ account_id: 'conn-acme', labels: ['staging'] }]);
    expect(hasChanges(restored.judgement.changes)).toBe(false);
  });

  it('leaves out an account the mission no longer carries that the creator no longer holds, or that is revoked', () => {
    const removed = { ...CURRENT, accounts: [] };
    const revoked = judgeRestore(
      { accounts: [acmeAccount({ status: 'revoked' })], now: NOW },
      removed,
      V1,
    );
    expect(revoked.dropped.accounts).toEqual(['conn-acme']);
    expect(revoked.draft.accounts).toEqual([]);
    expect(revoked.judgement.ok).toBe(false);
    const gone = judgeRestore({ accounts: [], now: NOW }, removed, V1);
    expect(gone.dropped.accounts).toEqual(['conn-acme']);
  });

  it('keeps a lost account still on the mission as it stands, whatever the version holds of it', () => {
    for (const accounts of [[acmeAccount({ status: 'revoked' })], []]) {
      const restored = judgeRestore({ accounts, now: NOW }, CURRENT, V1);
      expect(restored.dropped.accounts).toEqual([]);
      expect(restored.draft.accounts).toEqual(draftOfSnapshot(CURRENT).accounts);
      expect(restored.judgement.changes.accounts_removed).toEqual([]);
      expect(restored.judgement.changes.accounts_added).toEqual([]);
      expect(restored.judgement.changes.labels).toEqual([]);
    }
  });

  it('keeps the current end when the version’s has passed', () => {
    const ended = { ...V1, expires_at: '2026-01-01T00:00:00.000Z' };
    const current = { ...CURRENT, expires_at: '2027-06-01T00:00:00.000Z' };
    const restored = judgeRestore({ accounts: [acmeAccount()], now: NOW }, current, ended);
    expect(restored.dropped.expiry_kept).toBe(true);
    expect(restored.draft.expires_at).toBe('2027-06-01T00:00:00.000Z');
    const future = { ...V1, expires_at: '2027-03-01T00:00:00.000Z' };
    const kept = judgeRestore({ accounts: [acmeAccount()], now: NOW }, current, future);
    expect(kept.dropped.expiry_kept).toBe(false);
    expect(kept.draft.expires_at).toBe('2027-03-01T00:00:00.000Z');
  });

  it('restores the version that is already the configuration as no change', () => {
    const restored = judgeRestore({ accounts: [acmeAccount()], now: NOW }, CURRENT, V2);
    expect(restored.judgement.ok).toBe(true);
    expect(hasChanges(restored.judgement.changes)).toBe(false);
  });
});
