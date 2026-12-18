/**
 * What the card of an account that no longer serves a mission says (spec §2.3, §7.8; ADR
 * a-lost-account-is-lost-for-its-part-of-a-mission): one line folded, the rest unfolded.
 * The mission keeps serving through its other accounts; the lost one stays on it, red,
 * until a user who reaches the mission removes it in "Edit mission".
 *
 * Pure and browser-safe.
 */
import type { PartLossCause } from '../authority/mission-grounds';

export interface LostExplanation {
  /** The one line the folded card shows. */
  readonly summary: string;
  /** What unfolding the card adds. */
  readonly lines: readonly string[];
}

/** `name` is the account's display name, `null` when it no longer exists. */
export function explainLostAccount(
  part: { readonly cause: PartLossCause },
  name: string | null,
): LostExplanation {
  const named = name === null ? 'This account' : `“${name}”`;
  const summary =
    part.cause === 'account-revoked'
      ? `${named} was disconnected by a user; calls through it are refused.`
      : `${named} no longer exists; calls through it are refused.`;
  return {
    summary,
    lines: [
      'It never comes back to this mission.',
      'The mission keeps running on its other accounts, with its keys and limits as they are. Nothing takes its place: to work on another account, add it in Edit mission or create a new mission.',
      'It stays here until someone removes it from the mission in Edit mission.',
    ],
  };
}
