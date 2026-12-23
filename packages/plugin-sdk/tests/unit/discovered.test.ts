/** `discoveredList`: a discovery's two answers, a plain list or a cut one, read as one. */
import { describe, expect, it } from 'vitest';

import { discoveredList } from '../../src/index.ts';

const space = { service: 'acme', ref: 's1', displayName: 's1', type: 'space' };

describe('discoveredList', () => {
  it('reads a plain list as whole: truncated false', () => {
    expect(discoveredList([space])).toEqual({ resources: [space], truncated: false });
    expect(discoveredList([])).toEqual({ resources: [], truncated: false });
  });

  it('reads { resources, truncated: true } as cut: truncated true, the same resources', () => {
    expect(discoveredList({ resources: [space], truncated: true })).toEqual({
      resources: [space],
      truncated: true,
    });
  });
});
