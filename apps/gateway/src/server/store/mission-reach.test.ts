import { describe, expect, it } from 'vitest';

import { UNLABELLED } from '../../lib/labels/labels.ts';
import { reachedResources, reachedResourcesByHolding, userLabelNames } from './mission-reach.ts';

const STALE = '2026-10-17T00:00:00.000Z';

const rows = [
  { id: 'a', ref: 'app-a', hidden: false, staleSince: null, labels: ['customer-a'] },
  { id: 'b', ref: 'app-b', hidden: true, staleSince: null, labels: [] },
  { id: 'c', ref: 'app-c', hidden: false, staleSince: STALE, labels: ['customer-a'] },
  { id: 'self', ref: 'instance', hidden: false, staleSince: null, labels: ['customer-a'] },
  { id: 'later', ref: 'app-later', hidden: false, staleSince: null, labels: [] },
];
const isSelf = (r: { ref: string }): boolean => r.ref === 'instance';
const ids = (list: readonly { id: string }[]): string[] => list.map((r) => r.id);
/** One holding of an account. */
const holding = (id: string, resourceIds: readonly string[], label: string | null = null) => ({
  id,
  position: 1,
  resourceIds,
  label,
});

describe('reachedResources — what a mission reaches on one account', () => {
  it('named items: the stored ids, minus stale and self; a hidden one named stays', () => {
    const selection = { holdings: [holding('s1', ['a', 'b', 'c', 'self'])] };
    expect(ids(reachedResources(selection, rows, isSelf))).toEqual(['a', 'b']);
  });

  it('no named item and no label reaches nothing, whatever discovery found since', () => {
    const selection = { holdings: [holding('s1', [])] };
    expect(reachedResources(selection, rows, isSelf)).toEqual([]);
  });

  it('a label reaches every live item that carries it when it is read, and only those', () => {
    const selection = { holdings: [holding('s1', [], 'customer-a')] };
    expect(ids(reachedResources(selection, rows, isSelf))).toEqual(['a']);
    // An item labelled since is reached at once; one relabelled out of it no longer is.
    const relabelled = rows.map((r) =>
      r.id === 'later' ? { ...r, labels: ['customer-a'] } : r.id === 'a' ? { ...r, labels: [] } : r,
    );
    expect(ids(reachedResources(selection, relabelled, isSelf))).toEqual(['later']);
  });

  it('a label read on the path reaches every live item: the call says which label it touches', () => {
    const selection = { holdings: [holding('s1', [], 'prod')] };
    expect(ids(reachedResources(selection, rows, isSelf, new Set(['prod'])))).toEqual([
      'a',
      'b',
      'later',
    ]);
  });

  it('each holding reaches its own; the account reaches the union, in its own order', () => {
    const selection = {
      holdings: [holding('s1', ['later']), holding('s2', ['b'], 'customer-a')],
    };
    const byHolding = reachedResourcesByHolding(selection, rows, isSelf);
    expect(ids(byHolding.get('s1') ?? [])).toEqual(['later']);
    expect(ids(byHolding.get('s2') ?? [])).toEqual(['a', 'b']);
    expect(ids(reachedResources(selection, rows, isSelf))).toEqual(['a', 'b', 'later']);
  });
});

describe('reachedResources — a holding of the unlabelled items (risk model §4.7)', () => {
  const unlabelled = { holdings: [holding('s1', [], UNLABELLED)] };

  it("reaches every live item carrying none of the owner's labels; a service label does not count", () => {
    const withService = rows.map((r) => (r.id === 'b' ? { ...r, labels: ['prod'] } : r));
    expect(
      ids(reachedResources(unlabelled, withService, isSelf, new Set(), new Set(['customer-a']))),
    ).toEqual(['b', 'later']);
  });

  it('an item given a label of the owner leaves it from the next read', () => {
    const labelled = rows.map((r) => (r.id === 'later' ? { ...r, labels: ['customer-a'] } : r));
    expect(
      ids(reachedResources(unlabelled, labelled, isSelf, new Set(), new Set(['customer-a']))),
    ).toEqual(['b']);
  });

  it('while the owner has no label, it reaches every live item', () => {
    expect(ids(reachedResources(unlabelled, rows, isSelf))).toEqual(['a', 'b', 'later']);
  });
});

describe('userLabelNames', () => {
  it("names the owner's labels only", () => {
    expect([
      ...userLabelNames([
        { name: 'prod', kind: 'service' },
        { name: 'customer-a', kind: 'user' },
      ]),
    ]).toEqual(['customer-a']);
  });
});
