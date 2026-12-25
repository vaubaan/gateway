/**
 * The domain a creative's link may name (`call-args.ts` isDomain): read label by label, so a
 * long hostile value costs linear time.
 */
import { describe, expect, test } from 'vitest';

import { isDomain } from '../../src/call-args.ts';

describe('isDomain', () => {
  test.each(['example.com', 'shop.example.co', 'a-b.example.io', 'x1.y2.example.org'])(
    'takes %s',
    (value) => expect(isDomain(value)).toBe(true),
  );

  test.each([
    '',
    'example',
    '-a.example.com',
    'a-.example.com',
    'a..example.com',
    'example.c',
    'example.c0m',
    'https://example.com',
    'example.com/path',
    'Example.com',
    `${'a'.repeat(64)}.com`,
    `${'a.'.repeat(130)}com`,
  ])('refuses %j', (value) => expect(isDomain(value)).toBe(false));

  test('answers at once on a long value of hyphens', () => {
    const started = performance.now();
    expect(isDomain(`${'a-'.repeat(5000)}.com`)).toBe(false);
    expect(performance.now() - started).toBeLessThan(50);
  });
});
