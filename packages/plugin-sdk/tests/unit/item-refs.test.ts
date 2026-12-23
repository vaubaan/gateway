/** The ref of an item unique only inside its parent, and its topmost ref. */
import { describe, expect, test } from 'vitest';

import { qualifiedRef, topRefOf } from '../../src/item-refs.ts';

describe('qualified refs', () => {
  test('a parent and an identifier joined, and the top ref read back', () => {
    expect(qualifiedRef('acme/web', 'feat/x')).toBe('acme/web:feat/x');
    expect(topRefOf('acme/web:feat/x')).toBe('acme/web');
    expect(topRefOf('prj_x')).toBe('prj_x');
  });
});
