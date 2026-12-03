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

import type { OAuth2RegisteredClientSpec } from '@vaubaan/plugin-sdk';

import { NOTION_OAUTH } from './identity.ts';

/** The one scope Notion's MCP server offers to any client. */
export const REQUIRED_SCOPES = ['default'] as const;

export const notionCredential: OAuth2RegisteredClientSpec = {
  kind: 'oauth2',
  authorizationUrl: NOTION_OAUTH.authorizationUrl,
  tokenUrl: NOTION_OAUTH.tokenUrl,
  clientRegistration: { registrationUrl: NOTION_OAUTH.registrationUrl },
  scopes: REQUIRED_SCOPES,
  pkce: true,
  // RFC 8707 : the MCP server is the audience of the token (MCP authorization, 2025-06-18).
  resourceIndicator: NOTION_OAUTH.resource,
  clientAuthMethod: 'client_secret_post',
  refreshable: true,
  // RFC 7009 at the token endpoint ; the refresh token revokes the grant.
  revocation: { url: NOTION_OAUTH.revocationUrl, format: 'token-form' },
};
