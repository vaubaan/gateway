/**
 * Arguments of the `vaubaan` service: the id reader and its refusals, that `parts` (SDK 6)
 * and the 5.x `classify` share.
 *
 * Spec : docs/spec/gateway-risk-model.md §7.
 *
 * Pure: no IO, no clock.
 */

/** The longest id the host accepts (`mission_id`, `service`, `account_id`). */
export const MAX_ID_LENGTH = 300;

export const MALFORMED_MISSION_ID = 'mission_id: expected the id of one of the user’s missions.';
export const MALFORMED_SERVICE = 'service: expected a service id, e.g. `github`.';

/** The value as an id: a non-empty string of at most `MAX_ID_LENGTH` characters, or `null`. */
export function idOf(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH
    ? value
    : null;
}
