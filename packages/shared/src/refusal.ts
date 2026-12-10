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
  /** Risks touched by the call that the mission did not accept. */
  'risk-not-accepted',
  /** Quota of an accepted risk at zero for the current period ; carries a claim URL. */
  'budget-exhausted',
  /** Risk gated `approval` ; carries an approval-request URL. */
  'approval-required',
  /** The arguments cite a resource outside the mission's selection. */
  'resource-not-in-mission',
  /**
   * Several accounts of the call's service could serve it: the call names no
   * resource, or resources of two of them. Names each account and its resources.
   */
  'account-ambiguous',
  /** Sliding-window rate limit of a risk exceeded. */
  'rate-limited',
  /** The account is `expired`: its owner reconnects it. */
  'account-unavailable',
  /**
   * The account no longer serves this mission: it was revoked (for good), or the
   * creator's access to it was withdrawn. The mission still serves its other accounts.
   */
  'account-revoked',
  /** The mission is `expired`, `orphaned` or `revoked`. */
  'mission-inactive',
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
