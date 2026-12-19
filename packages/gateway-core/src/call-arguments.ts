/**
 * The reserved arguments of a call (spec §4.1 "Call"): the door takes them out of the
 * arguments before any stage, so no plugin sees them and the fingerprint is taken without them.
 */

/**
 * The argument by which an agent names the account of a call (spec §4.1
 * "Call"): needed only when the mission holds several accounts of the tool's
 * service and the call names no resource of one of them (a list, a search, a
 * creation). The door takes it out of the arguments (`splitAccountArgument`):
 * no plugin ever sees it.
 */
export const ACCOUNT_ARGUMENT = 'vaubaan_account';

/** The arguments without `ACCOUNT_ARGUMENT`, and its value when it is a non-empty string. */
export function splitAccountArgument(args: Record<string, unknown>): {
  readonly args: Record<string, unknown>;
  readonly account?: string;
} {
  if (!Object.hasOwn(args, ACCOUNT_ARGUMENT)) return { args };
  const { [ACCOUNT_ARGUMENT]: value, ...rest } = args;
  return typeof value === 'string' && value.trim() !== ''
    ? { args: rest, account: value.trim() }
    : { args: rest };
}

/**
 * The argument by which an agent confirms a creation outside its mission (spec §4.1 "Call",
 * risk model §4.7): `true` on a creating call answered `creation-outside-mission` sends it
 * on. The door takes it out of the arguments (`splitConfirmCreate`): no plugin sees it. It
 * grants nothing: every condition of the parts is judged and counted as without it.
 */
export const CONFIRM_CREATE_ARGUMENT = 'vaubaan_confirm_create';

/** The arguments without `CONFIRM_CREATE_ARGUMENT`, and whether it was `true`. */
export function splitConfirmCreate(args: Record<string, unknown>): {
  readonly args: Record<string, unknown>;
  readonly confirmCreate: boolean;
} {
  if (!Object.hasOwn(args, CONFIRM_CREATE_ARGUMENT)) return { args, confirmCreate: false };
  const { [CONFIRM_CREATE_ARGUMENT]: value, ...rest } = args;
  return { args: rest, confirmCreate: value === true };
}
