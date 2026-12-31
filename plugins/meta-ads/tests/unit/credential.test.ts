/** The Meta System User token : its guide, and its check at paste against `mockFetch`. */
import { describe, expect, test } from 'vitest';

import { type AccountContext } from '@vaubaan/plugin-sdk';
import { guideText, mockFetch } from '@vaubaan/plugin-sdk/testing';

import { GRAPH_API_BASE, TOKEN_FIELD } from '../../src/identity.ts';
import {
  META_APPS_PAGE,
  META_SYSTEM_USERS_PAGE,
  metaAdsCredential,
  verifyMetaAdsToken,
} from '../../src/index.ts';

const ctx = (fetch: typeof globalThis.fetch): AccountContext => ({
  credential: { kind: 'api-key', fields: { [TOKEN_FIELD]: 'EAAtest' }, metadata: {} },
  fetch,
});

describe('the Meta token', () => {
  test('the guide links the system users page and names the ceilings and their unit', () => {
    expect(metaAdsCredential.createUrl).toBe(META_SYSTEM_USERS_PAGE);
    expect(guideText(metaAdsCredential.guide)).toMatch(
      /with Settings on its line in its label's card: its max daily budget per ad set and its max bid, as 50 for 50 in the account's currency/,
    );
  });

  const steps = metaAdsCredential.guide.steps;
  const tokenStep = steps.findIndex((step) => step.path?.[0] === 'Generate new token');

  test('the guide names the app before the token, by the use case its dashboard shows, and where to create one', () => {
    const appStep = steps.findIndex((step) => step.url === META_APPS_PAGE);
    expect(appStep).toBeGreaterThan(-1);
    expect(appStep).toBeLessThan(tokenStep);
    expect(steps[appStep]?.do).toMatch(
      /^Open your apps.*dashboard shows the use case Create & manage ads with Marketing API/,
    );
    expect(steps[appStep + 1]?.do).toMatch(
      /^Create one if no app shows it.*Create & manage ads with Marketing API.*this business/,
    );
  });

  test('the guide has ads_read and ads_management checked in the Marketing API use case', () => {
    const useCase = steps.find((step) => step.path?.[0] === 'Use cases');
    expect(useCase?.path).toEqual([
      'Use cases',
      'Create & manage ads with Marketing API',
      'Customize',
    ]);
    expect(useCase?.do).toMatch(
      /add ads_read, ads_management, pages_show_list, pages_read_engagement and pages_manage_ads if they are missing/,
    );
    expect(steps.map((step) => step.do).join('\n')).not.toContain('instagram_basic');
  });

  test('the guide checks Require App Secret briefly, after the app is chosen, naming no app', () => {
    const secret = steps.findIndex((step) => step.path?.at(-1) === 'Require App Secret');
    const appStep = steps.findIndex((step) => step.url === META_APPS_PAGE);
    expect(secret).toBeGreaterThan(appStep);
    expect(steps[secret]?.do).toMatch(/^Check that Require App Secret is off/);
  });

  test('the guide has the app assigned to the system user, beside the ad accounts', () => {
    const paths = steps.map((step) => step.path?.join(' › '));
    const accounts = paths.indexOf('Assign assets › Ad accounts › Manage campaigns');
    const app = paths.indexOf('Assign assets › Apps › Manage app');
    expect(accounts).toBeGreaterThan(-1);
    expect(app).toBeGreaterThan(-1);
    expect(app).toBeLessThan(tokenStep);
  });

  test("the token step follows Meta's dialog, keeps Never, and the docs open the system user token page", () => {
    expect(steps[tokenStep]?.path).toEqual([
      'Generate new token',
      'Select app',
      'Token expiration',
      'Permissions',
    ]);
    expect(steps[tokenStep]?.do).toMatch(/select the app, choose Never for the expiry/);
    expect(metaAdsCredential.guide.docsUrl).toBe(
      'https://developers.facebook.com/docs/business-management-apis/system-users/install-apps-and-generate-tokens',
    );
  });

  test('verify names the system user', async () => {
    const fetch = mockFetch([
      { url: `${GRAPH_API_BASE}/me?fields=id,name`, body: { id: '1', name: 'gateway' } },
    ]);
    expect(await verifyMetaAdsToken(ctx(fetch))).toEqual({ account: 'gateway', expiresAt: null });
  });
});
