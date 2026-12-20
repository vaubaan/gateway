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
    parentRef: null,
    fields: null,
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
      // An exact rule into Unsorted, as migration 0078 writes one for a resource held out.
      id: 'r0',
      position: 1,
      labelId: null,
      level: 'list',
      operator: 'or',
      conditions: [{ field: 'name', glob: 'news-held', negated: false }],
    },
    {
      id: 'r1',
      position: 2,
      labelId: 'L-news',
      level: null,
      operator: 'or',
      conditions: [{ field: 'name', glob: 'news-*', negated: false }],
    },
  ],
  rights: [],
  unsorted: [
    { id: 'U-domain', accountId: 'acc', level: 'domain' },
    { id: 'U-list', accountId: 'acc', level: 'list' },
  ],
};

const byRef = (placed: Map<string, AccountResourceRecord[]>) =>
  Object.fromEntries([...placed].map(([label, list]) => [label, list.map((r) => r.ref)]));

describe('resourcesByLabel', () => {
  it('puts what no rule places, and what an exact rule sends there, in the Unsorted label of its type', () => {
    const placed = resourcesByLabel(
      TWO_TYPES,
      SORTING,
      [
        resource('news-fr', 'list'),
        resource('acme.com', 'domain'),
        resource('other', 'list'),
        resource('news-held', 'list'),
      ],
      () => false,
      undefined,
    );
    expect(byRef(placed)).toEqual({
      'L-news': ['news-fr'],
      'U-domain': ['acme.com'],
      'U-list': ['other', 'news-held'],
    });
  });

  it('places a stale resource as a live one; leaves one of the instance and one of no known type in no label', () => {
    const placed = resourcesByLabel(
      TWO_TYPES,
      SORTING,
      [
        resource('gone', 'list', { staleSince: '2026-12-16T00:00:00.000Z' }),
        resource('self', 'domain'),
        resource('untyped', null),
      ],
      (r) => r.ref === 'self',
      undefined,
    );
    expect(byRef(placed)).toEqual({ 'U-list': ['gone'] });
  });

  it('reads the one type of a one-level plugin for a resource listed without one', () => {
    const oneType: AccountSorting = {
      ...SORTING,
      rules: [],
      unsorted: [{ id: 'U-space', accountId: 'acc', level: 'space' }],
    };
    expect(
      byRef(
        resourcesByLabel(
          { grant: ['space'] },
          oneType,
          [resource('a', null)],
          () => false,
          undefined,
        ),
      ),
    ).toEqual({ 'U-space': ['a'] });
  });

  it('puts the account itself in the root label, which no rule takes it out of', () => {
    // The root resource matches `news-*`, as a GitHub repository matches `name *`.
    const placed = resourcesByLabel(
      TWO_TYPES,
      SORTING,
      [resource('news-team', 'team'), resource('news-fr', 'list')],
      () => false,
      'team',
    );
    expect(byRef(placed)).toEqual({ 'L-root': ['news-team'], 'L-news': ['news-fr'] });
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
