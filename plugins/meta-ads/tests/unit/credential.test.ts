/** The Meta System User token : its guide, and its check at paste against `mockFetch`. */
import { describe, expect, test } from 'vitest';

import { type AccountContext } from '@vaubaan/plugin-sdk';
import { guideText, mockFetch } from '@vaubaan/plugin-sdk/testing';

import { GRAPH_API_BASE, TOKEN_FIELD } from '../../src/identity.ts';
import { META_SYSTEM_USERS_PAGE, metaAdsCredential, verifyMetaAdsToken } from '../../src/index.ts';

const ctx = (fetch: typeof globalThis.fetch): AccountContext => ({
  credential: { kind: 'api-key', fields: { [TOKEN_FIELD]: 'EAAtest' }, metadata: {} },
  fetch,
});

describe('the Meta token', () => {
  test('the guide links the system users page and names the ceilings and their unit', () => {
    expect(metaAdsCredential.createUrl).toBe(META_SYSTEM_USERS_PAGE);
    expect(guideText(metaAdsCredential.guide)).toMatch(
      /max_daily_budget and max_bid, as \["50"\] for 50 in the account's currency/,
    );
  });

  test('verify names the system user', async () => {
    const fetch = mockFetch([
      { url: `${GRAPH_API_BASE}/me?fields=id,name`, body: { id: '1', name: 'gateway' } },
    ]);
    expect(await verifyMetaAdsToken(ctx(fetch))).toEqual({ account: 'gateway', expiresAt: null });
  });
});
