/**
 * Structured refusal codes — the closed set the execution surface returns.
 *
 * Spec : docs/spec/vaubaan-gateway.md §4.1 (structured refusals), §6
 *        (`wrong-credential-kind` : a token presented on the wrong door).
 *
 * The builders that attach the per-code fields and the agent-readable
 * `hint` live in `@vaubaan/gateway-core` ; this module only pins the codes
 * so the audit, the UI and the tests share one enumeration.
 */

export const REFUSAL_CODES = [
  /**
   * The four refusals, named after the condition that failed, in the order they are
   * checked over every part (risk model §8). Each raises at most one request and carries
   * its `request_url` and `request_id`.
   */
  /**
   * The mission does not reach a resource the call names, wherever it is and whether it
   * exists: "reach this resource" (spec §3.3 bis); or an account's root it does not hold:
   * "add this label".
   */
  'label-not-in-mission',
  /** A part's action is not in its label's rights: "grant this action". */
  'action-not-granted',
  /** A part's counter is at its limit: "reset the counter". */
  'limit-reached',
  /** A part's right asks first and the call is not approved: "approve this call". */
  'approval-required',
  /**
   * Several accounts of the call's service could serve it: the call names no
   * resource, or resources of two of them. Names each account and its resources.
   */
  'account-ambiguous',
  /** Over the plugin's rate ceiling on the account: not one of the four, raises no request. */
  'rate-limited',
  /**
   * A creating call whose parts are granted names a resource the account's rules put where
   * the mission will not reach it (risk model §4.7): not one of the four, raises no request,
   * counts nothing; the same call sent again with `vaubaan_confirm_create: true` creates it.
   */
  'creation-outside-mission',
  /** The account is `expired`: its owner reconnects it. */
  'account-unavailable',
  /** The mission was revoked; a mission has no end otherwise. */
  'mission-revoked',
  /** A mission token on the management surface, or a delegated token on the execution surface. */
  'wrong-credential-kind',
  /**
   * The account cannot run this tool, whatever the mission allows: the way it was
   * connected, its reach of the gateway's hosting, or a way its plugin no longer offers.
   */
  'tool-unavailable',
  /** The plugin declined the call itself: an argument, a target or a guard; not a failure of the service. */
  'call-declined',
] as const;

export type RefusalCode = (typeof REFUSAL_CODES)[number];

export function isRefusalCode(raw: string): raw is RefusalCode {
  return (REFUSAL_CODES as readonly string[]).includes(raw);
}

/**
 * A code the gateway no longer answers, still held by records written before it went (ADR
 * a-refused-resource-raises-one-reach-request-telling-nothing-of-it), until the release's one
 * migration rewrites them: read, never written.
 */
export const RECORDED_ONLY_REFUSAL_CODES = ['resource-unsorted'] as const;

/** A refusal code as a stored record may hold it: an answered one, or one recorded only. */
export type RecordedRefusalCode = RefusalCode | (typeof RECORDED_ONLY_REFUSAL_CODES)[number];

export function isRecordedRefusalCode(raw: string): raw is RecordedRefusalCode {
  return isRefusalCode(raw) || (RECORDED_ONLY_REFUSAL_CODES as readonly string[]).includes(raw);
}

/** The four refusals, in the order their conditions are checked (risk model §8). */
export const FOUR_REFUSALS = [
  'label-not-in-mission',
  'action-not-granted',
  'limit-reached',
  'approval-required',
] as const satisfies readonly RefusalCode[];

export type FourRefusalCode = (typeof FOUR_REFUSALS)[number];

export function isFourRefusal(code: string): code is FourRefusalCode {
  return (FOUR_REFUSALS as readonly string[]).includes(code);
}
