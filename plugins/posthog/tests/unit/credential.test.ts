/**
 * The PostHog personal API key : its guide, and its check at paste in the
 * chosen region, against `mockFetch`.
 */
import { describe, expect, test } from 'vitest';

import { type AccountContext } from '@vaubaan/plugin-sdk';
import { guideText, mockFetch } from '@vaubaan/plugin-sdk/testing';

import { API_KEY_FIELD, REGION_FIELD, REGION_HOSTS } from '../../src/identity.ts';
import { POSTHOG_KEYS_PAGE, posthogCredential, verifyPosthogKey } from '../../src/index.ts';

const ctx = (fetch: typeof globalThis.fetch, region = 'us'): AccountContext => ({
  credential: {
    kind: 'api-key',
    fields: { [API_KEY_FIELD]: 'phx_test', [REGION_FIELD]: region },
    metadata: {},
  },
  fetch,
});

describe('the PostHog key — the guide', () => {
  test('links the key page and names the scopes to give', () => {
    expect(posthogCredential.createUrl).toBe(POSTHOG_KEYS_PAGE);
    expect(guideText(posthogCredential.guide)).toMatch(/User and Project: Read/);
    expect(posthogCredential.fields.map((f) => f.name)).toEqual([API_KEY_FIELD, REGION_FIELD]);
  });
});

describe('the PostHog key — verify at paste', () => {
  test('names the user the key acts as, in the chosen region', async () => {
    const fetch = mockFetch([
      { url: `${REGION_HOSTS.eu}/api/users/@me/`, body: { email: 'me@acme.com' } },
    ]);
    expect(await verifyPosthogKey(ctx(fetch, 'EU'))).toEqual({
      account: 'me@acme.com',
      expiresAt: null,
    });
    expect(fetch.calls[0]!.headers.authorization).toBe('Bearer phx_test');
  });

  test('a key the region refuses says to check the key or the region, and the other region is never tried', async () => {
    const fetch = mockFetch([{ url: `${REGION_HOSTS.us}/api/users/@me/`, status: 401, body: {} }]);
    const refusal = verifyPosthogKey(ctx(fetch));
    await expect(refusal).rejects.toMatchObject({ name: 'CredentialRefusal' });
    await expect(refusal).rejects.toThrow(/in the US region: check the key, or choose the region/);
    expect(fetch.calls).toHaveLength(1);
  });

  test('a key without User: Read is refused naming the scope', async () => {
    const fetch = mockFetch([{ url: `${REGION_HOSTS.us}/api/users/@me/`, status: 403, body: {} }]);
    const refusal = verifyPosthogKey(ctx(fetch));
    await expect(refusal).rejects.toMatchObject({ name: 'CredentialRefusal' });
    await expect(refusal).rejects.toThrow(/User: Read/);
  });
});
