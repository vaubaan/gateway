/**
 * Structural test (ADR scope-caps-amplification-axis): a shipped catalog
 * never declares a limit the gateway does not enforce.
 *
 * The v5.0 door has no cap stage, so a `caps` block, or an `infra_limits` key
 * other than the rate ceiling checked at issuance, would be a control an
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
import { assertRightsWithinCatalog } from '../../../src/server/store/catalog-index';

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
    // …and that one key is enforced: a label's right above the ceiling is never written.
    const catalog = { has: () => true, rateCeilingPerMinute: () => 30 };
    const right = { riskId: 'github.actions.X', rateLimit: 31, rateWindowSeconds: 60 };
    expect(() => assertRightsWithinCatalog(catalog, [right])).toThrow(/catalog ceiling of 30/);
    expect(() => assertRightsWithinCatalog(catalog, [{ ...right, rateLimit: 30 }])).not.toThrow();
  });
});
