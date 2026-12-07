/**
 * How a Notion account is made : the person signs in at Notion and allows
 * this gateway (`oauth2`), through the OAuth authorization server of Notion's
 * MCP server. The gateway registers its own client there the first time
 * someone connects (RFC 7591 dynamic client registration) : nothing to
 * create at Notion, nothing to paste, no Workspace Owner step.
 *
 * Handbook : docs/handbook/services/notion.md.
 * ADR      : docs/decisions/one-place-to-authorize-services-token-first.md
 *            (amendment 2026-12-03) ;
 *            docs/decisions/oauth-client-registered-by-the-gateway.md.
 *
 * Facts, from `https://mcp.notion.com/.well-known/oauth-authorization-server`
 * read unauthenticated on 2026-12-03, and a sign-in on the operator's
 * workspace the same day : authorization-code and refresh-token grants, PKCE
 * S256 (mandatory), token endpoint authentication `client_secret_basic`,
 * `client_secret_post`, `none` or `private_key_jwt`, scope `default`,
 * registration endpoint `/register`. Notion asks the person to choose ONE
 * workspace on its consent page : an account is one workspace, and acts as
 * that person. The access token lasts eight hours (`expires_in: 28800`) ;
 * each refresh rotates the refresh token, a retired one sent again revokes
 * the whole grant, and a refresh token lives 180 days at most (Notion's MCP
 * client guide) : the host refreshes one account at a time (amendment
 * 2026-12-03 of the registered-client ADR).
 */

import type { OAuth2RegisteredClientSpec, OAuth2ScopeUse } from '@vaubaan/plugin-sdk';

import { NOTION_OAUTH, TOOL } from './identity.ts';

/** What each scope asked is for: the tools it serves, or the sign-in. */
const SCOPE_USES: readonly OAuth2ScopeUse[] = [
  { name: 'default', access: 'read-write', tools: Object.values(TOOL) },
];

export const notionCredential: OAuth2RegisteredClientSpec = {
  kind: 'oauth2',
  authorizationUrl: NOTION_OAUTH.authorizationUrl,
  tokenUrl: NOTION_OAUTH.tokenUrl,
  clientRegistration: { registrationUrl: NOTION_OAUTH.registrationUrl },
  // Notion offers no other scope: the consent page grants the person's whole workspace access.
  scopes: SCOPE_USES.map((use) => use.name),
  scopeUses: SCOPE_USES,
  pkce: true,
  // RFC 8707 : the MCP server is the audience of the token (MCP authorization, 2025-06-18).
  resourceIndicator: NOTION_OAUTH.resource,
  clientAuthMethod: 'client_secret_post',
  refreshable: true,
  // RFC 7009 at the token endpoint ; the refresh token revokes the grant.
  revocation: { url: NOTION_OAUTH.revocationUrl, format: 'token-form' },
};
