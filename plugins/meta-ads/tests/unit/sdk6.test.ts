/**
 * The `meta-ads` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the business as the root, its ad accounts under it, the use cases replayed on the demo data
 * under the default limits, the porting table, and the splits a review asks for (risk
 * model §7).
 */
import { describe, expect, it } from 'vitest';

import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';

import {
  assertDeclinesNameNothing,
  assertFieldsDescribeResources,
  assertPartsCoverage,
  assertPortingTable,
  assertUseCases,
  demoResources,
  risksTouchedByAll,
} from '@vaubaan/plugin-sdk/testing';

import metaAdsDemo from '../../src/demo.ts';
import metaAdsPlugin, {
  classifyMetaAds,
  metaAdsCatalog,
  metaAdsExamples,
  ACTION,
  partsOfMetaAds,
  TOOL,
} from '../../src/index.ts';

const resources = demoResources(metaAdsPlugin, metaAdsDemo);
const parts = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfMetaAds(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts;
};

describe('meta-ads in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() =>
      assertPortingTable(new URL('../../', import.meta.url), metaAdsPlugin),
    ).not.toThrow();
  });

  it('gives every resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(metaAdsPlugin, metaAdsDemo)).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(metaAdsPlugin)).not.toThrow();
    expect(() => assertDeclinesNameNothing(metaAdsPlugin)).not.toThrow();
  });

  it('gives, for every sample, the actions the 5.x classifier gave as risks', () => {
    for (const [tool, samples] of Object.entries(metaAdsExamples)) {
      for (const sample of samples) {
        if (sample.expectDenied) continue;
        const old = classifyMetaAds(tool, sample.args, sample.resources ?? []);
        if ('denied' in old) throw new Error(`${tool}: ${old.denied}`);
        const risks = risksTouchedByAll(old.slices, metaAdsCatalog.indexed).filter(
          (id) => id !== 'meta-ads.uncategorized-write',
        );
        const outcome = partsOfMetaAds(tool, sample.args, sample.resources ?? []);
        if ('declined' in outcome) throw new Error(`${tool}: ${outcome.declined}`);
        expect(new Set(outcome.parts.map((p) => p.action)), tool).toEqual(new Set(risks));
      }
    }
  });

  it('replays its use cases on its demo data, under its default limits', () => {
    const volumes = assertUseCases(metaAdsPlugin, metaAdsDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day times the row's headroom, rounded up.
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('lists the ad accounts on the business, and acts on the ad account the call names', () => {
    expect(parts(TOOL.listAdAccounts, {})).toEqual([
      { type: 'business', resource: '61550000000042', action: ACTION.readAdAccounts },
    ]);
    expect(parts(TOOL.activate, { ad_account: '2200000000002', level: 'ad', id: '1201' })).toEqual([
      { type: 'account', resource: '2200000000002', action: ACTION.activate },
    ]);
  });

  it('declines the list when the root is unknown, and never takes the business for an ad account', () => {
    const accounts = resources.filter((r) => r.type === 'account');
    expect(partsOfMetaAds(TOOL.listAdAccounts, {}, accounts)).toEqual({ declined: ROOT_UNKNOWN });
    expect(partsOfMetaAds(TOOL.listAds, { ad_account: '61550000000042' }, resources)).toEqual({
      declined:
        "ad_account: '61550000000042' is not a known ad account; name one with ad_account. meta_ads__list_ad_accounts lists the ones you can name.",
    });
  });
  it('declines an amount on an ad account outside the mission without a fact of it', () => {
    // A decoy ad account, as parts() receives it beside the mission's: its own ceiling and currency.
    const real = resources.find((r) => r.type === 'account')!;
    const decoy = {
      ...real,
      ref: '9876543210',
      displayName: 'Decoy',
      metadata: { ...real.metadata, currency: 'JPY', max_daily_budget: ['7777'], max_bid: ['333'] },
    };
    const outcome = partsOfMetaAds(
      TOOL.setBid,
      { ad_account: decoy.ref, adset_id: '120200000000001', bid_amount: 9000 },
      [...resources, decoy],
    );
    if (!('declined' in outcome)) throw new Error('expected a decline');
    for (const fact of ['9876543210', 'Decoy', 'JPY', '7777', '333'])
      expect(outcome.declined).not.toContain(fact);
  });
});
