import { describe, expect, it } from 'vitest';

import { previewDraft } from '@/lib/missions/preview';
import { acmeAccount } from '../../../../../tests/support/missions/testing';

import {
  accountToAdd,
  addAccount,
  draftOf,
  expiryOf,
  initialFormState,
  issueSentence,
  issuesOfAccount,
  loadResolved,
  platformMissionDraft,
  removeAccount,
  tickLabel,
  type FormState,
} from './form-state';

const NOW = new Date('2026-11-04T09:00:00.000Z');
const acme = acmeAccount();
const other = acmeAccount({ id: 'conn-acme-2', display_name: 'Acme second' });
const context = [acme, other];

function named(state: FormState = initialFormState()): FormState {
  return { ...state, name: 'Maintain production' };
}

function previewOf(state: FormState) {
  return previewDraft({ accounts: context, now: NOW }, draftOf(state, NOW));
}

describe('mission screen — accounts and their labels', () => {
  it('starts empty: no account, no end', () => {
    const state = initialFormState();
    expect(state.accounts).toEqual([]);
    expect(expiryOf(state, NOW)).toBeNull();
  });

  it('adds an account with every label ticked, and the draft is issuable as it is', () => {
    const state = addAccount(named(), acme);
    expect(state.accounts).toEqual([{ accountId: acme.id, labels: ['staging', 'prod', '*root'] }]);
    const preview = previewOf(state);
    expect(preview.ok).toBe(true);
    expect(preview.resolved).toEqual([
      { account_id: acme.id, label_ids: ['label-staging', 'label-prod', 'label-account'] },
    ]);
  });

  it("adds an account with a label that grants nothing listed but unticked (Stripe's root, a held label with no account)", () => {
    const bare = acmeAccount({
      labels: acme.labels.map((l) => (l.name === 'prod' ? { ...l, rights: [], actions: [] } : l)),
    });
    const state = addAccount(named(), bare);
    expect(state.accounts).toEqual([{ accountId: bare.id, labels: ['staging', '*root'] }]);
  });

  it('adds an account once: a second add leaves it as the creator left it', () => {
    const once = tickLabel(addAccount(named(), acme), acme, 'prod', false);
    expect(addAccount(once, acme)).toBe(once);
  });

  it('writes «outside prod» by unticking prod: the draft names only what stays ticked', () => {
    const state = tickLabel(addAccount(named(), acme), acme, 'prod', false);
    expect(draftOf(state, NOW).accounts).toEqual([
      { account_id: acme.id, labels: ['staging', '*root'] },
    ]);
    expect(previewOf(state).resolved).toEqual([
      { account_id: acme.id, label_ids: ['label-staging', 'label-account'] },
    ]);
  });

  it('keeps the ticked labels in the account’s order, whatever order they were ticked in', () => {
    let state = addAccount(named(), acme);
    for (const name of ['staging', 'prod', '*root']) state = tickLabel(state, acme, name, false);
    state = tickLabel(state, acme, '*root', true);
    state = tickLabel(state, acme, 'staging', true);
    expect(state.accounts[0]?.labels).toEqual(['staging', '*root']);
  });

  it('refuses an account with every label unticked, beside that account', () => {
    let state = addAccount(addAccount(named(), acme), other);
    for (const name of ['staging', 'prod', '*root']) state = tickLabel(state, other, name, false);
    const preview = previewOf(state);
    expect(preview.ok).toBe(false);
    const [issue] = issuesOfAccount(preview.issues, other.id);
    expect(issue?.code).toBe('no-label-picked');
    expect(issuesOfAccount(preview.issues, acme.id)).toEqual([]);
  });

  it('removes an account, and only that one', () => {
    const state = removeAccount(addAccount(addAccount(named(), acme), other), acme.id);
    expect(state.accounts.map((a) => a.accountId)).toEqual([other.id]);
  });

  it('sends no right, gate, quota, trust level or period: only accounts and labels', () => {
    const draft = draftOf(addAccount(named(), acme), NOW);
    expect(Object.keys(draft).sort()).toEqual(['accounts', 'expires_at', 'name']);
    expect(Object.keys(draft.accounts[0] ?? {}).sort()).toEqual(['account_id', 'labels']);
  });

  it('maps the end', () => {
    expect(expiryOf({ expiry: '7d', expiryCustom: '' }, NOW)).toBe('2026-11-11T09:00:00.000Z');
    expect(
      expiryOf({ expiry: 'keep', expiryCustom: '', keptExpiry: '2027-01-01T00:00:00.000Z' }, NOW),
    ).toBe('2027-01-01T00:00:00.000Z');
    expect(expiryOf({ expiry: 'custom', expiryCustom: 'not a date' }, NOW)).toBe('not a date');
  });
});

describe('mission screen — loading a copy, the platform mission or a proposal', () => {
  it('loads each account with the labels it picks, named as the account names them now', () => {
    const state = loadResolved(context, initialFormState(), [
      { account_id: acme.id, label_ids: ['label-prod', 'label-account'] },
    ]);
    expect(state.accounts).toEqual([{ accountId: acme.id, labels: ['prod', '*root'] }]);
  });

  it('leaves out an account the reader may not use, and a label the account no longer has', () => {
    const state = loadResolved(context, initialFormState(), [
      { account_id: 'someone-elses', label_ids: ['label-prod'] },
      { account_id: acme.id, label_ids: ['label-gone', 'label-staging'] },
    ]);
    expect(state.accounts).toEqual([{ accountId: acme.id, labels: ['staging'] }]);
  });

  it('prefills the platform management mission with the Vaubaan account and every label', () => {
    const draft = platformMissionDraft({ id: 'conn-vaubaan' });
    expect(draft).toEqual({
      name: 'Platform management',
      expires_at: null,
      accounts: [{ account_id: 'conn-vaubaan' }],
    });
  });
});

describe('mission screen — what stands in the way, in words', () => {
  it('says each blocking reason with the account, in the interface’s words', () => {
    const at = { account_id: acme.id };
    expect(issueSentence({ code: 'name-missing', message: '' }, context)).toBe(
      'Give the mission a name.',
    );
    expect(issueSentence({ code: 'no-label-picked', message: '', ...at }, context)).toBe(
      'Acme · Acme main: tick at least one label, or remove the account.',
    );
    expect(
      issueSentence({ code: 'unknown-label', message: '', labels: ['*root'], ...at }, context),
    ).toBe('Acme · Acme main has no label “root” any more: untick it.');
    expect(
      issueSentence({ code: 'account-ambiguous', message: 'As the server said.', ...at }, context),
    ).toBe('As the server said.');
  });

  it('says what the store refused of a save as the gateway worded it, never a status code', () => {
    const refused = 'The mission was not saved: account acme: the label "prod" is gone.';
    expect(issueSentence({ code: 'store-refused', message: refused }, context)).toBe(refused);
  });
});

describe('mission screen — "New mission" from an account page', () => {
  it('starts with the account the reader may put in a mission', () => {
    expect(accountToAdd(context, acme.id)).toBe(acme.id);
  });

  it('opens the blank form for an account the reader cannot use or that does not exist', () => {
    // Not theirs, not shared with them, revoked: absent from what they may put in a mission.
    expect(accountToAdd(context, 'someone-elses-account')).toBeNull();
    expect(accountToAdd([], acme.id)).toBeNull();
    expect(accountToAdd(context, '')).toBeNull();
    expect(accountToAdd(context, null)).toBeNull();
  });
});
