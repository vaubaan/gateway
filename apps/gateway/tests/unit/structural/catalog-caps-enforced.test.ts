/**
 * Structural test (ADR scope-caps-amplification-axis): a shipped catalog
 * never declares a limit the gateway does not enforce.
 *
 * The v5.0 door has no cap stage, so a `caps` block, or an `infra_limits` key
 * other than the plugin's rate ceiling judged at each call, would be a control an
 * operator reads in the catalog and does not have. Enforcing a new key means
 * adding it to `ENFORCED_*_KEYS` in the same change as the enforcement.
 */
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';
import {
  ENFORCED_CAP_KEYS,
  ENFORCED_INFRA_LIMIT_KEYS,
  unenforcedLimitsOf,
} from '../../../src/server/execution/scope-caps';
import { judgeCeiling, recordCeiling } from '../../../src/server/execution/ceiling';
import { SlidingWindowRateLimiter } from '../../../src/server/rate-limit';

describe('shipped catalogs declare only the limits the door enforces', () => {
  it('every shipped catalog declares no unenforced cap', () => {
    expect(REPOSITORY_PLUGINS.length, 'the image ships no plugin').toBeGreaterThan(0);
    const offenders = REPOSITORY_PLUGINS.flatMap((plugin) =>
      plugin.catalog.risks.flatMap((entry) =>
        unenforcedLimitsOf(entry).map((limit) => `${plugin.id}: ${entry.id}: ${limit}`),
      ),
    );
    expect(offenders, 'limits the door does not enforce').toEqual([]);
  });

  it('flags a caps block and an unenforced infra limit, and passes the rate ceiling', () => {
    expect(unenforcedLimitsOf({ infra_limits: { calls_per_minute_max: 30 } })).toEqual([]);
    expect(
      unenforcedLimitsOf({
        caps: { items_per_call_max: 1, calls_per_minute_max: 3 },
        infra_limits: { calls_per_minute_max: 30, bytes_per_call_max: 1024 },
      }),
    ).toEqual([
      'caps.items_per_call_max',
      'caps.calls_per_minute_max',
      'infra_limits.bytes_per_call_max',
    ]);
  });

  it('the enforced list is exactly what the code enforces today', () => {
    expect(ENFORCED_CAP_KEYS).toEqual([]);
    expect(ENFORCED_INFRA_LIMIT_KEYS).toEqual(['calls_per_minute_max']);
    // …and that one key is enforced: the call past the ceiling is refused at the door.
    const windows = new SlidingWindowRateLimiter();
    const key = { service: 'github', accountId: 'acc_1', grain: 'github.actions.X' };
    const limit = { calls: 2, windowSeconds: 60 };
    const now = Date.parse('2026-12-18T09:00:00.000Z');
    recordCeiling(windows, key, limit, now);
    expect(judgeCeiling(windows, key, limit, now)).toBeNull();
    recordCeiling(windows, key, limit, now);
    expect(judgeCeiling(windows, key, limit, now)).toEqual({ retryAfterSeconds: 60 });
  });
});
