/**
 * The creation form in edit mode: prefilled from the mission, the draft it sends back.
 */
import { describe, expect, it } from 'vitest';

import { judgeEdit, type MissionSnapshot } from '@/lib/missions/mission-edit';
import { acmeAccount } from '../../../../../tests/support/missions/testing';

import { editDraftOf, initialEditState } from './edit-state';
import { expiryOf, tickLabel } from './form-state';

const NOW = new Date('2026-10-24T09:00:00.000Z');
const acme = acmeAccount();
const context = [acme];

const SNAPSHOT: MissionSnapshot = {
  name: 'Maintain staging',
  expires_at: '2026-11-30T12:00:00.000Z',
  accounts: [
    {
      account_id: acme.id,
      service: 'acme',
      display_name: acme.display_name,
      labels: [{ id: 'label-staging', name: 'staging', word: 'staging' }],
    },
  ],
};

describe('the mission screen in edit mode', () => {
  it('starts from the mission and sends it back unchanged', () => {
    const state = initialEditState(context, SNAPSHOT);
    expect(state.name).toBe('Maintain staging');
    expect(state.expiry).toBe('keep');
    expect(expiryOf(state, NOW)).toBe(SNAPSHOT.expires_at);
    expect(state.accounts).toEqual([{ accountId: acme.id, labels: ['staging'] }]);
    const judged = judgeEdit(
      { accounts: context, now: NOW },
      SNAPSHOT,
      editDraftOf(context, state, SNAPSHOT, NOW),
    );
    expect(judged.ok).toBe(true);
    expect(judged.changes.labels).toEqual([]);
    expect(judged.changes.expires_at).toBeNull();
  });

  it('a label ticked is the one change the edit makes', () => {
    const state = tickLabel(initialEditState(context, SNAPSHOT), acme, 'prod', true);
    const judged = judgeEdit(
      { accounts: context, now: NOW },
      SNAPSHOT,
      editDraftOf(context, state, SNAPSHOT, NOW),
    );
    expect(judged.ok).toBe(true);
    expect(judged.changes.labels).toEqual([
      {
        account_id: acme.id,
        service: 'acme',
        display_name: acme.display_name,
        added: [{ id: 'label-prod', name: 'prod', word: 'prod' }],
        removed: [],
      },
    ]);
    expect(judged.changes.accounts_added).toEqual([]);
  });

  it('carries back an account the form cannot show, and removes it only when asked', () => {
    const snapshot: MissionSnapshot = {
      ...SNAPSHOT,
      accounts: [
        ...SNAPSHOT.accounts,
        {
          account_id: 'conn-lost',
          service: 'lost',
          display_name: 'Lost',
          labels: [{ id: 'label-lost', name: 'all', word: 'all' }],
        },
      ],
    };
    const state = initialEditState(context, snapshot);
    expect(state.accounts.map((a) => a.accountId)).toEqual([acme.id]);
    const draft = editDraftOf(context, state, snapshot, NOW);
    expect(draft.accounts).toEqual([
      { account_id: acme.id, labels: ['staging'] },
      { account_id: 'conn-lost', labels: ['all'] },
    ]);

    // "Remove from mission" on its card: left out, and the edit removes it, nothing else.
    const removed = editDraftOf(context, state, snapshot, NOW, new Set(['conn-lost']));
    expect(removed.accounts.map((c) => c.account_id)).toEqual([acme.id]);
    const judged = judgeEdit({ accounts: context, now: NOW }, snapshot, removed);
    expect(judged.ok).toBe(true);
    expect(judged.changes.accounts_removed.map((c) => c.account_id)).toEqual(['conn-lost']);
    expect(judged.changes.labels).toEqual([]);
  });
});
