/**
 * How an Outlook account is made: the person signs in at Microsoft through
 * the OAuth broker this instance is enrolled with (`oauth2`, client source
 * `broker`; ADR outlook-through-the-oauth-broker-microsoft-provider).
 * Microsoft offers no app password for Exchange Online since basic
 * authentication was disabled, and no dynamic client registration; the
 * broker owns one Entra app registration with one redirect URI.
 *
 * Handbook : docs/handbook/services/outlook.md.
 *
 * The host runs the flow and refreshes through the broker; this plugin
 * receives an access token and never sees the refresh token or the broker key.
 */

import type { OAuth2BrokeredSpec, OAuth2ScopeUse } from '@vaubaan/plugin-sdk';

import { BROKER_PROVIDER, SCOPES, TOOL } from './identity.ts';

/** The Graph permissions `missingScopes` compares; the OpenID scopes are not compared. */
export const REQUIRED_PERMISSIONS = [
  SCOPES.userRead,
  SCOPES.mailReadWrite,
  SCOPES.mailSend,
  SCOPES.calendarsReadWrite,
] as const;
export type RequiredPermission = (typeof REQUIRED_PERMISSIONS)[number];

/** What each scope asked is for: the tools it serves, or the sign-in. */
const SCOPE_USES: readonly OAuth2ScopeUse[] = [
  { name: SCOPES.openid, signIn: 'Microsoft answers an ID token, which names the account.' },
  { name: SCOPES.email, signIn: 'The ID token names the account by its e-mail address.' },
  {
    name: SCOPES.profile,
    signIn: 'The ID token carries the sign-in name, which names an account without an address.',
  },
  { name: SCOPES.offlineAccess, signIn: 'Microsoft answers a refresh token only for it.' },
  // GET /me names the mailbox at discovery; describe_zones answers its address.
  { name: SCOPES.userRead, access: 'read', tools: [TOOL.describeZones] },
  {
    name: SCOPES.mailReadWrite,
    access: 'read-write',
    tools: [
      TOOL.listFolders,
      TOOL.searchMessages,
      TOOL.getMessage,
      TOOL.listAttachments,
      TOOL.getAttachment,
      TOOL.listDrafts,
      TOOL.createDraft,
      TOOL.createReplyDraft,
      TOOL.sendDraft,
      TOOL.moveMessage,
      TOOL.updateMessage,
      TOOL.createFolder,
    ],
  },
  { name: SCOPES.mailSend, access: 'read-write', tools: [TOOL.sendMessage, TOOL.sendDraft] },
  {
    name: SCOPES.calendarsReadWrite,
    access: 'read-write',
    tools: [
      TOOL.listCalendars,
      TOOL.listEvents,
      TOOL.searchEvents,
      TOOL.getEvent,
      TOOL.suggestTime,
      TOOL.createEvent,
      TOOL.updateEvent,
      TOOL.deleteEvent,
      TOOL.respondToEvent,
    ],
  },
];

export const outlookCredential: OAuth2BrokeredSpec = {
  kind: 'oauth2',
  broker: { provider: BROKER_PROVIDER },
  scopes: SCOPE_USES.map((use) => use.name),
  scopeUses: SCOPE_USES,
};

/** What a person reads for each permission, in Microsoft's consent words. */
const PERMISSION_LABEL: Readonly<Record<RequiredPermission, string>> = {
  [SCOPES.userRead]: 'sign you in and read your profile',
  [SCOPES.mailReadWrite]: 'read and write your mail',
  [SCOPES.mailSend]: 'send mail as you',
  [SCOPES.calendarsReadWrite]: 'have full access to your calendars',
};

const GRAPH_RESOURCE_PREFIX = 'https://graph.microsoft.com/';

/** A granted scope as compared: lower-cased, without Graph's resource prefix. */
function normalised(scope: string): string {
  const lower = scope.toLowerCase();
  return lower.startsWith(GRAPH_RESOURCE_PREFIX)
    ? lower.slice(GRAPH_RESOURCE_PREFIX.length)
    : lower;
}

/**
 * The Graph permissions Microsoft did not grant. Compared case-insensitively,
 * the `https://graph.microsoft.com/` prefix Microsoft may write tolerated. An
 * empty `granted` is "not reported" (the broker passes on what the token
 * endpoint answered), never "nothing granted": nothing is then missing.
 */
export function missingScopes(granted: readonly string[]): readonly RequiredPermission[] {
  if (granted.length === 0) return [];
  const has = new Set(granted.map(normalised));
  return REQUIRED_PERMISSIONS.filter((p) => !has.has(p.toLowerCase()));
}

/** What a person reads when Microsoft granted fewer permissions than asked (a `CredentialRefusal`). */
export function scopesNotGrantedMessage(missing: readonly RequiredPermission[]): string {
  const what = missing.map((p) => PERMISSION_LABEL[p]).join(', ');
  return `Microsoft did not grant every access asked for (missing: ${what}). Reconnect the account and accept every permission; an administrator of the organisation may have to consent first.`;
}
