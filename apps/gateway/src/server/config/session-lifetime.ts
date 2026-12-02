/**
 * How long a web session lasts after its sign-in (spec §6; amendment 2026-12-02 of ADR
 * oidc-relying-party-and-web-session): one number, in whole hours. The file's
 * `sessions.lifetime_hours` wins; without it an administrator sets it on Setup
 * (`auth/session-lifetime.ts`); without either, `DEFAULT_SESSION_LIFETIME_HOURS`.
 */
export const DEFAULT_SESSION_LIFETIME_HOURS = 24;
export const SESSION_LIFETIME_MIN_HOURS = 1;
/** Thirty days: a bound on a typo, not a security rule. */
export const SESSION_LIFETIME_MAX_HOURS = 720;

/** Whether `hours` is a lifetime the instance takes. */
export function isSessionLifetimeHours(hours: number): boolean {
  return (
    Number.isInteger(hours) &&
    hours >= SESSION_LIFETIME_MIN_HOURS &&
    hours <= SESSION_LIFETIME_MAX_HOURS
  );
}
