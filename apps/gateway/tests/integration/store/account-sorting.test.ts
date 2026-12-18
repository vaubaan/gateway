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
  SortingStaleError,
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
        firstUserId: owner,
        displayName: 'acme/web',
        credential: null,
      })
    ).id;
  });

  afterEach(() => store.close());

  it('gives a new account the built-in label root, with no right and no rule', () => {
    const sorting = store.accountSorting.sortingOf(accountId);
    expect(sorting.labels.map((l) => [l.name, l.builtin])).toEqual([['*root', 'root']]);
    expect(sorting.rules).toEqual([]);
    expect(sorting.rights).toEqual([]);
    store.accountSorting.ensureBuiltinLabels(accountId);
    expect(store.accountSorting.sortingOf(accountId).labels).toHaveLength(1);
  });

  it('writes labels in order, rules first match wins, and each label its rights', () => {
    const ids = sortAccount(store, accountId, {
      level: 'branch',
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
      expect.objectContaining({ labelId: ids['*root'], riskId: 'github.issues.W' }),
    );
  });

  it('points a rule with no label at the Unsorted of its type, made when the type is new', () => {
    const write = (rules: { label: string | null; level?: string }[]) =>
      store.accountSorting.replaceSorting(accountId, {
        labels: [
          { name: 'prod', level: 'branch' },
          { name: 'apps', level: 'repository' },
        ],
        rules: rules.map((r) => ({ ...r, operator: 'or', conditions: [conditionOf('name x*')] })),
        rights: [],
      });
    expect(() => write([{ label: null }])).toThrow(LabelWriteError);
    const sorting = write([{ label: null, level: 'repository' }, { label: 'prod' }]);
    expect(sorting.unsorted.map((u) => u.level)).toEqual(['repository']);
    expect(sorting.rules.map((r) => [r.labelId, r.level])).toEqual([
      [null, 'repository'],
      [sorting.labels.find((l) => l.name === 'prod')!.id, null],
    ]);
    // One Unsorted known: a rule into Unsorted that names no type sends to it.
    const again = write([{ label: null }]);
    expect(again.unsorted).toEqual(sorting.unsorted);
    expect(again.rules.map((r) => r.level)).toEqual(['repository']);
  });

  it('keeps the id of a label kept by name, and deletes a label left out', () => {
    const first = sortAccount(store, accountId, { level: 'branch', labels: { prod: {}, dev: {} } });
    const second = sortAccount(store, accountId, { level: 'branch', labels: { prod: {} } });
    expect(second.prod).toBe(first.prod);
    expect(second.dev).toBeUndefined();
    expect(second['*root']).toBe(first['*root']);
  });

  it('renames a label given with its id in place: same id, its rules and rights follow the new name', () => {
    const first = sortAccount(store, accountId, {
      level: 'branch',
      labels: { prod: { when: ['name main'], rights: { 'github.contents.W': 'approval' } } },
    });
    const sorting = store.accountSorting.replaceSorting(accountId, {
      labels: [{ id: first.prod, name: 'production', level: 'branch' }],
      rules: [{ label: 'production', operator: 'or', conditions: [conditionOf('name main')] }],
      rights: [
        {
          label: 'production',
          riskId: 'github.contents.W',
          gate: 'approval',
          quota: 1,
          periodSeconds: 86_400,
          rateLimit: 1,
          rateWindowSeconds: 60,
        },
      ],
    });
    const renamed = sorting.labels.find((l) => l.name === 'production');
    expect(renamed?.id).toBe(first.prod);
    expect(sorting.labels.map((l) => l.name)).not.toContain('prod');
    expect(sorting.rules[0]?.labelId).toBe(first.prod);
    expect(sorting.rights[0]?.labelId).toBe(first.prod);
  });

  it('lets two labels swap names, each keeping its id', () => {
    const first = sortAccount(store, accountId, { level: 'branch', labels: { prod: {}, dev: {} } });
    const sorting = store.accountSorting.replaceSorting(accountId, {
      labels: [
        { id: first.prod, name: 'dev', level: 'branch' },
        { id: first.dev, name: 'prod', level: 'branch' },
      ],
      rules: [],
      rights: [],
    });
    const idOf = Object.fromEntries(sorting.labels.map((l) => [l.name, l.id]));
    expect(idOf).toMatchObject({ dev: first.prod, prod: first.dev });
  });

  it('refuses a label id of another account, an unknown one, a built-in one, or one given twice: nothing written', async () => {
    const mine = sortAccount(store, accountId, {
      level: 'branch',
      labels: { prod: { when: ['name main'] } },
    });
    const otherAccount = (
      await store.accounts.create({
        service: 'github',
        firstUserId: (
          await store.users.upsertFromIdp({
            issuer: 'http://idp.test',
            subject: 'p',
            email: 'p@x',
          })
        ).id,
        displayName: 'acme/other',
        credential: null,
      })
    ).id;
    const theirs = sortAccount(store, otherAccount, { level: 'branch', labels: { secret: {} } });
    const before = store.accountSorting.sortingOf(accountId);
    const write = (labels: { id?: string; name: string }[]) => () =>
      store.accountSorting.replaceSorting(accountId, {
        labels: labels.map((label) => ({ ...label, level: 'branch' })),
        rules: [],
        rights: [],
      });
    expect(write([{ id: theirs.secret, name: 'secret' }])).toThrow(LabelWriteError);
    expect(write([{ id: 'no-such-label', name: 'ghost' }])).toThrow(LabelWriteError);
    expect(write([{ id: mine['*root'], name: 'account-renamed' }])).toThrow(LabelWriteError);
    expect(
      write([
        { id: mine.prod, name: 'a' },
        { id: mine.prod, name: 'b' },
      ]),
    ).toThrow(LabelWriteError);
    expect(write([{ name: 'twice' }, { name: 'twice' }])).toThrow(LabelWriteError);
    // The other account's label was not adopted, and nothing of either write stays.
    expect(store.accountSorting.sortingOf(accountId)).toEqual(before);
    expect(store.accountSorting.sortingOf(otherAccount).labels.map((l) => l.id)).toContain(
      theirs.secret,
    );
  });

  it('refuses a write computed on a revision saved over since: "preview again", nothing written', () => {
    sortAccount(store, accountId, { level: 'branch', labels: { prod: { when: ['name main'] } } });
    const previewed = store.accountSorting.revisionOf(accountId);
    // Another owner saves in between.
    sortAccount(store, accountId, {
      level: 'branch',
      labels: { prod: { when: ['name main', 'name release/*'] } },
    });
    const between = store.accountSorting.sortingOf(accountId);
    expect(store.accountSorting.revisionOf(accountId)).not.toBe(previewed);
    expect(() =>
      store.accountSorting.replaceSorting(accountId, {
        labels: [{ name: 'prod', level: 'branch' }],
        rules: [],
        rights: [],
        revision: previewed,
      }),
    ).toThrow(SortingStaleError);
    expect(store.accountSorting.sortingOf(accountId)).toEqual(between);
    // On the current revision, the same write goes through.
    store.accountSorting.replaceSorting(accountId, {
      labels: [{ name: 'prod', level: 'branch' }],
      rules: [],
      rights: [],
      revision: store.accountSorting.revisionOf(accountId),
    });
    expect(store.accountSorting.sortingOf(accountId).rules).toEqual([]);
  });

  it('keeps the revision when nothing changes, though every write renews the rule ids', () => {
    const spec = { labels: { prod: { when: ['name main'] } } };
    sortAccount(store, accountId, spec);
    const revision = store.accountSorting.revisionOf(accountId);
    sortAccount(store, accountId, spec);
    expect(store.accountSorting.revisionOf(accountId)).toBe(revision);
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
    expect(() =>
      sortAccount(store, accountId, { level: 'branch', labels: { '*mine': {} } }),
    ).toThrow(LabelWriteError);
    // Nothing of a refused write stays.
    expect(store.accountSorting.sortingOf(accountId).labels).toHaveLength(1);
  });

  it('refuses a right on a risk the catalog does not know, inside the transaction: nothing written', () => {
    const before = sortAccount(store, accountId, {
      level: 'branch',
      labels: { prod: { when: ['name main'], rights: { 'github.contents.W': 'approval' } } },
    });
    const sorting = store.accountSorting.sortingOf(accountId);
    expect(() =>
      sortAccount(store, accountId, {
        level: 'branch',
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
        level: 'branch',
        labels: {},
        // 31 a minute, over the ceiling of 30.
        account: { 'github.actions.X': { rateLimit: 31, rateWindowSeconds: 60 } },
      }),
    ).toThrow(InvariantError);
    expect(() =>
      sortAccount(store, accountId, {
        level: 'branch',
        labels: {},
        // 1 a second is 60 a minute: over it too, whatever the window.
        account: { 'github.actions.X': { rateLimit: 1, rateWindowSeconds: 1 } },
      }),
    ).toThrow(/rate limit exceeds the catalog ceiling of 30 per minute/);
    expect(store.accountSorting.sortingOf(accountId)).toEqual(sorting);

    sortAccount(store, accountId, {
      level: 'branch',
      labels: {},
      account: { 'github.actions.X': { rateLimit: 30, rateWindowSeconds: 60 } },
    });
    expect(store.accountSorting.sortingOf(accountId).rights).toEqual([
      expect.objectContaining({ riskId: 'github.actions.X', rateLimit: 30, rateWindowSeconds: 60 }),
    ]);
  });
});
