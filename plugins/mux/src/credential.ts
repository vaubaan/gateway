/**
 * Credential of the `mux` service : an access token (id and secret), pasted
 * by hand (`api-key`), the one way of connecting.
 *
 * ADR : one-place-to-authorize-services-token-first (grant wide at the
 *       service, the mission narrows).
 *
 * Read on 2026-12-01 through Context7 (`/websites/mux`) and mux.com/docs
 * ("Make API requests", "Get whoami") : a token is made on the Access Tokens
 * page of the dashboard by an admin, for **one environment**, with Mux Video
 * Read / Write, Mux Data Read / Write and System permissions ; its secret is
 * shown once and permissions cannot be added later. HTTP Basic auth, the id
 * as user name. `GET /system/v1/whoami` answers every token, whatever its
 * permissions, with its organization, environment and permissions
 * (`video:read`, `video:write`, `data:read`…). Tokens do not expire.
 */

import {
  CredentialRefusal,
  type AccountContext,
  type ApiKeyCredentialSpec,
  type CredentialCheck,
  type TokenPermission,
} from '@vaubaan/plugin-sdk';

import { whoami } from './execute.ts';
import { TOKEN_ID_FIELD, TOKEN_SECRET_FIELD, TOOL } from './identity.ts';

/** Where an admin creates and revokes access tokens. */
export const MUX_TOKENS_PAGE = 'https://dashboard.mux.com/settings/access-tokens';

/** The permissions of a token, as the token form names them, each with the tools it serves. */
export const MUX_TOKEN_PERMISSIONS: readonly TokenPermission[] = [
  {
    name: 'Mux Video',
    access: 'read-write',
    tools: [
      TOOL.listAssets,
      TOOL.getAsset,
      TOOL.createAsset,
      TOOL.updateAsset,
      TOOL.deleteAsset,
      TOOL.createPlaybackId,
      TOOL.deletePlaybackId,
      TOOL.createDirectUpload,
      TOOL.getDirectUpload,
      TOOL.listLiveStreams,
      TOOL.getLiveStream,
      TOOL.createLiveStream,
      TOOL.enableLiveStream,
      TOOL.disableLiveStream,
      TOOL.resetStreamKey,
      TOOL.deleteLiveStream,
    ],
  },
  { name: 'Mux Data', access: 'read', tools: [TOOL.getMetric] },
];

export const muxCredential: ApiKeyCredentialSpec = {
  kind: 'api-key',
  label: 'access token',
  createUrl: MUX_TOKENS_PAGE,
  fields: [
    {
      name: TOKEN_ID_FIELD,
      label: 'Access Token ID',
      secret: false,
      placeholder: '44c819de-4add-4c9f-…',
      pattern: '^[A-Za-z0-9-]{8,64}$',
      help: 'The id Mux shows beside the token.',
    },
    {
      name: TOKEN_SECRET_FIELD,
      label: 'Secret Key',
      secret: true,
      placeholder: 'Secret key',
      pattern: '^[A-Za-z0-9+/=_-]{16,}$',
      help: 'Shown once, when the token is created.',
    },
  ],
  guide: {
    steps: [
      { do: 'Sign in to the Mux dashboard as an admin of the organization.' },
      {
        do: 'Open the access tokens page and start a new token.',
        path: ['Settings', 'Access Tokens', 'Generate new token'],
        url: MUX_TOKENS_PAGE,
      },
      {
        do: 'Choose the environment the agents will work in, and tick the permissions below.',
        path: ['Environment', 'Permissions'],
      },
      {
        do: 'Generate the token, copy its ID and Secret Key, and paste both here. Mux shows the secret once.',
      },
    ],
    reach: {
      what: 'Environment and permissions',
      grant: 'One environment, with Mux Video Read and Write and Mux Data Read',
      why: 'A token works in one environment: connect one account per environment. This gateway gives a mission only the permissions it names.',
    },
    permissions: MUX_TOKEN_PERMISSIONS,
    expiry: {
      kind: 'none',
      reason:
        'Mux access tokens do not expire: revoke the token on the Access Tokens page to end this account.',
    },
    docsUrl: 'https://www.mux.com/docs/core/make-api-requests',
  },
  verify: verifyMuxToken,
};

/**
 * Who the token is (`GET /system/v1/whoami`) : its organization and
 * environment name the account. A token without Mux Video is refused, with
 * the permission to tick.
 */
export async function verifyMuxToken(ctx: AccountContext): Promise<CredentialCheck> {
  const me = await whoami(ctx);
  if (!me.permissions.some((p) => p.startsWith('video:'))) {
    throw new CredentialRefusal(
      'Mux: this token has no Mux Video permission. Generate a token with Mux Video Read and Write, then paste it again.',
    );
  }
  const account = [me.organizationName, me.environmentName].filter((s) => s !== '').join(' · ');
  return { account: account === '' ? null : account, expiresAt: null };
}
