/**
 * Structured refusals and JSON-RPC error builders.
 *
 * Spec: docs/spec/vaubaan-gateway.md §4.1 (structured refusals, each with an
 * agent-readable `hint`), §6 (separation of the three credentials), §10
 * ("structured refusals: every code, every field, the `hint`").
 *
 * A refusal is data, not an exception: the pipeline returns it, the door
 * serializes it. Every refusal carries its `code`, the fields the spec lists
 * for that code, and a `hint` telling the agent what to do, in particular to
 * hand a request URL to a human and never to work around it.
 *
 * JSON-RPC mapping (unchanged since v4): a refusal is a `-32603` error whose
 * `data` is the refusal object. Standard codes for reference:
 *   -32700 Parse error, -32600 Invalid Request, -32601 Method not found,
 *   -32602 Invalid params, -32603 Internal error (refusals, upstream errors),
 *   -32001 Auth required (Vaubaan-specific, unknown or malformed bearer).
 */

import { usualAnswerSentence, type UsualAnswerView } from './usual-answer.ts';
import {
  isRefusalCode,
  type AccountStatus,
  type FiveRefusalCode,
  type JsonRpcError,
  type JsonRpcSuccess,
  type RateLimit,
  type RefusalCode,
  type RiskId,
  type Slice,
} from '@vaubaan/shared';
import type { BearerKind, Door } from './types.ts';

// ─────────────────────────────────────────────────────────────────────────────
// Refusal shapes — one per code
// ─────────────────────────────────────────────────────────────────────────────

interface RefusalBase<C extends RefusalCode> {
  readonly code: C;
  /** Agent-readable instruction. Never empty. */
  readonly hint: string;
}

/**
 * The page of the site that explains every refusal (spec §4.1); each of the five carries its
 * anchor as `doc_url`. A link a person or an agent opens: the gateway never requests it.
 */
export const REFUSALS_PAGE_URL = 'https://vaubaan.com/docs/reference/refusals';

/** The anchor of one code on the refusals page. */
export function refusalDocUrl(code: FiveRefusalCode): string {
  return `${REFUSALS_PAGE_URL}#${code}`;
}

/**
 * What every one of the five refusals carries (risk model §8, spec §4.1): the request it
 * raised — `null` with its URL when none was (the daily cap, or nothing anyone could grant,
 * which the hint says) — and the page that explains the code.
 */
interface FiveRefusalBase<C extends FiveRefusalCode> extends RefusalBase<C> {
  readonly request_id: string | null;
  readonly request_url: string | null;
  readonly doc_url: string;
}

/** The part's resource is in Unsorted: the request asks a user to sort it ("sort this resource"). */
export interface ResourceUnsortedRefusal extends FiveRefusalBase<'resource-unsorted'> {
  /** The ref the arguments cited. */
  readonly cited_ref: string;
  /** The account of the mission holding the resource. */
  readonly account: { readonly id: string; readonly name: string };
  /** The resources the mission may touch on that account. */
  readonly allowed_resources: readonly ReachedResourceView[];
}

/**
 * The call names a resource the mission does not reach: one the account lists outside the
 * mission, or one it does not list at all, answered alike (P852, option B): neither the ref nor
 * the label it is in reaches the agent, the record of the call keeps them.
 */
export interface LabelNotInMissionRefusal extends FiveRefusalBase<'label-not-in-mission'> {
  /**
   * The account of the mission holding the resource. Absent when the resource belongs to an
   * account the mission does not hold: the agent learns nothing of accounts outside its mission
   * (neither name nor id, nor the label); the request's page names them to the person.
   */
  readonly account?: { readonly id: string; readonly name: string };
  /** The resources the mission may touch on that account (on the service, for an account outside it). */
  readonly allowed_resources: readonly ReachedResourceView[];
}

/** The action is not in the label's rights: the request asks to grant it ("grant this action"). */
export interface ActionNotGrantedRefusal extends FiveRefusalBase<'action-not-granted'> {
  readonly missing_risks: readonly RiskId[];
  readonly executed_slices: readonly Slice[];
  /** The label the action is missing from, when the refusal asked for it. */
  readonly label?: string;
}

/** What a refusal says of the request it raised, or that the daily cap kept it from raising. */
export interface RaisedRequestFields {
  readonly request_id: string | null;
  readonly request_url: string | null;
  readonly label: string;
}

