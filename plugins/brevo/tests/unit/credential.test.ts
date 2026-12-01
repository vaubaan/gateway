/** The Brevo API key : its guide, and its check at paste against `mockFetch`. */
import { describe, expect, test } from 'vitest';

import { UpstreamAuthError, type AccountContext } from '@vaubaan/plugin-sdk';
import { guideText, mockFetch } from '@vaubaan/plugin-sdk/testing';

import { API_KEY_FIELD, BREVO_API_BASE } from '../../src/identity.ts';
import { BREVO_KEYS_PAGE, brevoCredential, verifyBrevoKey } from '../../src/index.ts';

const ctx = (fetch: typeof globalThis.fetch): AccountContext => ({
  credential: { kind: 'api-key', fields: { [API_KEY_FIELD]: 'xkeysib-test' }, metadata: {} },
  fetch,
});

describe('the Brevo key', () => {
  test('the guide links the key page and leaves the MCP option off', () => {
    expect(brevoCredential.createUrl).toBe(BREVO_KEYS_PAGE);
    expect(guideText(brevoCredential.guide)).toMatch(/MCP server option off/);
  });

  test('verify names the company, else the email', async () => {
    const fetch = mockFetch([
      { url: `${BREVO_API_BASE}/account`, body: { companyName: 'Acme', email: 'a@acme.com' } },
    ]);
    expect(await verifyBrevoKey(ctx(fetch))).toEqual({ account: 'Acme', expiresAt: null });
    const noCompany = mockFetch([
      { url: `${BREVO_API_BASE}/account`, body: { email: 'a@acme.com' } },
    ]);
    expect(await verifyBrevoKey(ctx(noCompany))).toEqual({
      account: 'a@acme.com',
      expiresAt: null,
    });
  });

  test('a rejected key is an UpstreamAuthError', async () => {
    const fetch = mockFetch([{ url: `${BREVO_API_BASE}/account`, status: 401, body: {} }]);
    await expect(verifyBrevoKey(ctx(fetch))).rejects.toBeInstanceOf(UpstreamAuthError);
  });
});
