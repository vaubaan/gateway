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
 *
 * Read on 2026-12-25 on developers.facebook.com (no Context7 in this session;
 * check by hand at the next refresh) : `GET /act_<id>/promote_pages` needs
 * `pages_show_list` and `pages_manage_ads` (Ad Account › Promote Pages); a
 * Page is assigned to a system user with tasks such as ADVERTISE (System
 * Users › Install apps and generate tokens, `access_tokens` scope
 * `ads_management,pages_read_engagement,pages_show_list`).
 *
 * Read on 2026-12-26 on developers.facebook.com (no Context7 in this session) : error 1885183 is
 * "Ads creative post was created by an app that is in development mode. It must be in public to
 * create this ad." (Marketing API error reference); "App administrators can use the app mode toggle
 * in the App Dashboard toolbar" (App Modes). What the dashboard asks before Live (a privacy policy
 * address) is not verified in Meta's docs.
 *
 * Read on 2026-12-26 on developers.facebook.com (no Context7 in this session) : the use case
 * "Create & manage ads with Marketing API" offers no `instagram_basic` (operator's screen of
 * Customize). The Instagram ads guides read the id a creative names on the ad account's
 * `act_<id>/instagram_accounts` edge (Set Up Instagram Accounts On Business Manager, step 5 Get
 * Associated Accounts: STANDARD access, or the business owns the app; no permission named), and an
 * Instagram account reaches an ad account in Business Settings: select it, Add Assets, the ad
 * accounts (step 4 Assign Ad Accounts). `instagram_basic` is what the Instagram Platform's IG User
 * node asks for (reference IG User), the node behind a Page's `instagram_business_account`, which
 * discovery therefore no longer reads.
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
      TOOL.listCustomAudiences,
      TOOL.listPixels,
      TOOL.getVideo,
      TOOL.listInstagramAccounts,
    ],
  },
  {
    name: 'ads_management',
    access: 'read-write',
    tools: [
      TOOL.pause,
      TOOL.activate,
      TOOL.setDailyBudget,
      TOOL.setBid,
      TOOL.createCampaign,
      TOOL.createCustomAudience,
      TOOL.addAudienceMembers,
      TOOL.createAdSet,
      TOOL.uploadImage,
      TOOL.uploadVideo,
      TOOL.createAdCreative,
      TOOL.createAd,
      TOOL.launchCampaign,
    ],
  },
  { name: 'pages_show_list', access: 'read', tools: [TOOL.listPages] },
  { name: 'pages_read_engagement', access: 'read', tools: [TOOL.listPages] },
  { name: 'pages_manage_ads', access: 'read-write', tools: [TOOL.createAdCreative] },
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
      help: "After connecting, set each ad account's ceilings on the account page, with Settings on its line in its label's card, in major units of its currency: a max daily budget of 50 is 50 per day.",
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
        do: 'Check that this use case has the five permissions below: open Customize and add ads_read, ads_management, pages_show_list, pages_read_engagement and pages_manage_ads if they are missing. Nothing to do if they are there.',
        path: ['Use cases', 'Create & manage ads with Marketing API', 'Customize'],
      },
      {
        do: "Check that Require App Secret is off in the app's advanced settings; nothing to do if it is. When it is on, Meta refuses every call of this gateway.",
        path: ['App settings', 'Advanced', 'Require App Secret'],
      },
      {
        do: 'Switch the app to Live with the app mode toggle of its dashboard: while it is in Development, Meta refuses every creative (error 1885183), even a paused one. Meta first asks for what its dashboard names, such as a privacy policy address.',
        path: ['App Dashboard', 'App mode', 'Live'],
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
        do: 'Add the Facebook Pages your ads will show under, with the task Advertise. Skip this when the agents only read and steer existing ads.',
        path: ['Assign assets', 'Pages', 'Advertise'],
      },
      {
        do: 'Add each Instagram account your ads will show as to the ad accounts that advertise as it: in Business Settings, select the Instagram account, choose Add assets, then the ad accounts. The gateway lists the Instagram accounts of its ad accounts. Skip this when the ads show on Facebook only.',
        path: ['Business Settings', 'Accounts', 'Instagram accounts', 'Add assets', 'Ad accounts'],
      },
      {
        do: 'Add the app to it too, with the permission to manage the app: the token dialog offers only an app the system user was given.',
        path: ['Assign assets', 'Apps', 'Manage app'],
      },
      {
        do: 'Generate a token: select the app, choose Never for the expiry, and tick the five permissions below. A token made before for this gateway lacks the Page permissions: generate a new one to list your Pages.',
        path: ['Generate new token', 'Select app', 'Token expiration', 'Permissions'],
      },
      {
        do: "Copy the token and paste it here, then set each ad account's ceilings on the account page, with Settings on its line in its label's card: its max daily budget per ad set and its max bid, as 50 for 50 in the account's currency.",
      },
    ],
    reach: {
      what: 'Ad accounts and Pages',
      grant:
        'The ad accounts the agents work on and the Pages their ads show under, with the five permissions below',
      why: 'This gateway gives a mission only the ad accounts, Pages and Instagram accounts and the permissions it names, creates everything paused, and refuses any budget or bid above the ceiling the owner sets on each ad account, in major units of its currency.',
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