/** The mission's counter is at the label's limit: the request asks to reset it ("reset the counter"). */
export interface LimitReachedRefusal extends FiveRefusalBase<'limit-reached'> {
  readonly risk_id: RiskId;
  /** The label's limit for the period. */
  readonly quota: number;
  /** The mission's count in the current period. */
  readonly consumed: number;
  /** ISO end of the current period. */
  readonly period_end: string | null;
  /** A reset is never capped: the request is always raised. */
  readonly request_id: string;
  readonly request_url: string;
  /** The holding whose limit is reached, when the account has several (risk model §4.7). */
  readonly holding?: string;
}

/** A right asks first: the request asks to approve this exact call ("approve this call"). */
export interface ApprovalRequiredRefusal extends FiveRefusalBase<'approval-required'> {
  /** The first of `risk_ids`. */
  readonly risk_id: RiskId;
  /**
   * Every risk of the call that waits for the approval of a user of the account. One request
   * covers them all: granting it approves the call (spec §3.5).
   */
  readonly risk_ids: readonly RiskId[];
  /** Fingerprint of the call's arguments the approval will be bound to. */
  readonly fingerprint: string;
  /** An approval is never capped: the request is always raised. */
  readonly request_id: string;
  readonly request_url: string;
  /** ISO expiry of the approval request: unanswered by then, it is closed. */
  readonly expires_at: string;
  /** How long a granted approval stays usable: the identical replay must come
   *  within this delay after the grant (operator-configured). */
  readonly approval_valid_seconds: number;
  /** How long the users of the account usually take to answer now (spec §4.1); absent when not computed. */
  readonly usual_answer?: UsualAnswerView;
}

/** One account a refused call could have meant, with what the mission reaches on it. */
export interface CandidateAccount {
  readonly id: string;
  readonly name: string;
  readonly resources: readonly ReachedResourceView[];
}

/** A resource a mission reaches, as a refusal names it: its ref, its labels now, its name. */
export interface ReachedResourceView {
  readonly ref: string;
  readonly labels: readonly string[];
  readonly display_name: string | null;
}

export interface AccountAmbiguousRefusal extends RefusalBase<'account-ambiguous'> {
  /** The service whose accounts the call could mean. */
  readonly service: string;
  /** Every account of that service in the mission that could serve the call. */
  readonly accounts: readonly CandidateAccount[];
}

/**
 * Over the plugin's rate ceiling on the account (risk model §4bis): judged before the five
 * refusals, it raises no request and counts nothing.
 */
export interface RateLimitedRefusal extends RefusalBase<'rate-limited'> {
  /** What the ceiling is declared on (an action of the plugin). */
  readonly risk_id: RiskId;
  readonly limit: RateLimit;
  readonly retry_after_seconds: number;
}

/**
 * A creating call's parts are granted in their labels, but the name it creates lands where
 * the mission will not reach it (risk model §4.7): answered before the limit and the
 * approval, it raises no request and counts nothing. The same call sent again with
 * `vaubaan_confirm_create: true` (`CONFIRM_CREATE_ARGUMENT`) creates it; the flag grants nothing.
 */
export interface CreationOutsideMissionRefusal extends RefusalBase<'creation-outside-mission'> {
  /** What the call would create: its type, in the service's word too, its parent and name. */
  readonly created: {
    readonly type: string;
    readonly type_word: string;
    readonly parent: string;
    readonly name: string;
  };
  /** The label of the account the rules put it in; `null`: Unsorted. */
  readonly label: string | null;
}

/** Stored statuses that make an account unusable. An account with no active user left is
 *  unusable too, a state derived from its users, never stored (spec §2.3). */
export const UNAVAILABLE_ACCOUNT_STATUSES = [
  'expired',
  'revoked',
] as const satisfies readonly AccountStatus[];
export type UnavailableAccountStatus = (typeof UNAVAILABLE_ACCOUNT_STATUSES)[number];

export function isUnavailableAccountStatus(
  status: AccountStatus,
): status is UnavailableAccountStatus {
  return (UNAVAILABLE_ACCOUNT_STATUSES as readonly AccountStatus[]).includes(status);
}

