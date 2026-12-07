import { describe, expect, it } from 'vitest';

import { alphabetical } from './alphabetical';

describe('alphabetical', () => {
  it('sorts by name, case and accents aside, numbers by value', () => {
    const names = ['vercel', 'Fly 10', 'Écho', 'GitHub', 'Fly 2', 'asana'];
    expect(alphabetical(names, (n) => n)).toEqual([
      'asana',
      'Écho',
      'Fly 2',
      'Fly 10',
      'GitHub',
      'vercel',
    ]);
  });

  it('leaves the list it was given as it was', () => {
    const names = ['b', 'a'];
    alphabetical(names, (n) => n);
    expect(names).toEqual(['b', 'a']);
  });
});
