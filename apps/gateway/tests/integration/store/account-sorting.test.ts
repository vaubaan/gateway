/**
 * An account's labels, rules and rights in the store (migration 0057; ADR
 * each-label-carries-its-rights-a-mission-picks-labels): the built-in labels exist from
 * the account's creation, an owner's write replaces the rest in one transaction, a label
 * kept by name keeps its id.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  InvariantError,
  LabelWriteError,
  UnknownRiskIdError,
} from '../../../src/server/store/errors.ts';
import type { Store } from '../../../src/server/store/index.ts';
import { sortAccount, conditionOf } from '../../support/store/labels.ts';
import { openTestStore } from '../../support/store/testing.ts';

/** The catalog these tests write against: `github.actions.X` caps its rate at 30 a minute. */
const CATALOG = {
  has: (riskId: string) =>
    ['github.contents.W', 'github.issues.W', 'github.actions.X'].includes(riskId),
  rateCeilingPerMinute: (riskId: string) => (riskId === 'github.actions.X' ? 30 : null),
};

describe("store: an account's labels, rules and rights", () => {
  let store: Store;
  let accountId: string;

  beforeEach(async () => {
    store = openTestStore({ catalog: CATALOG }).store;
    const owner = (
      await store.users.upsertFromIdp({ issuer: 'http://idp.test', subject: 'o', email: 'o@x' })
    ).id;
    accountId = (
      await store.accounts.create({
        service: 'github',
        owner: { kind: 'user', id: owner },
        displayName: 'acme/web',
        credential: null,
      })
    ).id;
  });

  afterEach(() => store.close());

  it('gives a new account the built-in labels "account" and "open", with no right and no rule', () => {
    const sorting = store.accountSorting.sortingOf(accountId);
    expect(sorting.labels.map((l) => [l.name, l.builtin])).toEqual([
      ['*account', 'account'],
      ['*open', 'open'],
    ]);
    expect(sorting.rules).toEqual([]);
    expect(sorting.rights).toEqual([]);
    store.accountSorting.ensureBuiltinLabels(accountId);
    expect(store.accountSorting.sortingOf(accountId).labels).toHaveLength(2);
  });

  it('writes labels in order, rules first match wins, and each label its rights', () => {
    const ids = sortAccount(store, accountId, {
      labels: {
        prod: {
          when: ['name main', 'name release/*'],
          rights: { 'github.contents.W': 'approval' },
        },
        dev: {
          when: ['name *', '!name tmp/*'],
          operator: 'and',
          rights: { 'github.contents.W': { quota: 50 } },
        },
      },
      account: { 'github.issues.W': 'auto' },
    });
    const sorting = store.accountSorting.sortingOf(accountId);
    expect(sorting.rules.map((r) => [r.position, r.labelId, r.operator, r.conditions])).toEqual([
      [1, ids.prod, 'or', [conditionOf('name main'), conditionOf('name release/*')]],
      [2, ids.dev, 'and', [conditionOf('name *'), { field: 'name', glob: 'tmp/*', negated: true }]],
    ]);
    expect(sorting.rights).toContainEqual(
      expect.objectContaining({ labelId: ids.prod, riskId: 'github.contents.W', gate: 'approval' }),
    );
    expect(sorting.rights).toContainEqual(
      expect.objectContaining({ labelId: ids.dev, quota: 50, periodSeconds: 86_400 }),
    );
    expect(sorting.rights).toContainEqual(
      expect.objectContaining({ labelId: ids['*account'], riskId: 'github.issues.W' }),
    );
  });

  it('keeps the id of a label kept by name, and deletes a label left out', () => {
    const first = sortAccount(store, accountId, { labels: { prod: {}, dev: {} } });
    const second = sortAccount(store, accountId, { labels: { prod: {} } });
    expect(second.prod).toBe(first.prod);
    expect(second.dev).toBeUndefined();
    expect(second['*account']).toBe(first['*account']);
  });

  it('refuses a rule or a right on a label the account does not have, and a name starting with *', () => {
    expect(() =>
      store.accountSorting.replaceSorting(accountId, {
        labels: [],
        rules: [],
        rights: [
          {
            label: 'ghost',
            riskId: 'github.contents.W',
            gate: 'auto',
            quota: 1,
            periodSeconds: 60,
            rateLimit: 1,
            rateWindowSeconds: 60,
          },
        ],
      }),
    ).toThrow(LabelWriteError);
    expect(() => sortAccount(store, accountId, { labels: { '*mine': {} } })).toThrow(
      LabelWriteError,
    );
    // Nothing of a refused write stays.
    expect(store.accountSorting.sortingOf(accountId).labels).toHaveLength(2);
  });

  it('refuses a right on a risk the catalog does not know, inside the transaction: nothing written', () => {
    const before = sortAccount(store, accountId, {
      labels: { prod: { when: ['name main'], rights: { 'github.contents.W': 'approval' } } },
    });
    const sorting = store.accountSorting.sortingOf(accountId);
    expect(() =>
      sortAccount(store, accountId, {
        labels: {
          prod: { when: ['name main'], rights: { 'github.contents.W': 'auto' } },
          dev: { when: ['name *'], rights: { 'github.no-such-risk': 'auto' } },
        },
      }),
    ).toThrow(UnknownRiskIdError);
    // Neither the new label, nor its rule, nor the changed gate: the account as it was.
    expect(store.accountSorting.sortingOf(accountId)).toEqual(sorting);
    expect(sorting.labels.find((l) => l.name === 'prod')?.id).toBe(before.prod);
  });

  it("refuses a rate faster than the catalog's ceiling, and accepts one at the ceiling", () => {
    const sorting = store.accountSorting.sortingOf(accountId);
    expect(() =>
      sortAccount(store, accountId, {
        labels: {},
        // 31 a minute, over the ceiling of 30.
        account: { 'github.actions.X': { rateLimit: 31, rateWindowSeconds: 60 } },
      }),
    ).toThrow(InvariantError);
    expect(() =>
      sortAccount(store, accountId, {
        labels: {},
        // 1 a second is 60 a minute: over it too, whatever the window.
        account: { 'github.actions.X': { rateLimit: 1, rateWindowSeconds: 1 } },
      }),
    ).toThrow(/rate limit exceeds the catalog ceiling of 30 per minute/);
    expect(store.accountSorting.sortingOf(accountId)).toEqual(sorting);

    sortAccount(store, accountId, {
      labels: {},
      account: { 'github.actions.X': { rateLimit: 30, rateWindowSeconds: 60 } },
    });
    expect(store.accountSorting.sortingOf(accountId).rights).toEqual([
      expect.objectContaining({ riskId: 'github.actions.X', rateLimit: 30, rateWindowSeconds: 60 }),
    ]);
  });
});
