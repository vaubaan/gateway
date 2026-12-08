import { describe, expect, it } from 'vitest';

import { reachedResources, reachedResourcesByHolding } from './mission-reach.ts';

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
