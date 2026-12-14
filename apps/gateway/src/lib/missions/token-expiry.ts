/**
 * A mission key's own expiry (spec authority: "one token per holder (each may expire)").
 * Pure and browser-safe: the door, the team service and the key dialogs read the same rule.
 *
 * An expiry exists only when the person who generates or replaces a key chooses one; `null`
 * is "never expires", always. A key is expired from the instant of its `expires_at` on
 * (`expires_at <= now`), the boundary a mission's own end uses (`budget/mission-state.ts`).
 */

export type ParsedKeyExpiry =
  | { readonly ok: true; readonly value: string | null }
  | { readonly ok: false; readonly problem: string };

/** Whether a key with this expiry is refused at `now`. `null` never expires. */
export function isKeyExpired(expiresAt: string | null, now: Date): boolean {
  return expiresAt !== null && Date.parse(expiresAt) <= now.getTime();
}

/**
 * The expiry a person gave a key they generate or replace: absent or `null` is none; a date
 * must be valid and after `now`, stored as an ISO instant.
 */
export function parseKeyExpiry(raw: unknown, now: Date): ParsedKeyExpiry {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  const at = typeof raw === 'string' ? Date.parse(raw) : Number.NaN;
  if (Number.isNaN(at)) {
    return { ok: false, problem: "The key's expiry is not a valid date." };
  }
  if (at <= now.getTime()) {
    return {
      ok: false,
      problem: "The key's expiry is in the past: choose a later date, or none.",
    };
  }
  return { ok: true, value: new Date(at).toISOString() };
}
