/**
 * A key's expiry moved straight in its row, for the tests that need one in the past: the
 * services refuse to set a date that is already gone, and nothing in the gateway writes one. No version, no audit entry: the row only. Not for production.
 */
import type { Store } from '../../../src/server/store';

/** Sets `mission_tokens.expires_at` (one key's own expiry) to `at`, `null` for none. */
export function setKeyExpiry(
  store: Pick<Store, 'db'>,
  tokenPrefix: string,
  at: string | null,
): void {
  const result = store.db
    .prepare('UPDATE mission_tokens SET expires_at = ? WHERE prefix = ?')
    .run(at, tokenPrefix);
  if (result.changes !== 1) throw new Error(`setKeyExpiry: no key ${tokenPrefix}`);
}
