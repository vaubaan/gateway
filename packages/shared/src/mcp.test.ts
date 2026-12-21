import { describe, expect, test } from 'vitest';

import { splitToolName, toolPrefixFor } from './mcp.ts';
import { FOUR_REFUSALS, REFUSAL_CODES, isFourRefusal, isRefusalCode } from './refusal.ts';

describe('toolPrefixFor / splitToolName', () => {
  test('maps hyphens to underscores and back', () => {
    expect(toolPrefixFor('cloudflare-dns')).toBe('cloudflare_dns__');
    expect(splitToolName('cloudflare_dns__list_records')).toEqual({
      serviceId: 'cloudflare-dns',
      localName: 'list_records',
    });
  });

  test('plain service', () => {
    expect(splitToolName('github__list_branches')).toEqual({
      serviceId: 'github',
      localName: 'list_branches',
    });
  });

  test('splits on the first separator only', () => {
    expect(splitToolName('github__get__thing')).toEqual({
      serviceId: 'github',
      localName: 'get__thing',
    });
  });

  test.each(['list_branches', '__x', 'github__', 'Git__x', '1a__x'])(
    'returns null for %j',
    (name) => {
      expect(splitToolName(name)).toBeNull();
    },
  );
});

describe('refusal codes', () => {
  test('the four refusals first, in the order of their conditions, then the other answers', () => {
    expect([...REFUSAL_CODES]).toEqual([
      'label-not-in-mission',
      'action-not-granted',
      'limit-reached',
      'approval-required',
      'account-ambiguous',
      'rate-limited',
      'creation-outside-mission',
      'account-unavailable',
      'mission-revoked',
      'wrong-credential-kind',
      'tool-unavailable',
      'call-declined',
    ]);
    expect([...FOUR_REFUSALS]).toEqual(REFUSAL_CODES.slice(0, 4));
    expect(isFourRefusal('rate-limited')).toBe(false);
    expect(isFourRefusal('limit-reached')).toBe(true);
    expect(isFourRefusal('resource-unsorted')).toBe(false);
  });
  test('isRefusalCode narrows', () => {
    expect(isRefusalCode('rate-limited')).toBe(true);
    expect(isRefusalCode('forbidden')).toBe(false);
  });
});
