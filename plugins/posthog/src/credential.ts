/**
 * Credential of the `posthog` service : a personal API key with its cloud
 * region, pasted by hand (`api-key`), the one way of connecting.
 *
 * ADR : one-place-to-authorize-services-token-first (grant wide at the
 *       service, the mission narrows) ; posthog-tools-from-the-rest-api (the
 *       region is chosen with the key, the other one is never tried).
 *
 * Read on 2026-12-01 through Context7 (`/websites/posthog`) and on
 * posthog.com/docs ("Personal API keys", "API scopes", "API overview") : a key
 * (`phx_…`) is made on the Personal API keys page of the account settings,
 * with a label, scopes (`<object>:read` or `:write`, write including read)
 * and an organization or a set of projects ; it is shown once and does not
 * expire. A request lacking a scope is answered 403 naming it ; a bad key 401
 * `invalid_personal_api_key`. `GET /api/users/@me/` (scope `user:read`)
 * names the user.
 */

import {
  CredentialRefusal,
  UpstreamAuthError,
  isRecord,
  type AccountContext,
  type ApiKeyCredentialSpec,
  type CredentialCheck,
  type TokenPermission,
} from '@vaubaan/plugin-sdk';

import { regionOf, request } from './execute.ts';
import { API_KEY_FIELD, REGION_FIELD, TOOL } from './identity.ts';

/** Where a person creates and deletes personal API keys (US Cloud ; the EU page is the same on eu.posthog.com). */
export const POSTHOG_KEYS_PAGE = 'https://us.posthog.com/settings/user-api-keys';

/** The scopes of a key, as PostHog's key form names them, each with the tools it serves. */
export const POSTHOG_KEY_PERMISSIONS: readonly TokenPermission[] = [
  {
    name: 'Dashboard',
    access: 'read-write',
    tools: [TOOL.dashboardsGetAll, TOOL.dashboardGet, TOOL.dashboardCreate],
  },
  {
    name: 'Insight',
    access: 'read-write',
    tools: [TOOL.insightsList, TOOL.insightGet, TOOL.insightQuery, TOOL.insightCreate],
  },
  {
    name: 'Feature flag',
    access: 'read-write',
    tools: [
      TOOL.featureFlagGetAll,
      TOOL.featureFlagGetDefinition,
      TOOL.createFeatureFlag,
      TOOL.updateFeatureFlag,
      TOOL.featureFlagEnable,
      TOOL.featureFlagDisable,
      TOOL.deleteFeatureFlag,
    ],
  },
  { name: 'Experiment', access: 'read', tools: [TOOL.experimentList, TOOL.experimentGet] },
  {
    name: 'Annotation',
    access: 'read-write',
    tools: [TOOL.annotationsList, TOOL.annotationCreate],
  },
  { name: 'Error tracking', access: 'read', tools: [TOOL.errorIssuesList, TOOL.errorIssue] },
  { name: 'Query', access: 'read', tools: [TOOL.executeSql, TOOL.insightQuery] },
];

export const posthogCredential: ApiKeyCredentialSpec = {
  kind: 'api-key',
  label: 'personal API key',
  createUrl: POSTHOG_KEYS_PAGE,
  fields: [
    {
      name: API_KEY_FIELD,
      label: 'Personal API key',
      secret: true,
      placeholder: 'phx_…',
      pattern: '^phx_[A-Za-z0-9_-]+$',
      help: 'A personal API key with the scopes below; never a project token (phc_…).',
    },
    {
      name: REGION_FIELD,
      label: 'Region',
      secret: false,
      placeholder: 'us',
      pattern: '^(us|eu|US|EU)$',
      help: 'us when your PostHog address is us.posthog.com, eu when it is eu.posthog.com.',
    },
  ],
  guide: {
    steps: [
      { do: 'Sign in to PostHog as the user the agents will act as.' },
      {
        do: 'Open your personal API keys and start a new key; on EU Cloud, open the same page on eu.posthog.com.',
        path: ['Settings', 'Personal API keys', 'Create a personal API key'],
        url: POSTHOG_KEYS_PAGE,
      },
      {
        do: 'Name it, choose the organization, and give every scope below the access shown, plus User and Project: Read.',
        path: ['Organization & project access', 'Scopes'],
      },
      { do: 'Create the key, copy it, and paste it here with your region. PostHog shows it once.' },
    ],
    reach: {
      what: 'Scopes',
      grant: 'The organization, with every scope below, plus User and Project: Read',
      why: 'This gateway gives a mission only the projects and permissions it names; User and Project: Read list the projects to choose from.',
    },
    permissions: POSTHOG_KEY_PERMISSIONS,
    expiry: {
      kind: 'none',
      reason:
        'PostHog personal API keys do not expire: delete the key on the Personal API keys page to end this account.',
    },
    docsUrl: 'https://posthog.com/docs/api/personal-api-keys',
  },
  verify: verifyPosthogKey,
};

/**
 * Who the key acts as (`GET /api/users/@me/`), asked in the chosen region
 * only. A key that region refuses, or one without `User: Read`, is refused
 * with the sentence that says what to change.
 */
export async function verifyPosthogKey(ctx: AccountContext): Promise<CredentialCheck> {
  const region = regionOf(ctx);
  let me: Readonly<Record<string, unknown>>;
  try {
    me = await request(ctx, 'GET', '/api/users/@me/', isRecord);
  } catch (error) {
    if (error instanceof UpstreamAuthError && error.upstreamStatus === 401) {
      throw new CredentialRefusal(
        `PostHog refused this key in the ${region.toUpperCase()} region: check the key, or choose the region of your PostHog address (us.posthog.com or eu.posthog.com).`,
        error.upstreamStatus,
      );
    }
    if (error instanceof UpstreamAuthError && error.upstreamStatus === 403) {
      throw new CredentialRefusal(
        'PostHog: this key lacks the User: Read scope. Add it to the key, then paste the key again.',
        error.upstreamStatus,
      );
    }
    throw error;
  }
  return { account: typeof me.email === 'string' ? me.email : null, expiresAt: null };
}
