import { describe, expect, it } from 'vitest';

import { previewDraft } from '@/lib/missions/preview';
import { acmeAccount } from '../../../../../tests/support/missions/testing';

import { actionRows } from '../cards/card-model';
import {
  accountToAdd,
  addCard,
  applyCustom,
  draftOf,
  entryOf,
  expiryOf,
  initialFormState,
  issueSentence,
  loadResolved,
  newCard,
  periodChoiceOf,
  periodOf,
  raiseMacroAction,
  removeCard,
  setActionLevel,
  setActionLevels,
  setCardResources,
  type CardState,
  type FormState,
} from './form-state';

const NOW = new Date('2026-11-04T09:00:00.000Z');
const acme = acmeAccount();
const context = [acme];

function card(resourceIds: readonly string[], env: string | null, key = 'c1', nowAndLater = false) {
  return newCard(acme.id, key, { resourceIds, label: nowAndLater ? env : null, env });
}

function withCards(...cards: CardState[]): FormState {
  return cards.reduce(addCard, { ...initialFormState(), name: 'Ship it' });
}

function levelOf(c: CardState, actionId: string) {
  return actionRows(acme, c).find((row) => row.id === actionId)?.level ?? null;
}

describe('mission screen — a card and its macro-actions', () => {
  it('starts empty: no card, a daily period, no end', () => {
    const state = initialFormState();
    expect(state.cards).toEqual([]);
    expect(periodOf(state.period)).toEqual({ kind: 'recurring', length_seconds: 86_400 });
    expect(expiryOf(state, NOW)).toBeNull();
  });

  it('ticks a macro-action at a level: its lines are written, and the draft is issuable', () => {
    const staging = setActionLevel(acme, card(['res-app-staging'], 'staging'), 'read', 'careful');
    expect(Object.keys(staging.entries)).toEqual(['acme.read']);
    expect(levelOf(staging, 'read')).toBe('careful');
    const preview = previewDraft(
      { accounts: context, now: NOW },
      draftOf(context, withCards(staging), NOW),
    );
    expect(preview.ok).toBe(true);
    expect(preview.policy.map((p) => p.risk_id)).toEqual(['acme.read']);
  });

  it('writes only the lines of the card’s environment', () => {
    const prod = setActionLevel(acme, card(['res-app-prod'], 'prod'), 'change', 'autonomous');
    expect(Object.keys(prod.entries)).toEqual(['acme[prod].write']);
    const staging = setActionLevel(
      acme,
      card(['res-app-staging'], 'staging'),
      'change',
      'autonomous',
    );
    expect(Object.keys(staging.entries).sort()).toEqual([
      'acme[staging].bulk-delete',
      'acme[staging].write',
    ]);
  });

  it('reads Custom once a line differs from its level, and goes back to a level on a click', () => {
    const ticked = setActionLevel(acme, card(['res-app-staging'], 'staging'), 'read', 'careful');
    const line = ticked.entries['acme.read'];
    if (!line) throw new Error('no line');
    const custom = applyCustom(
      acme,
      ticked,
      'read',
      { 'acme.read': { ...line, quota: '7' } },
      'careful',
    );
    expect(levelOf(custom, 'read')).toBe('custom');
    expect(custom.trustLevels.read).toBe('careful');
    const back = setActionLevel(acme, custom, 'read', 'trusting');
    expect(levelOf(back, 'read')).toBe('trusting');
  });

  it('sets every row to one trust level at once, custom and unticked ones included', () => {
    let c = setActionLevel(acme, card(['res-app-staging'], 'staging'), 'read', 'careful');
    c = setActionLevel(acme, c, 'administer', 'careful');
    const line = c.entries['acme.read'];
    if (!line) throw new Error('no line');
    c = applyCustom(acme, c, 'read', { 'acme.read': { ...line, quota: '7' } }, 'careful');
    expect(levelOf(c, 'read')).toBe('custom');
    // An unticked row is ticked at the level.
    const untouched = setActionLevel(acme, c, 'administer', null);
    expect(levelOf(untouched, 'administer')).toBeNull();
    const careful = setActionLevels(acme, untouched, ['read', 'administer'], 'careful');
    expect(levelOf(careful, 'administer')).toBe('careful');
    const all = setActionLevels(acme, c, ['read', 'administer'], 'autonomous');
    expect(levelOf(all, 'read')).toBe('autonomous');
    expect(levelOf(all, 'administer')).toBe('autonomous');
    expect(all).toEqual(
      setActionLevel(
        acme,
        setActionLevel(acme, c, 'read', 'autonomous'),
        'administer',
        'autonomous',
      ),
    );
  });

  it('unticks a macro-action when Custom leaves every line out, and keeps the other lines', () => {
    let c = setActionLevel(acme, card(['res-app-staging'], 'staging'), 'read', 'careful');
    c = setActionLevel(acme, c, 'administer', 'careful');
    const out = applyCustom(acme, c, 'administer', { 'acme.admin': null }, 'careful');
    expect(levelOf(out, 'administer')).toBeNull();
    expect(out.trustLevels.administer).toBeUndefined();
    expect(Object.keys(out.entries)).toEqual(['acme.read']);
  });

  it('rewrites the macro-actions at their level when the resources change, keeps Custom ones', () => {
    let c = setActionLevel(acme, card([], 'staging', 'c1', true), 'change', 'careful');
    // A card holding a label only reaches no staging item by name: the qualified lines wait.
    expect(Object.keys(c.entries)).toEqual([]);
    c = setCardResources(acme, c, {
      resourceIds: ['res-app-staging'],
      label: 'staging',
      env: 'staging',
    });
    expect(Object.keys(c.entries)).toEqual(['acme[staging].write']);
    const custom = applyCustom(
      acme,
      c,
      'change',
      {
        'acme[staging].write': entryOf({
          quota: 3,
          rate_limit: { max: 1, window_seconds: 60 },
          gate: 'approval',
        }),
      },
      'careful',
    );
    const moved = setCardResources(acme, custom, {
      resourceIds: [],
      label: 'staging',
      env: 'staging',
    });
    expect(moved.entries['acme[staging].write']?.quota).toBe('3');
  });

  it('removes a card', () => {
    const state = withCards(
      card(['res-app-staging'], 'staging', 'a'),
      card(['res-app-prod'], 'prod', 'b'),
    );
    expect(removeCard(state, 'a').cards.map((c) => c.key)).toEqual(['b']);
  });
});

