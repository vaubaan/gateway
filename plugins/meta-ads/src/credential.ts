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
 *
 * Read on 2026-12-18 on developers.facebook.com (Context7 not reachable from
 * that session; check by hand at the next refresh) : the business must own an
 * app (System users overview), the app must be assigned to the system user
 * with "Manage app" (Managed Partner Ads › Assign permissions to system
 * user), and the token dialog starts by choosing that app from a drop-down
 * (… › Generate access token for system user ; Install apps and generate
 * tokens). December 2026, from the operator's screens of the app dashboard :
 * Meta speaks of use cases, no longer of products ; a Business app shows
 * "Create & manage ads with Marketing API", whose customization holds
 * `ads_read` and `ads_management` ; a non-Business app shows "Create & manage
 * app ads with Meta Ads Manager" instead.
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

/** Where a developer of the business creates the app the token is generated for. */
export const META_APPS_PAGE = 'https://developers.facebook.com/apps';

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
        do: 'Open your apps on Meta for Developers and open each app of this business: use the one whose dashboard shows the use case Create & manage ads with Marketing API. Meta makes the token for an app, so the system user needs one.',
        path: ['My Apps', 'Dashboard', 'Use cases'],
        url: META_APPS_PAGE,
      },
      {
        do: 'Create one if no app shows it: Create app, pick the use case Create & manage ads with Marketing API, and connect the app to this business.',
        path: ['Create app', 'Create & manage ads with Marketing API'],
      },
      {
        do: 'Check that this use case has the two permissions below: open Customize and add ads_read and ads_management if they are missing. Nothing to do if they are there.',
        path: ['Use cases', 'Create & manage ads with Marketing API', 'Customize'],
      },
      {
        do: "Check that Require App Secret is off in the app's advanced settings; nothing to do if it is. When it is on, Meta refuses every call of this gateway.",
        path: ['App settings', 'Advanced', 'Require App Secret'],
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
        do: 'Add the app to it too, with the permission to manage the app: the token dialog offers only an app the system user was given.',
        path: ['Assign assets', 'Apps', 'Manage app'],
      },
      {
        do: 'Generate a token: select the app, choose Never for the expiry, and tick the two permissions below.',
        path: ['Generate new token', 'Select app', 'Token expiration', 'Permissions'],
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
      'https://developers.facebook.com/docs/business-management-apis/system-users/install-apps-and-generate-tokens',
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
