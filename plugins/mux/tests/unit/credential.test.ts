/** The Mux access token : its guide, and its check at paste against `mockFetch`. */
import { describe, expect, test } from 'vitest';

import { UpstreamAuthError, type AccountContext } from '@vaubaan/plugin-sdk';
import { guideText, mockFetch } from '@vaubaan/plugin-sdk/testing';

import { MUX_API_BASE, TOKEN_ID_FIELD, TOKEN_SECRET_FIELD } from '../../src/identity.ts';
import { MUX_TOKENS_PAGE, muxCredential, verifyMuxToken } from '../../src/index.ts';

const ctx = (fetch: typeof globalThis.fetch): AccountContext => ({
  credential: {
    kind: 'api-key',
    fields: { [TOKEN_ID_FIELD]: 'id-1', [TOKEN_SECRET_FIELD]: 'secret-1' },
    metadata: {},
  },
  fetch,
});

const whoami = (permissions: string[]) => ({
  data: {
    permissions,
    organization_name: 'Acme',
    organization_id: 'org1',
    environment_type: 'production',
    environment_name: 'Production',
    environment_id: 'env1',
    access_token_name: 'gateway',
  },
});

describe('the Mux token — the guide', () => {
  test('links the token page and asks for one environment with Mux Video', () => {
    expect(muxCredential.createUrl).toBe(MUX_TOKENS_PAGE);
    expect(guideText(muxCredential.guide)).toMatch(/Mux Video Read and Write/);
  });
});

describe('the Mux token — verify at paste', () => {
  test('names the organization and the environment', async () => {
    const fetch = mockFetch([
      { url: `${MUX_API_BASE}/system/v1/whoami`, body: whoami(['video:read', 'video:write']) },
    ]);
    expect(await verifyMuxToken(ctx(fetch))).toEqual({
      account: 'Acme · Production',
      expiresAt: null,
    });
  });

  test('a token without Mux Video is refused naming the permission', async () => {
    const fetch = mockFetch([
      { url: `${MUX_API_BASE}/system/v1/whoami`, body: whoami(['data:read']) },
    ]);
    await expect(verifyMuxToken(ctx(fetch))).rejects.toThrow(/Mux Video Read and Write/);
  });

  test('a rejected token is an UpstreamAuthError', async () => {
    const fetch = mockFetch([{ url: `${MUX_API_BASE}/system/v1/whoami`, status: 401, body: {} }]);
    await expect(verifyMuxToken(ctx(fetch))).rejects.toBeInstanceOf(UpstreamAuthError);
  });
});