export interface AccountUnavailableRefusal extends RefusalBase<'account-unavailable'> {
  readonly account: { readonly id: string; readonly name: string };
  /** `without-user`: no active user is left on it; an administrator gives it one. */
  readonly status: UnavailableAccountStatus | 'without-user';
  /** Who can reconnect it: its active users' emails; empty when it is without user. */
  readonly users: readonly string[];
}

/** The mission was revoked: it has no end otherwise (D3), and nothing brings it back. */
export type MissionRevokedRefusal = RefusalBase<'mission-revoked'>;

export interface ToolUnavailableRefusal extends RefusalBase<'tool-unavailable'> {
  readonly tool: string;
  readonly account: { readonly id: string; readonly name: string };
  /** Why this account cannot run it, in the host's or the plugin's words. */
  readonly reason: string;
}

export interface CallDeclinedRefusal extends RefusalBase<'call-declined'> {
  readonly tool: string;
  readonly account: { readonly id: string; readonly name: string };
  /** The plugin's own sentence. */
  readonly reason: string;
}

export interface WrongCredentialKindRefusal extends RefusalBase<'wrong-credential-kind'> {
  readonly door: Door;
  readonly presented: BearerKind;
  readonly expected: BearerKind;
}

export type Refusal =
  | ResourceUnsortedRefusal
  | LabelNotInMissionRefusal
  | ActionNotGrantedRefusal
  | LimitReachedRefusal
  | ApprovalRequiredRefusal
  | AccountAmbiguousRefusal
  | RateLimitedRefusal
  | CreationOutsideMissionRefusal
  | AccountUnavailableRefusal
  | MissionRevokedRefusal
  | WrongCredentialKindRefusal
  | ToolUnavailableRefusal
  | CallDeclinedRefusal;

/** Narrow a refusal to one code. */
export type RefusalOf<C extends RefusalCode> = Extract<Refusal, { code: C }>;