describe('mission screen — the draft', () => {
  it('sends one account per account, its cards as holdings, in screen order', () => {
    const staging = setActionLevel(
      acme,
      card(['res-app-staging'], 'staging', 'a', true),
      'read',
      'careful',
    );
    const prod = setActionLevel(acme, card(['res-app-prod'], 'prod', 'b'), 'read', 'trusting');
    const draft = draftOf(context, withCards(staging, prod), NOW);
    expect(draft.accounts).toHaveLength(1);
    const sets = draft.accounts[0]?.holdings ?? [];
    expect(sets.map((s) => s.resources)).toEqual([
      { scope: 'selected', resource_ids: ['res-app-staging'] },
      { scope: 'selected', resource_ids: ['res-app-prod'] },
    ]);
    // "Future" on a labelled group: the card holds that label, now and later.
    expect(sets.map((s) => s.label ?? null)).toEqual(['staging', null]);
    expect(sets[1]?.trust_levels).toEqual({ read: 'trusting' });
    const preview = previewDraft({ accounts: context, now: NOW }, draft);
    expect(preview.ok).toBe(true);
    expect(preview.resolved[0]?.holdings.map((s) => s.label)).toEqual(['staging', null]);
  });

  it('a card holding a label now and later sends that label and no item', () => {
    const labelled = setActionLevel(acme, card([], 'prod', 'a', true), 'read', 'careful');
    const set = draftOf(context, withCards(labelled), NOW).accounts[0]?.holdings?.[0];
    expect(set).toMatchObject({
      resources: { scope: 'selected', resource_ids: [] },
      label: 'prod',
    });
  });

  it('reaches an account that lists no resource as itself', () => {
    const bare = acmeAccount({ resources: [] });
    const c = setActionLevel(
      bare,
      newCard(bare.id, 'a', { resourceIds: [], label: null, env: null }),
      'read',
      'careful',
    );
    const draft = draftOf([bare], withCards(c), NOW);
    expect(draft.accounts[0]?.holdings?.[0]?.resources).toEqual({ scope: 'all' });
    expect(previewDraft({ accounts: [bare], now: NOW }, draft).ok).toBe(true);
  });

  it('refuses a card that ticks nothing, and two cards that hold one label', () => {
    const empty = previewDraft(
      { accounts: context, now: NOW },
      draftOf(context, withCards(card(['res-app-staging'], 'staging')), NOW),
    );
    expect(empty.issues.map((i) => i.code)).toContain('no-accepted-risk');
    const a = setActionLevel(
      acme,
      card(['res-app-staging'], 'staging', 'a', true),
      'read',
      'careful',
    );
    const b = setActionLevel(acme, card([], 'staging', 'b', true), 'read', 'careful');
    const twice = previewDraft(
      { accounts: context, now: NOW },
      draftOf(context, withCards(a, b), NOW),
    );
    expect(twice.issues.map((i) => i.code)).toContain('holdings-overlap');
  });

  it('maps the period and the end', () => {
    expect(periodChoiceOf({ kind: 'one-off' })).toBe('one-off');
    expect(periodChoiceOf({ kind: 'recurring', length_seconds: 604_800 })).toBe('week');
    expect(expiryOf({ expiry: '7d', expiryCustom: '' }, NOW)).toBe('2026-11-11T09:00:00.000Z');
    expect(
      expiryOf({ expiry: 'keep', expiryCustom: '', keptExpiry: '2027-01-01T00:00:00.000Z' }, NOW),
    ).toBe('2027-01-01T00:00:00.000Z');
  });
});

