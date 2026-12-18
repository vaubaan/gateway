/**
 * The rule's choice for a resource seen for the first time, and the hand placement that
 * releases a hold (risk model §4.7 "Future resources"), pure.
 */
import { describe, expect, it } from 'vitest';

import { placesByHand } from '../../lib/labels/sorting';
import type { AccountSorting } from '../store/repositories/account-sorting';
import type { AccountResourceRecord, Iso } from '../store/types';
import { holdAtFirstSight, releasedByHand } from './resource-holds';

const AT = '2026-12-14T09:00:00.000Z' as Iso;

function resource(ref: string, over: Partial<AccountResourceRecord> = {}): AccountResourceRecord {
  return {
    id: `r-${ref}`,
    accountId: 'acc',
    ref,
    labels: [],
    serviceLabel: null,
    level: null,
    displayName: ref,
    discoveredAt: AT,
    metadata: null,
    ownerMetadata: null,
    displayNameEdited: false,
    hidden: false,
    hiddenEdited: false,
    staleSince: null,
    ...over,
  };
}

function sorting(future: 'auto' | 'never' | 'approval', held: string[] = []): AccountSorting {
  return {
    labels: [{ id: 'L-apps', accountId: 'acc', name: 'apps', builtin: null, level: 'app' }],
    rules: [
      {
        id: 'rule-1',
        position: 1,
        labelId: 'L-apps',
        level: null,
        operator: 'or',
        future,
        conditions: [{ field: 'name', glob: 'app-*', negated: false }],
      },
      {
        id: 'rule-2',
        position: 2,
        labelId: null,
        level: null,
        operator: 'or',
        future: 'never',
        conditions: [{ field: 'name', glob: 'tmp-*', negated: false }],
      },
    ],
    rights: [],
    unsorted: [],
    holds: held.map((ref) => ({
      resourceId: `r-${ref}`,
      accountId: 'acc',
      labelId: 'L-apps',
      ruleSentence: 'rule',
      state: 'never' as const,
      createdAt: AT,
      decidedAt: null,
      decidedByUserId: null,
    })),
  };
}

const notSelf = () => false;

describe('holdAtFirstSight', () => {
  it('holds under never and approval, naming the label and the rule; never under auto', () => {
    expect(holdAtFirstSight(null, sorting('never'), resource('app-new'), notSelf)).toEqual({
      resourceId: 'r-app-new',
      accountId: 'acc',
      labelId: 'L-apps',
      ruleSentence: 'items matching app-* → apps, new ones: never',
      state: 'never',
    });
    expect(holdAtFirstSight(null, sorting('approval'), resource('app-new'), notSelf)?.state).toBe(
      'asked',
    );
    expect(holdAtFirstSight(null, sorting('auto'), resource('app-new'), notSelf)).toBeNull();
  });

  it('holds nothing in no label, caught by no rule, stale, or of the instance itself', () => {
    const never = sorting('never');
    expect(holdAtFirstSight(null, never, resource('tmp-1'), notSelf)).toBeNull();
    expect(holdAtFirstSight(null, never, resource('other'), notSelf)).toBeNull();
    expect(
      holdAtFirstSight(null, never, resource('app-x', { staleSince: AT }), notSelf),
    ).toBeNull();
    expect(holdAtFirstSight(null, never, resource('app-gateway'), () => true)).toBeNull();
  });
});

describe('a hand placement', () => {
  const exact = (glob: string, field = 'name', future: 'auto' | 'never' = 'auto') => ({
    labelId: 'L-apps',
    future,
    conditions: [{ field, glob, negated: false }],
  });

  it('is an exact rule on that one resource, by name or identifier, into a label, auto', () => {
    const r = resource('app-new', { displayName: 'App New' });
    expect(placesByHand(exact('App New'), r)).toBe(true);
    expect(placesByHand(exact('app-new', 'identifier'), r)).toBe(true);
    expect(placesByHand(exact('app-*'), r)).toBe(false);
    expect(placesByHand(exact('App New', 'name', 'never'), r)).toBe(false);
    expect(placesByHand({ ...exact('App New'), labelId: null }, r)).toBe(false);
    expect(
      placesByHand(
        { ...exact('App New'), conditions: [{ field: 'name', glob: 'App New', negated: true }] },
        r,
      ),
    ).toBe(false);
  });

  it('releases only the held resources an exact rule now catches', () => {
    const held = sorting('never', ['app-new', 'app-two']);
    const placed: AccountSorting = {
      ...held,
      rules: [
        { id: 'hand', position: 1, operator: 'or', level: null, ...exact('app-new') },
        ...held.rules,
      ],
    };
    const all = [resource('app-new'), resource('app-two'), resource('app-staging')];
    expect(releasedByHand(null, held, all)).toEqual([]);
    expect(releasedByHand(null, placed, all)).toEqual(['r-app-new']);
  });
});
