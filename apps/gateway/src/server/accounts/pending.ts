/**
 * Server-side state of a connect flow in flight. It lives in the root's
 * `SessionStore` port under its own key prefix (`connect:`), next to the web
 * sessions (and the one-time notices, `notices/`), so it survives a restart
 * and expires on its own.
 *
 * Anti-replay (spec §6): the `state` sent to the service is the key of the
 * pending record; `take()` returns the record at most once and only to the
 * user who started the flow. A callback replayed, forged, expired, or opened
 * in another user's session finds nothing.
 */
import type { SessionStore } from '../compose/ports';
import { newState } from './oauth2';

const MINUTE_MS = 60_000;
/** How long the browser has to come back from the service. */
export const CONNECT_TTL_MS = 10 * MINUTE_MS;
const STATE_PATTERN = /^[A-Za-z0-9_-]{20,128}$/;

export type PendingFlowKind = 'oauth2';

export interface PendingConnect {
  readonly kind: PendingFlowKind;
  readonly serviceId: string;
  /** The user who started the flow; the callback must arrive in a session of the same user. */
  readonly userId: string;
  readonly displayName: string;
  /** PKCE verifier, when the spec asks for PKCE. */
  readonly codeVerifier: string | null;
  /** The redirect URI sent to the service (built on `public_url`), replayed at the exchange. */
  readonly redirectUri: string;
  /** Same-origin path to land on afterwards; `null` means the account's page. */
  readonly returnTo: string | null;
  /** Set when the flow re-authenticates an existing account instead of creating one. */
  readonly reconnectId: string | null;
  /**
   * The OAuth broker that started a brokered flow, by name: the grant the
   * browser brings back is redeemed there (`null` for any other flow). An
   * older record without it reads as `null`.
   */
  readonly broker?: string | null;
  readonly createdAt: string;
}

export class PendingConnectStore {
  // single-process only — makes `take` atomic inside one process (the port has no
  // get-and-delete). A hosted `SessionStore` needs an atomic GETDEL instead.
  private readonly taking = new Set<string>();

  constructor(private readonly store: SessionStore) {}

  /** Stores the flow and returns the `state` to send to the service. */
  async create(pending: PendingConnect): Promise<string> {
    const state = newState();
    await this.store.set(key(state), pending, CONNECT_TTL_MS);
    return state;
  }

  /** Single use: the record is deleted whether or not the caller is its owner. */
  async take(state: string | null, userId: string): Promise<PendingConnect | null> {
    if (!state || !STATE_PATTERN.test(state) || this.taking.has(state)) return null;
    this.taking.add(state);
    try {
      const record = (await this.store.get(key(state))) as PendingConnect | null;
      if (!record) return null;
      await this.store.delete(key(state));
      return record.userId === userId ? record : null;
    } finally {
      this.taking.delete(state);
    }
  }
}

function key(state: string): string {
  return `connect:${state}`;
}
