/**
 * The store's catalog index over the plugin registry: what a label's rights may name, and
 * the per-minute rate ceiling the store holds them to (`assertRightsWithinCatalog`).
 */
import { PluginRegistry } from '@vaubaan/plugin-sdk';
import flyPlugin from '@vaubaan/plugin-fly';
import { describe, expect, it } from 'vitest';

import { assertRightsWithinCatalog } from '../store/catalog-index';
import { InvariantError, UnknownRiskIdError } from '../store/errors';
import { RegistryCatalogIndex } from './registry';

const index = new RegistryCatalogIndex(new PluginRegistry([flyPlugin]));

describe('RegistryCatalogIndex', () => {
  it("reads a risk's ceiling from its plugin's catalog, null when none or unknown", () => {
    // fly.read-org declares `infra_limits: { calls_per_minute_max: 60 }`.
    expect(index.rateCeilingPerMinute('fly.read-org')).toBe(60);
    expect(index.rateCeilingPerMinute('fly.uncategorized-write')).toBeNull();
    expect(index.rateCeilingPerMinute('nope.read')).toBeNull();
  });

  it('holds a right to its ceiling and to the catalog, as the store does at write time', () => {
    const right = (riskId: string, rateLimit: number) => ({
      riskId,
      rateLimit,
      rateWindowSeconds: 60,
    });
    expect(() => assertRightsWithinCatalog(index, [right('fly.read-org', 60)])).not.toThrow();
    expect(() => assertRightsWithinCatalog(index, [right('fly.read-org', 61)])).toThrow(
      InvariantError,
    );
    expect(() => assertRightsWithinCatalog(index, [right('fly.no-such-risk', 1)])).toThrow(
      UnknownRiskIdError,
    );
  });
});
