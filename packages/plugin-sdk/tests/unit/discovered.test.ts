/** `discoveredList`: a discovery's answers, a plain list, a cut one or one with refused lists, read as one. */
import { describe, expect, it } from 'vitest';

import { UNREAD_REASON_MAX_LENGTH, discoveredList } from '../../src/index.ts';

const space = { service: 'acme', ref: 's1', displayName: 's1', type: 'space' };

describe('discoveredList', () => {
  it('reads a plain list as whole: truncated false, nothing unread', () => {
    expect(discoveredList([space])).toEqual({ resources: [space], truncated: false, unread: [] });
    expect(discoveredList([])).toEqual({ resources: [], truncated: false, unread: [] });
  });

  it('reads { resources, truncated: true } as cut: truncated true, the same resources', () => {
    expect(discoveredList({ resources: [space], truncated: true })).toEqual({
      resources: [space],
      truncated: true,
      unread: [],
    });
  });

  it('reads the types whose list the service refused, each reason on one line', () => {
    expect(
      discoveredList({
        resources: [space],
        unread: [{ type: 'page', reason: '  Meta refused\n the list of Pages. ' }],
      }),
    ).toEqual({
      resources: [space],
      truncated: false,
      unread: [{ type: 'page', reason: 'Meta refused the list of Pages.' }],
    });
  });

  it('drops a malformed unread entry and cuts a long reason', () => {
    const listed = discoveredList({
      resources: [],
      unread: [
        { type: '', reason: 'x' },
        { type: 'page', reason: '   ' },
        null as never,
        { type: 'page', reason: 'y'.repeat(UNREAD_REASON_MAX_LENGTH + 50) },
      ],
    });
    expect(listed.unread).toEqual([{ type: 'page', reason: 'y'.repeat(UNREAD_REASON_MAX_LENGTH) }]);
  });
});