/** Type guard: an object is a refusal iff it carries a known code and a hint. */
export function isRefusal(value: unknown): value is Refusal {
  if (!value || typeof value !== 'object') return false;
  const v = value as { code?: unknown; hint?: unknown };
  return (
    typeof v.code === 'string' &&
    isRefusalCode(v.code) &&
    typeof v.hint === 'string' &&
    v.hint.length > 0
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Builders — each composes the agent-readable hint
// ─────────────────────────────────────────────────────────────────────────────

const HAND_TO_HUMAN =
  'Hand this URL to the human steering you; do not retry in a loop and do not try to work around the refusal.';

/** How an agent learns the answer to the request a refusal opened, instead of replaying. */
const LEARN_THE_ANSWER =
  'To learn the answer, call `vaubaan__request` with this URL: with a `timeout_seconds` to wait for it, with a `reason` to tell the person why you need it, or alone to read it once.';

/** Where each kind of bearer IS accepted (spec §4.1: the refusal names "the door that
 *  would accept it"). Keyed by kind, so a new kind fails to compile until it has its line. */
const ACCEPTED_AT: Readonly<Record<BearerKind, string>> = {
  'mission-token': 'A mission-token opens the execution door only.',
  'human-session': 'A human-session opens the web interface only, never an MCP door.',
};

/**
 * The last sentence of a `label-not-in-mission` hint from the resource stage: the gateway
 * replaces it when it knows more (where the resource is: `label-ask.ts`).
 */
/**
 * The first sentence of a `label-not-in-mission` hint, the same whether the resource the call
 * names is listed outside the mission or listed nowhere (P852, option B): no ref, no type.
 */
export const NOT_REACHED =
  'This mission does not reach a resource this call names on this account.';

export const REACHER_MAY_ADD =
  'If your task needs another, tell the human: a person who reaches the mission may give it the label that holds it (your key stays the same and your next call reaches it).';

/**
 * The last sentence of an `action-not-granted` hint that names a missing action when no request
 * could be raised for it (no label of the mission to grant it to): the users of the label's
 * account grant it (spec §3.4).
 */
export const LABEL_USERS_GRANT =
  "Only if your assigned task requires this action, tell the human: a user of the label's account can grant it to the label. Send the call again once they have; do not retry before.";

/**
 * The sentence a refusal ends with when it raised a request (spec §3.3 bis): `asked` names the
 * request ("A request to grant that action"), `yes` what a user's yes does.
 */
export function requestRaisedSentence(input: {
  readonly asked: string;
  readonly yes: string;
  readonly url: string;
}): string {
  return `${input.asked} was raised: give ${input.url} to the human; ${input.yes}. To learn the answer, call \`vaubaan__request\` with this URL and a \`timeout_seconds\` (add a \`reason\` to tell the person why you need it). Send the call again after a yes; do not retry before.`;
}

/**
 * What a `resource-unsorted` hint says of a resource in Unsorted (spec §3.1): no rule of
 * its account sorts it, so no mission reaches it until a user puts it in a label.
 */
export function unsortedSentence(cited: string, account: string): string {
  return `Resource '${cited}' of account '${account}' is in Unsorted: no rule of the account sorts it, so no mission reaches it.`;
}

/** The sentence a refusal ends with when the daily cap kept it from raising a request. */
export function requestCappedSentence(cap: number): string {
  return `No request was raised: this mission already raised ${cap} requests to sort a resource, add a label or grant an action in the last 24 hours. Tell the human; do not retry in a loop.`;
}

export const refuse = {
  resourceUnsorted(input: {
    cited_ref: string;
    account: { id: string; name: string };
    allowed_resources: readonly ReachedResourceView[];
    /** The "sort this resource" request the host raised, or `null`: none was raised. */
    request: { readonly id: string; readonly url: string } | null;
    /** Where the resource is and what to do, composed by the host that raised the request. */
    hint: string;
  }): ResourceUnsortedRefusal {
    return {
      code: 'resource-unsorted',
      cited_ref: input.cited_ref,
      account: { id: input.account.id, name: input.account.name },
      allowed_resources: input.allowed_resources,
      request_id: input.request?.id ?? null,
      request_url: input.request?.url ?? null,
      doc_url: refusalDocUrl('resource-unsorted'),
      hint: input.hint,
    };
  },

  /**
   * The resource stage's answer for a resource of an account of the mission the mission does
   * not reach: no request yet. The host reads where the resource is (`label-ask.ts`) and raises
   * the request, or answers `resource-unsorted` when it is in Unsorted.
   */
  labelNotInMission(input: {
    account: { id: string; name: string };
    allowed_resources: readonly ReachedResourceView[];
    /** The mission holds labels on the account: what it reaches is read at each call. */
    holds_labels?: boolean;
    /** The "add this label" request raised for it, when one was. */
    request?: RaisedRequestFields;
    /** A hint of the caller's, in place of the resource stage's. */
    hint?: string;
  }): LabelNotInMissionRefusal {
    const allowed =
      input.allowed_resources.length === 0
        ? 'no resource'
        : input.allowed_resources.map((r) => r.ref).join(', ');
    const labels =
      input.holds_labels === true
        ? ' It also reaches, at each call, every item that then carries a label it holds: an item labelled later is reached from the next call, one relabelled out of it no longer is.'
        : '';
    return {
      code: 'label-not-in-mission',
      account: { id: input.account.id, name: input.account.name },
      allowed_resources: input.allowed_resources,
      request_id: input.request?.request_id ?? null,
      request_url: input.request?.request_url ?? null,
      doc_url: refusalDocUrl('label-not-in-mission'),
      hint:
        input.hint ??
        `${NOT_REACHED} On account '${input.account.name}', the mission may touch: ${allowed}.${labels} A resource this mission creates through the gateway lands where the account's rules place it. For one created elsewhere, use one of these refs. ${REACHER_MAY_ADD}`,
    };
  },

  actionNotGranted(input: {
    missing_risks: readonly RiskId[];
    executed_slices: readonly Slice[];
    /** The hint composed by the policy engine (`evaluateCall`), which owns
     *  the wording of this refusal: it knows which slices were executed and
     *  why nothing, or not enough, matched; the host ends it with the request it raised. */
    hint: string;
    /** The "grant this action" request the host raised for it (spec §3.3 bis). */
    request?: RaisedRequestFields;
  }): ActionNotGrantedRefusal {
    return {
      code: 'action-not-granted',
      missing_risks: input.missing_risks,
      executed_slices: input.executed_slices,
      request_id: input.request?.request_id ?? null,
      request_url: input.request?.request_url ?? null,
      ...(input.request ? { label: input.request.label } : {}),
      doc_url: refusalDocUrl('action-not-granted'),
      hint: input.hint,
    };
  },

  limitReached(input: {
    risk_id: RiskId;
    quota: number;
    consumed: number;
    period_end: string | null;
    /** The "reset the counter" request, never capped. */
    request_id: string;
    request_url: string;
    /** "holding 2", when the account has several holdings. */
    holding?: string;
  }): LimitReachedRefusal {
    const next = input.period_end
      ? `The counter restarts at ${input.period_end}.`
      : 'The counter has no next period; only a reset restarts it.';
    const where = input.holding ? ` in ${input.holding}` : '';
    return {
      code: 'limit-reached',
      risk_id: input.risk_id,
      quota: input.quota,
      consumed: input.consumed,
      period_end: input.period_end,
      request_id: input.request_id,
      request_url: input.request_url,
      ...(input.holding ? { holding: input.holding } : {}),
      doc_url: refusalDocUrl('limit-reached'),
      hint: `Limit reached for '${input.risk_id}'${where}: ${input.consumed}/${input.quota} actions used this period. ${next} A request to reset the counter is open at ${input.request_url} for the users of the account. ${HAND_TO_HUMAN} ${LEARN_THE_ANSWER}`,
    };
  },

  approvalRequired(input: {
    risk_id: RiskId;
    /** Every gated risk the request covers; `[risk_id]` when absent. */
    risk_ids?: readonly RiskId[];
    fingerprint: string;
    /** The "approve this call" request, never capped. */
    request_id: string;
    request_url: string;
    expires_at: string;
    approval_valid_seconds: number;
    usual_answer?: UsualAnswerView;
  }): ApprovalRequiredRefusal {
    const riskIds = input.risk_ids && input.risk_ids.length > 0 ? input.risk_ids : [input.risk_id];
    const [only] = riskIds;
    const asked =
      riskIds.length === 1
        ? `'${only}' requires the approval of a user of the account for each action.`
        : `This call touches ${riskIds.length} risks that each require the approval of a user of the account: ${riskIds.map((r) => `'${r}'`).join(', ')}. One approval request covers the whole call.`;
    return {
      code: 'approval-required',
      risk_id: input.risk_id,
      risk_ids: riskIds,
      fingerprint: input.fingerprint,
      request_id: input.request_id,
      request_url: input.request_url,
      expires_at: input.expires_at,
      approval_valid_seconds: input.approval_valid_seconds,
      ...(input.usual_answer ? { usual_answer: input.usual_answer } : {}),
      doc_url: refusalDocUrl('approval-required'),
      hint: `${asked} Nothing was executed and nothing is held. A request to approve this call is open at ${input.request_url} until ${input.expires_at}. Once granted, replay this call with the same tool and exactly the same arguments within ${input.approval_valid_seconds}s of the grant: the approval is used once, and any change of the arguments asks again. ${HAND_TO_HUMAN} ${LEARN_THE_ANSWER}${input.usual_answer ? ` ${usualAnswerSentence(input.usual_answer)}` : ''}`,
    };
  },

  accountAmbiguous(input: {
    service: string;
    /** The service's name as people read it ("GitHub"). */
    service_label: string;
    accounts: readonly CandidateAccount[];
    /** The call names resources of two accounts, rather than none. */
    names_several: boolean;
  }): AccountAmbiguousRefusal {
    const listed = input.accounts
      .map((a) => {
        const refs =
          a.resources.length === 0 ? 'no resource' : a.resources.map((r) => r.ref).join(', ');
        return `'${a.name}' (${refs})`;
      })
      .join('; ');
    const why = input.names_several
      ? `This call names resources of several ${input.service_label} accounts of this mission, and one call runs with one account.`
      : `This call names no resource, and this mission holds several ${input.service_label} accounts.`;
    return {
      code: 'account-ambiguous',
      service: input.service,
      accounts: input.accounts,
      hint: `${why} The accounts and what the mission reaches on each: ${listed}. Call again naming one resource of the account you mean, or name the account with the argument 'vaubaan_account' (its name or id), as a list, a search or a creation needs; one call per account when you need several. The gateway never picks one for you.`,
    };
  },

  rateLimited(input: {
    /** What the ceiling is declared on: an action of the plugin. */
    risk_id: RiskId;
    limit: RateLimit;
    retry_after_seconds: number;
  }): RateLimitedRefusal {
    return {
      code: 'rate-limited',
      risk_id: input.risk_id,
      limit: { max: input.limit.max, window_seconds: input.limit.window_seconds },
      retry_after_seconds: input.retry_after_seconds,
      hint: `The plugin's rate ceiling for '${input.risk_id}' on this account is reached: ${input.limit.max} calls per ${input.limit.window_seconds}s, whatever the mission. Wait ${input.retry_after_seconds}s before retrying. Nothing was counted and no request was raised.`,
    };
  },

  creationOutsideMission(input: {
    created: { type: string; type_word: string; parent: string; name: string };
    label: string | null;
  }): CreationOutsideMissionRefusal {
    const where =
      input.label === null
        ? 'in Unsorted, where no rule of the account puts it'
        : `in the label "${input.label}", which this mission does not hold`;
    return {
      code: 'creation-outside-mission',
      created: { ...input.created },
      label: input.label,
      hint: `The ${input.created.type_word} '${input.created.name}' would land ${where}: once created, this mission could not reach it. Send the same call again with the argument 'vaubaan_confirm_create': true to create it anyway; that grants nothing, the call's rights, limit and approval apply as without it. Nothing was counted and no request was raised.`,
    };
  },

  accountUnavailable(input: {
    account: { id: string; name: string };
    status: UnavailableAccountStatus | 'without-user';
    users: readonly string[];
  }): AccountUnavailableRefusal {
    const hint =
      input.status === 'without-user'
        ? `Account '${input.account.name}' has no user left; every call through it fails until an administrator of this gateway gives it one. Nothing you can do from here fixes it.`
        : `Account '${input.account.name}' is ${input.status}; every call through it fails until one of its users (${input.users.join(', ')}) reconnects it. Contact them; nothing you can do from here fixes it.`;
    return {
      code: 'account-unavailable',
      account: { id: input.account.id, name: input.account.name },
      status: input.status,
      users: [...input.users],
      hint,
    };
  },

  missionRevoked(): MissionRevokedRefusal {
    return {
      code: 'mission-revoked',
      hint: 'This mission was revoked: nothing brings it back, and a new mission must be issued. Stop calling with this token and report to the human.',
    };
  },

  wrongCredentialKind(input: {
    door: Door;
    presented: BearerKind;
    expected: BearerKind;
  }): WrongCredentialKindRefusal {
    return {
      code: 'wrong-credential-kind',
      door: input.door,
      presented: input.presented,
      expected: input.expected,
      hint: `A ${input.presented} cannot open the ${input.door} door; it expects a ${input.expected}. ${ACCEPTED_AT[input.presented]} Credentials never cross over: use the ${input.expected} issued for this door.`,
    };
  },

  toolUnavailable(input: {
    tool: string;
    account: { id: string; name: string };
    reason: string;
    /** What runs the tool instead, in the plugin's words; the host's default when absent. */
    next?: string;
  }): ToolUnavailableRefusal {
    const next =
      input.next ??
      'Another account of this service in the mission may run it; otherwise tell the human which account it needs.';
    return {
      code: 'tool-unavailable',
      tool: input.tool,
      account: { id: input.account.id, name: input.account.name },
      reason: input.reason,
      hint: `Tool '${input.tool}' cannot run on account '${input.account.name}', whatever the mission allows: ${input.reason} ${next} Nothing was consumed; do not retry it through this account.`,
    };
  },

  callDeclined(input: {
    tool: string;
    account: { id: string; name: string };
    reason: string;
    /** The plugin's hint; the host's default when absent. */
    hint?: string;
  }): CallDeclinedRefusal {
    const next =
      input.hint ??
      'Change what the reason names and call again, or stop this action; retrying the same call gets the same answer.';
    return {
      code: 'call-declined',
      tool: input.tool,
      account: { id: input.account.id, name: input.account.name },
      reason: input.reason,
      hint: `The plugin of account '${input.account.name}' declined '${input.tool}': ${input.reason} ${next}`,
    };
  },
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// JSON-RPC mapping
// ─────────────────────────────────────────────────────────────────────────────

/** JSON-RPC error code carried by every refusal (and by upstream errors). */
export const REFUSAL_RPC_CODE = -32603;
/** JSON-RPC error code and HTTP status of an `AuthError` (unknown or malformed bearer). */
export const AUTH_REQUIRED_RPC_CODE = -32001;
export const AUTH_REQUIRED_HTTP_STATUS = 401;

export function rpcError(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcError {
  const err: JsonRpcError = {
    jsonrpc: '2.0',
    id,
    error: { code, message },
  };
  if (data !== undefined) err.error.data = data;
  return err;
}

export function rpcSuccess(id: string | number | null, result: unknown): JsonRpcSuccess {
  return { jsonrpc: '2.0', id, result };
}

/**
 * A refusal as a JSON-RPC error: `-32603`, the whole refusal (fields and hint) in `data`, and a
 * message naming the code followed by the hint. MCP clients hand the model the message alone and
 * drop `data`: the hint carries what the agent acts on (the request URL),
 * so it travels in the message too.
 */
export function refusalToRpcError(id: string | number | null, refusal: Refusal): JsonRpcError {
  return rpcError(id, REFUSAL_RPC_CODE, refusalMessage(refusal), refusal);
}

/** The text of a refusal an agent reads: `Vaubaan refused the call: <code>. <hint>`. */
function refusalMessage(refusal: Refusal): string {
  return `Vaubaan refused the call: ${refusal.code}. ${refusal.hint}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Exceptions for the transport layer (not refusals)
// ─────────────────────────────────────────────────────────────────────────────

export class GatewayError extends Error {
  constructor(
    message: string,
    readonly code: number,
    readonly httpStatus: number,
  ) {
    super(message);
    this.name = 'GatewayError';
  }
}

/**
 * Why a mission token whose secret was proven no longer authenticates (spec §0
 * "Mission token": a token is replaced or revoked on its own, or reaches its own
 * expiry; it never stops because the person who made it left). These are
 * NOT refusal codes: the mission may well be serving its other tokens, and a
 * refusal presupposes a credential that authenticates. The door answers 401
 * and states the reason in the error's `data`, so the agent can tell the human
 * what happened instead of reporting "unknown bearer".
 */
export const AUTH_FAILURE_REASONS = [
  /** A newer token of the same name replaced this one. */
  'token-rotated',
  /** The token was revoked by a user who reaches the mission, or with the mission. */
  'token-revoked',
  /** The token's own expiry, chosen when it was generated or replaced, has passed. */
  'token-expired',
] as const;
export type AuthFailureReason = (typeof AUTH_FAILURE_REASONS)[number];

/** What an agent whose token expired does: the same words with or without the date. */
const TOKEN_EXPIRED_NEXT =
  'The mission may still be running for its other holders; ask the human who gave you this token for a new one.';

/** What the agent is told, per reason. Keyed by reason so a new one fails to
 *  compile until it has its sentence. */
export const AUTH_FAILURE_MESSAGES: Readonly<Record<AuthFailureReason, string>> = {
  'token-rotated':
    'this mission token was replaced by a newer one of the same name. Use the newer token; if you do not have it, ask the human who gave you this one.',
  'token-revoked':
    'this mission token was revoked. The mission may still be running for its other holders; ask the human who gave you this token for a new one.',
  'token-expired': `this mission token expired. ${TOKEN_EXPIRED_NEXT}`,
};

/** Malformed, unknown, revoked or expired bearer: the door answers 401 with
 *  `-32001`. Not a refusal: a refusal presupposes an identified credential.
 *  `reason` is set only when the secret was proven and the token is known to
 *  have stopped working (`AUTH_FAILURE_REASONS`). */
export class AuthError extends GatewayError {
  constructor(
    message: string,
    readonly reason: AuthFailureReason | null = null,
  ) {
    super(message, AUTH_REQUIRED_RPC_CODE, AUTH_REQUIRED_HTTP_STATUS);
    this.name = 'AuthError';
  }

  /** The 401 of a token that authenticated once and no longer does. */
  static tokenStopped(reason: AuthFailureReason): AuthError {
    return new AuthError(AUTH_FAILURE_MESSAGES[reason], reason);
  }

  /** The 401 of a token past its own expiry: the sentence names when it expired. */
  static tokenExpired(expiredAt: string): AuthError {
    return new AuthError(
      `this mission token expired at ${expiredAt}. ${TOKEN_EXPIRED_NEXT}`,
      'token-expired',
    );
  }
}
