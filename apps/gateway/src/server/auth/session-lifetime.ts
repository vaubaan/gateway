/**
 * How long a web session lasts after its sign-in (spec §6; amendment 2026-12-02 of ADR
 * oidc-relying-party-and-web-session), the rule every setting shared by the mounted
 * configuration and Setup follows (`instance/settings.ts`):
 *
 *   1. the configuration sets `sessions.lifetime_hours` → that, and Setup's field is
 *      read-only;
 *   2. otherwise the hours an administrator saved, stored as `sessions.lifetime_hours`
 *      in `instance_config`;
 *   3. otherwise `DEFAULT_SESSION_LIFETIME_HOURS`.
 *
 * Read from the store on every call, as the instance's name is: a session read costs one
 * more indexed read, and a lifetime shortened on another replica ends the older sessions
 * at their next request.
 */
import {
  DEFAULT_SESSION_LIFETIME_HOURS,
  isSessionLifetimeHours,
  type InstanceConfig,
} from '../config';
import type { ConfigRepo } from '../store/repositories/config';

export const SESSION_LIFETIME_KEY = 'sessions.lifetime_hours';
/** `object.id` of the audit entry of a change. */
export const SESSION_LIFETIME_OBJECT_ID = 'session-lifetime';

const HOUR_MS = 3_600_000;

/** Where the lifetime comes from. */
export type SessionLifetimeSource = 'config' | 'admin' | 'default';

export interface SessionLifetimeState {
  readonly hours: number;
  readonly source: SessionLifetimeSource;
}

export class SessionLifetimeLockedError extends Error {
  constructor() {
    super(
      'sessions.lifetime_hours is set by the mounted configuration; change it there ' +
        '(sessions.lifetime_hours / VAUBAAN_SESSION_LIFETIME_HOURS)',
    );
    this.name = 'SessionLifetimeLockedError';
  }
}

export class InvalidSessionLifetimeError extends Error {
  constructor() {
    super('invalid session lifetime');
    this.name = 'InvalidSessionLifetimeError';
  }
}

export interface SessionLifetimeDeps {
  readonly config: Pick<InstanceConfig, 'sessionLifetimeHours'>;
  readonly store: Pick<ConfigRepo, 'get' | 'set' | 'delete'>;
}

export class SessionLifetimeService {
  constructor(private readonly deps: SessionLifetimeDeps) {}

  /** True when the mounted configuration sets the lifetime: Setup cannot change it. */
  isLocked(): boolean {
    return this.deps.config.sessionLifetimeHours !== null;
  }

  async state(): Promise<SessionLifetimeState> {
    const configured = this.deps.config.sessionLifetimeHours;
    if (configured !== null) return { hours: configured, source: 'config' };
    const stored = await this.deps.store.get(SESSION_LIFETIME_KEY);
    // A stored value is checked again: a row written by hand never lengthens a session unchecked.
    const hours = stored === null ? NaN : Number(stored);
    return isSessionLifetimeHours(hours)
      ? { hours, source: 'admin' }
      : { hours: DEFAULT_SESSION_LIFETIME_HOURS, source: 'default' };
  }

  /** The lifetime in milliseconds, as the sessions read it. */
  async lifetimeMs(): Promise<number> {
    return (await this.state()).hours * HOUR_MS;
  }

  /**
   * An administrator's change: whole hours within bounds; the default's value clears the
   * stored one. Refused while the configuration decides. Returns the state before and
   * after, for the audit entry.
   */
  async setHours(
    raw: string,
  ): Promise<{ before: SessionLifetimeState; after: SessionLifetimeState }> {
    if (this.isLocked()) throw new SessionLifetimeLockedError();
    const text = raw.trim();
    const hours = /^\d+$/.test(text) ? Number(text) : NaN;
    if (!isSessionLifetimeHours(hours)) throw new InvalidSessionLifetimeError();
    const before = await this.state();
    if (hours === DEFAULT_SESSION_LIFETIME_HOURS) {
      await this.deps.store.delete(SESSION_LIFETIME_KEY);
    } else {
      await this.deps.store.set(SESSION_LIFETIME_KEY, String(hours));
    }
    const after = await this.state();
    return { before, after };
  }
}
