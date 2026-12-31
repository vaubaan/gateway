/**
 * Customer-list custom audiences of the `meta-ads` service: create one on an ad account, add its
 * members as SHA-256 hashes (Meta Ads 3.1.0; spec meta-ads §5, §7; intent "Build a customer-list
 * audience from hashed emails").
 *
 *   create   meta-ads.account[<a>].audience.W              meta-ads.create-audience
 *   add      meta-ads.account[<a>].audience[<id>].members.W  meta-ads.add-audience-members
 *
 * Meta's documentation, read 2026-12-31:
 * - https://developers.facebook.com/docs/marketing-api/audiences/guides/custom-audiences
 *   (create with subtype CUSTOM and customer_file_source; up to 10,000 users per request; an
 *   email trimmed and lowercased, then SHA256 as lowercase hex; terms refused as code 200,
 *   subcode 1870090)
 * - https://developers.facebook.com/docs/marketing-api/reference/custom-audience/users/
 *   (the answer's num_received, num_invalid_entries, invalid_entry_samples; changes take up to
 *   24 hours; subcode 1713230 for a flagged audience)
 * - https://developers.facebook.com/docs/marketing-api/audiences/reference/custom-audience-terms-of-service
 *   (where the terms are accepted)
 * Meta's own pages send hashed emails with `EMAIL` in some examples and `EMAIL_SHA256` in
 * others: this plugin sends `EMAIL_SHA256`, per Meta docs, not verified live.
 *
 * No hash is ever written into a refusal or an error this plugin raises: a wrong member is named
 * by its position, and a Meta error is cleared of anything shaped like a hash before it is thrown
 * (`withoutHashes`), since the host records upstream errors.
 */
import { UpstreamAuthError, UpstreamHttpError, isList, isRecord } from '@vaubaan/plugin-sdk';
import type { Resource } from '@vaubaan/plugin-sdk';

import { idOf, name, ident, oneOf, refuse, slice, textOf } from './call-args.ts';
import type { MetaAdsCall } from './call.ts';
import { TOOL } from './identity.ts';

/** The most members Meta takes in one request. */
export const MEMBERS_PER_CALL = 10_000;

/** The schema the hashes are sent under (per Meta docs, not verified live). */
export const MEMBER_SCHEMA = 'EMAIL_SHA256';

/** A member hash: the SHA-256 of a trimmed, lowercased email, 64 lowercase hex digits. */
const MEMBER_HASH = /^[0-9a-f]{64}$/;
/** The same, with uppercase digits: refused with a hint, never lowercased here. */
const UPPER_HASH = /^[0-9a-fA-F]{64}$/;
/** Anything shaped like a hash, in a text this plugin did not write. */
const ANY_HASH = /[0-9a-fA-F]{64}/g;

export const FILE_SOURCES = [
  'USER_PROVIDED_ONLY',
  'PARTNER_PROVIDED_ONLY',
  'BOTH_USER_AND_PARTNER_PROVIDED',
] as const;

/** How the agent prepares a member, said in the tool and in a refusal. */
export const NORMALIZE =
  'Normalize each email first: trim leading and trailing white space and lowercase every character, then hash it with SHA-256 and write the digest as 64 lowercase hexadecimal characters. Never send an email itself.';

/** Meta's own worked example, for the tool's description only (never in a refusal). */
export const NORMALIZE_EXAMPLE =
  "Meta's example: mary@example.com gives f1904cf1a9d73a55fa5de0ac823c4403ded71afd4c3248d00bdcd0866552bb79.";

/** What follows a successful add, so the agent does not read an empty audience as a failure. */
export const MEMBERS_DELAY_NOTE =
  'Meta may take up to 24 hours to apply the members to the audience: its size can read empty or unchanged until then.';

type AudienceDraft = Omit<MetaAdsCall, 'owned' | 'identities'> &
  Partial<Pick<MetaAdsCall, 'owned' | 'identities'>>;

/** Whether the tool is one of this module's. */
export function isAudienceTool(tool: string): boolean {
  return tool === TOOL.createCustomAudience || tool === TOOL.addAudienceMembers;
}

