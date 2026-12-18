/**
 * Where the rules place an account's resources (risk model §4.7): the first rule that matches
 * puts a resource in its label; what no rule places, or a rule's `never` or `approval` holds
 * out, is in the Unsorted label of its type; a stale resource, or one of the instance's own
 * hosting, is in no label at all.
 */
import { describe, expect, it } from 'vitest';

import type { AccountSorting } from '../store/repositories/account-sorting';
import type { AccountResourceRecord } from '../store/types';
import { resourcesByLabel, unsortedLabelsOf, type FieldSources } from './label-placement';

function resource(
  ref: string,
  level: string | null,
  extra: Partial<AccountResourceRecord> = {},
): AccountResourceRecord {
  return {
    id: `r-${ref}`,
    accountId: 'acc',
    ref,
    labels: [],
    serviceLabel: null,
    level,
    displayName: ref,
    discoveredAt: '2026-12-17T00:00:00.000Z',
    metadata: null,
    ownerMetadata: null,
    displayNameEdited: false,
    hidden: false,
    hiddenEdited: false,
    staleSince: null,
    ...extra,
  };
}

const TWO_TYPES: FieldSources = { grant: ['domain', 'list'] };

const SORTING: AccountSorting = {
  labels: [
    { id: 'L-root', accountId: 'acc', name: '*root', builtin: 'root', level: 'root' },
    { id: 'L-news', accountId: 'acc', name: 'news', builtin: null, level: 'list' },
  ],
  rules: [
    {
      id: 'r1',
      position: 1,
      labelId: 'L-news',
      level: null,
      operator: 'or',
      future: 'auto',
      conditions: [{ field: 'name', glob: 'news-*', negated: false }],
    },
    {
      id: 'r2',
      position: 2,
      labelId: 'L-news',
      level: null,
      operator: 'or',
      future: 'never',
      conditions: [{ field: 'name', glob: 'held-*', negated: false }],
    },
  ],
  rights: [],
  holds: [
    {
      resourceId: 'r-held-1',
      accountId: 'acc',
      labelId: 'L-news',
      ruleSentence: 'name held-*',
      state: 'never',
      createdAt: '2026-12-17T00:00:00.000Z',
      decidedAt: null,
      decidedByUserId: null,
    },
  ],
  unsorted: [
    { id: 'U-domain', accountId: 'acc', level: 'domain' },
    { id: 'U-list', accountId: 'acc', level: 'list' },
  ],
};

const byRef = (placed: Map<string, AccountResourceRecord[]>) =>
  Object.fromEntries([...placed].map(([label, list]) => [label, list.map((r) => r.ref)]));

describe('resourcesByLabel', () => {
  it('puts what no rule places, and what a rule holds out, in the Unsorted label of its type', () => {
    const placed = resourcesByLabel(
      TWO_TYPES,
      SORTING,
      [
        resource('news-fr', 'list'),
        resource('acme.com', 'domain'),
        resource('other', 'list'),
        resource('held-1', 'list'),
      ],
      () => false,
    );
    expect(byRef(placed)).toEqual({
      'L-news': ['news-fr'],
      'U-domain': ['acme.com'],
      'U-list': ['other', 'held-1'],
    });
  });

  it('leaves a stale resource, one of the instance, and one of no known type in no label', () => {
    const placed = resourcesByLabel(
      TWO_TYPES,
      SORTING,
      [
        resource('gone', 'list', { staleSince: '2026-12-16T00:00:00.000Z' }),
        resource('self', 'domain'),
        resource('untyped', null),
      ],
      (r) => r.ref === 'self',
    );
    expect(byRef(placed)).toEqual({});
  });

  it('reads the one type of a one-level plugin for a resource listed without one', () => {
    const oneType: AccountSorting = {
      ...SORTING,
      rules: [],
      holds: [],
      unsorted: [{ id: 'U-space', accountId: 'acc', level: 'space' }],
    };
    expect(
      byRef(resourcesByLabel({ grant: ['space'] }, oneType, [resource('a', null)], () => false)),
    ).toEqual({ 'U-space': ['a'] });
  });
});

describe('unsortedLabelsOf', () => {
  it('finds the Unsorted label of a type, none for an unknown one', () => {
    const of = unsortedLabelsOf(SORTING);
    expect(of('list')).toBe('U-list');
    expect(of('project')).toBeNull();
    expect(of(null)).toBeNull();
  });
});