describe('mission screen — loading a mission', () => {
  const line = (risk_id: string) => ({
    risk_id,
    quota: 100,
    rate_limit: { max: 60, window_seconds: 60 },
    gate: 'auto' as const,
  });

  it('loads one card per holding, with its lines, its level and its label', () => {
    const state = loadResolved(context, initialFormState(), [
      {
        account_id: acme.id,
        holdings: [
          {
            id: 'set-1',
            resources: { scope: 'selected', resource_ids: ['res-app-staging'] },
            label: 'staging',
            everything_i_hold: false,
            policy: [line('acme.read')],
            trust_levels: { read: 'careful' },
          },
        ],
      },
    ]);
    expect(state.cards).toHaveLength(1);
    const [only] = state.cards;
    expect(only).toMatchObject({ key: 'set-1', id: 'set-1', label: 'staging', env: 'staging' });
    expect(only && levelOf(only, 'read')).toBe('careful');
  });

  it('a trust raise rewrites one macro-action and names the hand edits it replaces', () => {
    let c = setActionLevel(acme, card(['res-app-staging'], 'staging'), 'read', 'careful');
    const line0 = c.entries['acme.read'];
    if (!line0) throw new Error('no line');
    c = applyCustom(acme, c, 'read', { 'acme.read': { ...line0, quota: '1' } }, 'careful');
    const raised = raiseMacroAction(acme, c, 'read', 'trusting');
    expect(raised.replaced).toEqual(['acme.read']);
    expect(levelOf(raised.card, 'read')).toBe('trusting');
    const clean = raiseMacroAction(
      acme,
      setActionLevel(acme, card(['res-app-staging'], 'staging'), 'read', 'careful'),
      'read',
      'trusting',
    );
    expect(clean.replaced).toEqual([]);
  });
});

describe('mission screen — what stands in the way, in words', () => {
  it('says each blocking reason with the account, and the card rules in the interface’s words', () => {
    const at = { account_id: acme.id };
    expect(issueSentence({ code: 'name-missing', message: '' }, context)).toBe(
      'Give the mission a name.',
    );
    expect(
      issueSentence({ code: 'rule-broken', message: 'As the rule says.', ...at }, context),
    ).toBe('As the rule says.');
    expect(issueSentence({ code: 'holdings-overlap', message: '', ...at }, context)).toContain(
      'in two cards',
    );
    expect(
      issueSentence({ code: 'unknown-risk', message: 'As the server said.', ...at }, context),
    ).toBe('As the server said.');
  });

  it('says what the store refused of a save as the gateway worded it, never a status code', () => {
    const refused = 'The mission was not saved: account acme: the label "prod" is held twice.';
    expect(issueSentence({ code: 'store-refused', message: refused }, context)).toBe(refused);
  });
});

describe('mission screen — "New mission" from an account page', () => {
  it('opens "+ Add an account" on the account the reader may put in a mission', () => {
    expect(accountToAdd(context, acme.id)).toBe(acme.id);
  });

  it('opens the blank form, nothing selected, for an account the reader cannot use or that does not exist', () => {
    // Not theirs, not shared with them, revoked: absent from what they may put in a mission.
    expect(accountToAdd(context, 'someone-elses-account')).toBeNull();
    expect(accountToAdd([], acme.id)).toBeNull();
    expect(accountToAdd(context, '')).toBeNull();
    expect(accountToAdd(context, null)).toBeNull();
  });
});