/** The call of a create or an add, on the mission ad account `resource`. */
export function readAudienceTool(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resource: Resource,
): AudienceDraft {
  const a = resource.ref;
  if (tool === TOOL.createCustomAudience) {
    const audienceName = textOf(args, 'name', 200, true) as string;
    const description = textOf(args, 'description', 500);
    const source = oneOf(args, 'customer_file_source', FILE_SOURCES);
    return {
      account: a,
      slices: [slice('W', a, [name('audience')])],
      request: {
        method: 'POST',
        path: `/act_${a}/customaudiences`,
        form: {
          name: audienceName,
          subtype: 'CUSTOM',
          customer_file_source: source,
          ...(description !== undefined ? { description } : {}),
        },
      },
    };
  }
  const audience = idOf(args, 'audience_id');
  const hashes = membersOf(args.hashes);
  return {
    account: a,
    slices: [slice('W', a, [name('audience'), ident(audience), name('members')])],
    owned: [audience],
    request: {
      method: 'POST',
      path: `/${audience}/users`,
      form: { payload: JSON.stringify({ schema: MEMBER_SCHEMA, data: hashes }) },
    },
  };
}

/** 1 to `MEMBERS_PER_CALL` member hashes; a wrong one is named by position, never shown. */
function membersOf(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MEMBERS_PER_CALL) {
    refuse(`hashes: expected a list of 1 to ${MEMBERS_PER_CALL} member hashes. ${NORMALIZE}`);
  }
  value.forEach((hash, i) => {
    if (typeof hash === 'string' && MEMBER_HASH.test(hash)) return;
    if (typeof hash === 'string' && UPPER_HASH.test(hash)) {
      refuse(
        `hashes[${i}]: a member hash is written in lowercase hexadecimal; lowercase every hash and send the call again. Nothing was sent.`,
      );
    }
    refuse(
      `hashes[${i}]: not a member hash (64 lowercase hexadecimal characters); nothing was sent. ${NORMALIZE}`,
    );
  });
  return value as string[];
}

/** What the agent reads after a create or an add. */
export function audienceAnswer(tool: string, answer: unknown): unknown {
  if (!isRecord(answer)) return answer;
  if (tool === TOOL.createCustomAudience) {
    return {
      audience_id: answer.id,
      note: 'The audience is empty: add its members with add_audience_members.',
    };
  }
  return {
    audience_id: answer.audience_id,
    num_received: answer.num_received,
    num_invalid_entries: answer.num_invalid_entries,
    // Meta's own truncated samples, handed to the agent; never logged by the plugin.
    ...(isList(answer.invalid_entry_samples) || isRecord(answer.invalid_entry_samples)
      ? { invalid_entry_samples: answer.invalid_entry_samples }
      : {}),
    note: MEMBERS_DELAY_NOTE,
  };
}

/** Meta's subcode of a Custom Audience refused for terms not accepted. */
const TERMS_NOT_ACCEPTED = /"error_subcode"\s*:\s*1870090\b/;
/** Meta's subcode of an audience whose members cannot be edited (flagged). */
const UPLOAD_BLOCKED = /"error_subcode"\s*:\s*1713230\b/;
/** A refusal that names the schema. */
const SCHEMA_REFUSED = /schema/i;

/** Where the owner accepts the Custom Audience terms for ad account `account`. */
export function termsUrlOf(account: string): string {
  return `https://business.facebook.com/ads/manage/customaudiences/tos/?act=${account}`;
}

/**
 * A Meta error of a create or an add, cleared of hashes, with what the agent relays when Meta's
 * documentation names the case (per Meta docs, not verified live). Other errors pass, cleared.
 */
export function audienceError(tool: string, account: string, error: unknown): unknown {
  if (!(error instanceof UpstreamHttpError) || error instanceof UpstreamAuthError) return error;
  const message = withoutHashes(error.message);
  let hint: string | null = null;
  if (TERMS_NOT_ACCEPTED.test(message)) {
    hint = `Meta refuses a customer-list audience until the Custom Audience terms are accepted for this ad account (per Meta docs, not verified live): the owner accepts them at ${termsUrlOf(account)}, then the same call can be sent again. Nothing was created or added.`;
  } else if (UPLOAD_BLOCKED.test(message)) {
    hint =
      'Meta has flagged this audience and blocks any change to its members until the owner resolves it in Ads Manager (per Meta docs, not verified live). Nothing was added.';
  } else if (tool === TOOL.addAudienceMembers && SCHEMA_REFUSED.test(message)) {
    hint = `Meta refused the schema the members were sent under: this plugin sends "${MEMBER_SCHEMA}" (per Meta docs, not verified live). Tell the owner this exact refusal, so the plugin's maintainers switch the schema. Nothing was added.`;
  }
  return new UpstreamHttpError(hint === null ? message : `${message} — ${hint}`, error.status);
}

/** A text with anything shaped like a hash replaced, so no member reaches a record. */
export function withoutHashes(text: string): string {
  return text.replace(ANY_HASH, '[hash]');
}
