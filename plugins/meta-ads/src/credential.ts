/**
 * Credential of the `meta-ads` service : a System User token of the
 * person's own Business Manager, pasted by hand (`api-key`), the one way of
 * connecting. No app of Vaubaan's, no Meta App Review on our side (owner
 * decision, 2026-12-01).
 *
 * Read on 2026-12-01 through Context7 (Meta Marketing API docs) : a system
 * user is created in Business Settings › Users › System users, assigned ad
 * accounts, and generates a token for an app of the business with the
 * permissions chosen (`ads_read`, `ads_management`) ; managing one's own ad
 * accounts needs no advanced access. `GET /me` names the system user,
 * `/{system-user-id}/assigned_ad_accounts` lists its ad accounts. A token may
 * be made to never expire, or to expire after 60 days.
 */

import {
  isRecord,
  type AccountContext,
  type ApiKeyCredentialSpec,
  type CredentialCheck,
  type TokenPermission,
} from '@vaubaan/plugin-sdk';

import { request } from './execute.ts';
import { TOKEN_FIELD, TOOL } from './identity.ts';

/** Where a Business Manager admin creates system users and their tokens. */
export const META_SYSTEM_USERS_PAGE = 'https://business.facebook.com/settings/system-users';

export const META_ADS_PERMISSIONS: readonly TokenPermission[] = [
  {
    name: 'ads_read',
    access: 'read',
    tools: [
      TOOL.listAdAccounts,
      TOOL.listCampaigns,
      TOOL.getCampaign,
      TOOL.listAdSets,
      TOOL.getAdSet,
      TOOL.listAds,
      TOOL.getAd,
      TOOL.getInsights,
    ],
  },
  {
    name: 'ads_management',
    access: 'read-write',
    tools: [TOOL.pause, TOOL.activate, TOOL.setDailyBudget, TOOL.setBid, TOOL.createCampaign],
  },
];

export const metaAdsCredential: ApiKeyCredentialSpec = {
  kind: 'api-key',
  label: 'System User token',
  createUrl: META_SYSTEM_USERS_PAGE,
  fields: [
    {
      name: TOKEN_FIELD,
      label: 'System User token',
      secret: true,
      placeholder: 'EAA…',
      pattern: '^EAA[A-Za-z0-9]+$',
      help: 'After connecting, set each ad account\'s ceilings on the account page, in major units of its currency: max_daily_budget ["50"] is 50 per day.',
    },
  ],
  guide: {
    steps: [
      {
        do: 'Sign in to Meta Business Settings as an admin of the business that owns the ad accounts.',
      },
      {
        do: 'Open the system users page and add a system user for this gateway.',
        path: ['Business Settings', 'Users', 'System users', 'Add'],
        url: META_SYSTEM_USERS_PAGE,
      },
      {
        do: 'Add the ad accounts the agents will work on to it, with the permission to manage campaigns.',
        path: ['Assign assets', 'Ad accounts', 'Manage campaigns'],
      },
      {
        do: 'Generate a token for an app of your business, tick the two permissions below, and choose Never for the expiry.',
        path: ['Generate new token', 'Permissions', 'Token expiration'],
      },
      {
        do: 'Copy the token and paste it here, then set each ad account\'s ceilings on its page: max_daily_budget and max_bid, as ["50"] for 50 in the account\'s currency.',
      },
    ],
    reach: {
      what: 'Ad accounts',
      grant: 'The ad accounts the agents work on, with ads_read and ads_management',
      why: 'This gateway gives a mission only the ad accounts and permissions it names, and refuses any budget or bid above the ceiling the owner sets on each ad account, in major units of its currency.',
    },
    permissions: META_ADS_PERMISSIONS,
    expiry: {
      kind: 'none',
      reason:
        'A system user token set to never expire lasts until it is revoked: remove the system user or its token in Business Settings to end this account.',
    },
    docsUrl:
      'https://developers.facebook.com/documentation/ads-commerce/marketing-api/get-started/authorization',
  },
  verify: verifyMetaAdsToken,
};

/** The system user the token acts as (`GET /me`). */
export async function verifyMetaAdsToken(ctx: AccountContext): Promise<CredentialCheck> {
  const me = await request(ctx, 'GET', '/me?fields=id,name', isRecord);
  return {
    account: typeof me.name === 'string' && me.name !== '' ? me.name : null,
    expiresAt: null,
  };
}
