import { describe, expect, test } from 'vitest';

import { parseSlice, serializeSlice } from '@vaubaan/policy-engine';
import type { Slice } from '@vaubaan/shared';

import { ANY_IDENT, identSegment, isSliceIdent } from '../../src/slices.ts';

const sliceWith = (value: string): Slice => ({
  service: 'acme',
  action: 'W',
  path: [{ kind: 'name', value: 'user' }, identSegment(value)],
});

describe('identSegment — what a classifier may write into a slice', () => {
  test.each(['main', 'feature/x', 'owner/repo', 'a.ts', 'v1~2', 'A_b-9', 'a..b/..c'])(
    'an identifier of grammar characters is written as given: %s',
    (value) => {
      expect(isSliceIdent(value)).toBe(true);
      expect(identSegment(value)).toEqual({ kind: 'ident', value });
      const text = serializeSlice(sliceWith(value));
      expect(serializeSlice(parseSlice(text))).toBe(text);
    },
  );

  test.each([
    ['an e-mail address', 'a@b.co'],
    ['a plus tag', 'a+b'],
    ['a colon', 'STRIPE:KEY'],
    ['a space', 'my key'],
    ['a comma, which would read back as a list', 'a,b'],
    ['a closing bracket, which would end the segment', 'a].x[b'],
    ['a glob', 'feature/*'],
    ['a lone star', '*'],
    ['a newline', 'a\nb'],
    ['a non-ASCII letter', 'é'],
    ['an empty value', ''],
  ])('%s is written as "any identifier"', (_label, value) => {
    expect(isSliceIdent(value)).toBe(false);
    expect(identSegment(value)).toBe(ANY_IDENT);
    const slice = sliceWith(value);
    expect(serializeSlice(slice)).toBe('acme.user[*].W');
    expect(serializeSlice(parseSlice('acme.user[*].W'))).toBe('acme.user[*].W');
  });
});
