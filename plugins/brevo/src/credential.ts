/**
 * Credential of the `brevo` service : an API key, pasted by hand
 * (`api-key`), the one way of connecting.
 *
 * ADR : one-place-to-authorize-services-token-first (grant wide at the
 *       service, the mission narrows).
 *
 * Read on 2026-12-01 through Context7 (`/websites/developers_brevo`) and
 * Brevo's OpenAPI : a key (`xkeysib-…`) is made on SMTP & API › API Keys,
 * shown once, sent in the `api-key` header ; an SMTP key or an MCP server key
 * is not an API key. `GET /account` names the account. Keys do not expire.
 * Brevo may restrict a key to authorised IP addresses : the instance's
 * outbound address must then be authorised (handbook).
 */

import {
  isRecord,
  type AccountContext,
  type ApiKeyCredentialSpec,
  type CredentialCheck,
} from '@vaubaan/plugin-sdk';

import { request } from './execute.ts';
import { API_KEY_FIELD } from './identity.ts';

/** Where a person creates and deletes API keys. */
export const BREVO_KEYS_PAGE = 'https://app.brevo.com/settings/keys/api';

export const brevoCredential: ApiKeyCredentialSpec = {
  kind: 'api-key',
  label: 'API key',
  createUrl: BREVO_KEYS_PAGE,
  fields: [
    {
      name: API_KEY_FIELD,
      label: 'API key',
      secret: true,
      placeholder: 'xkeysib-…',
      pattern: '^xkeysib-[A-Za-z0-9-]+$',
      help: 'A v3 API key; not an SMTP key, not an MCP server key. After connecting, sort the recipients into labels by rules on the address or its domain, on the account page.',
    },
  ],
  guide: {
    steps: [
      { do: 'Sign in to Brevo as a user of the account that owns the sending domains.' },
      {
        do: 'Open the API keys page and start a new key, leaving the MCP server option off.',
        path: ['SMTP & API', 'API Keys', 'Generate a new API key'],
        url: BREVO_KEYS_PAGE,
      },
      { do: 'Name the key, generate it, copy it, and paste it here. Brevo shows it once.' },
    ],
    reach: {
      what: 'Account',
      grant: 'A v3 API key of the account',
      why: 'A Brevo API key reaches the whole account; this gateway holds each send by who it goes to, and each campaign behind its own permission.',
    },
    permissions: [],
    noPermissionChoice: 'A Brevo API key has no permission to choose: it opens the whole account.',
    expiry: {
      kind: 'none',
      reason:
        'Brevo API keys do not expire: delete the key on the API Keys page to end this account.',
    },
    docsUrl: 'https://developers.brevo.com/docs/getting-started',
  },
  verify: verifyBrevoKey,
};

/** The account the key reaches (`GET /account`), named by its company or email. */
export async function verifyBrevoKey(ctx: AccountContext): Promise<CredentialCheck> {
  const account = await request(ctx, 'GET', '/account', isRecord);
  const named =
    typeof account.companyName === 'string' && account.companyName !== ''
      ? account.companyName
      : typeof account.email === 'string'
        ? account.email
        : null;
  return { account: named, expiresAt: null };
}
