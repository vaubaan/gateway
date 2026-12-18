/**
 * What the audit keeps of the authenticated token (spec §0 "Mission token", §8 "the token used
 * and its holder"): its row and its name, never anything the caller declares.
 */
import { describe, expect, test } from 'vitest';

import { tokenAttributionOf, type AuthenticatedToken } from '../../src/types.ts';

const token: AuthenticatedToken = { id: 'tok_2', prefix: 'EfGh5678', name: 'CI runner' };

describe('token attribution', () => {
  test('the audit keeps the token row and its name', () => {
    expect(tokenAttributionOf(token)).toEqual({ token_id: 'tok_2', holder: 'CI runner' });
  });
});
