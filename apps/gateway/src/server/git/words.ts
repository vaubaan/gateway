/**
 * What git prints when the gateway says no (spec §4.1 ter; ADR
 * gateway-as-git-remote D7). Two shapes per refusal:
 *
 *   - one line, for `ng <ref> <line>` (git shows `! [remote rejected] <ref>
 *     (<line>)`) and for an `ERR` pkt-line (`fatal: remote error: <line>`);
 *   - the refusal's `hint`, on `remote:` lines (side-band progress of a push,
 *     the body of a refused advertisement): what to do, with the URL to hand
 *     to a human.
 *
 * The words are the interface's (style guide): permissions are named by
 * their id, limits by their numbers, URLs given whole.
 */
import type { Refusal } from '@vaubaan/gateway-core';

/** Prefix of every line the gateway adds to git's output. */
export const GIT_MESSAGE_PREFIX = 'Vaubaan: ';

/** The request's URL after a dash, when the refusal raised one. */
const urlOf = (url: string | null | undefined): string => (url ? ` — ${url}` : '');

/**
 * The one-line reason of a refusal. Keyed by code, so a new code fails to compile. `reached`:
 * the word of the type of the resource the call names that the mission does not reach (a
 * `branch`), when the resource stage refused it; otherwise the repository itself.
 */
const LINE_OF: {
  readonly [C in Refusal['code']]: (r: Extract<Refusal, { code: C }>, reached?: string) => string;
} = {
  'label-not-in-mission': (r, reached) =>
    `this mission does not reach a ${reached ?? 'repository'} this call names${urlOf(r.request_url)}`,
  'action-not-granted': (r) =>
    `${r.missing_risks.length === 1 ? 'permission' : 'permissions'} ${r.missing_risks.join(', ')} ${r.missing_risks.length === 1 ? 'is' : 'are'} not in this mission's label${urlOf(r.request_url)}`,
  'limit-reached': (r) => `limit of ${r.risk_id} reached — ${r.request_url}`,
  'approval-required': (r) => `approval required — ${r.request_url}`,
  'account-ambiguous': () => 'the repository is held by several accounts of this mission',
  'rate-limited': (r) =>
    `the plugin's ceiling for ${r.risk_id} is reached; retry in ${r.retry_after_seconds} s`,
  'creation-outside-mission': (r) =>
    `${r.created.type_word} ${r.created.name} would land ${r.label === null ? 'in Unsorted' : `in the label ${r.label}`}, outside this mission`,
  'account-unavailable': (r) =>
    r.status === 'without-user'
      ? `the account ${r.account.name} has no user left; an administrator gives it one`
      : `the account ${r.account.name} is ${r.status}; ask ${r.users.join(' or ')} to reconnect it`,
  'mission-revoked': () => 'the mission was revoked',
  'wrong-credential-kind': (r) =>
    `this is not a mission key; the ${r.door} door expects a ${r.expected}`,
  'tool-unavailable': (r) => `the account ${r.account.name} cannot run ${r.tool}: ${r.reason}`,
  'call-declined': (r) => `the plugin declined ${r.tool}: ${r.reason}`,
};

export function refusalLine(refusal: Refusal, reached?: string): string {
  // nosemgrep: unsafe-dynamic-method -- refusal.code is the closed RefusalCode union and LINE_OF is total over it
  const line = (LINE_OF[refusal.code] as (r: Refusal, reached?: string) => string)(
    refusal,
    reached,
  );
  return oneLine(line);
}

/** The refusal's hint, as lines git shows under `remote:`. */
export function refusalText(refusal: Refusal): string {
  return prefixed(refusal.hint);
}

/** `text` on lines of its own, each prefixed, ending with a newline. */
export function prefixed(text: string): string {
  return (
    text
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .map((line) => `${GIT_MESSAGE_PREFIX}${line}`)
      .join('\n') + '\n'
  );
}

/** No control character, no newline: what a pkt-line reason may carry. */
export function oneLine(text: string): string {
  return text.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim();
}

/** The text blocks of a tool result (`McpToolResult.content`), joined. */
export function resultText(result: unknown): string {
  if (typeof result !== 'object' || result === null) return '';
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part: unknown) =>
      typeof part === 'object' && part !== null && (part as { type?: unknown }).type === 'text'
        ? String((part as { text?: unknown }).text ?? '')
        : '',
    )
    .join('');
}
