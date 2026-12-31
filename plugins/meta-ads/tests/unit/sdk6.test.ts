/**
 * The `meta-ads` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the business as the root, its ad accounts under it, the use cases replayed on the demo data
 * under the default limits, the porting table, and the splits a review asks for (risk
 * model §7).
 */
import { describe, expect, it } from 'vitest';

import { ROOT_UNKNOWN, type Resource } from '@vaubaan/plugin-sdk';

import {
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertNamesStayInMission,
  assertPartsCoverage,
  assertUseCases,
  demoResources,
  executeContextOf,
  mockFetch,
} from '@vaubaan/plugin-sdk/testing';

import metaAdsDemo from '../../src/demo.ts';
import metaAdsPlugin, { metaAdsExamples, ACTION, partsOfMetaAds, TOOL } from '../../src/index.ts';
import { GRAPH_API_BASE, TOKEN_FIELD } from '../../src/identity.ts';
import { PINNED_PARTS } from './pinned-parts.ts';

const resources = demoResources(metaAdsPlugin, metaAdsDemo);
const parts = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfMetaAds(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts;
};

describe('meta-ads in SDK 6', () => {
  it('gives every resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(metaAdsPlugin, metaAdsDemo)).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(metaAdsPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(metaAdsPlugin)).not.toThrow();
    expect(() => assertNamesStayInMission(metaAdsPlugin)).not.toThrow();
  });

  // Option A (lot 7, step 17b): each sample's exact parts, pinned once from the 5.x
  // classifier and read against actions.yaml; the regression test of parts() without it.
  it('gives every sample exactly its pinned parts, and declines those it declines', () => {
    expect(Object.keys(PINNED_PARTS).sort()).toEqual(Object.keys(metaAdsExamples).sort());
    for (const [tool, samples] of Object.entries(metaAdsExamples)) {
      const pinned = PINNED_PARTS[tool] ?? [];
      expect(samples.length, tool).toBe(pinned.length);
      samples.forEach((sample, i) => {
        const outcome = partsOfMetaAds(tool, sample.args, sample.resources ?? []);
        const expected = pinned[i];
        if (sample.expectDenied || expected === null) {
          expect(sample.expectDenied === true && expected === null, `${tool}[${i}]`).toBe(true);
          expect(outcome, `${tool}[${i}]`).toHaveProperty('declined');
          return;
        }
        if ('declined' in outcome) throw new Error(`${tool}[${i}]: ${outcome.declined}`);
        expect(
          outcome.parts.map((part) => [part.type, part.resource, part.action]),
          `${tool}[${i}]`,
        ).toEqual(expected);
      });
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
      declined: "'61550000000042' is not a known account",
      unknown: { type: 'account', ref: '61550000000042' },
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

describe('meta-ads in SDK 6: what the shared reader refuses, in parts and in execute', () => {
  const SHOP = '2200000000001';
  const ADSET = '120200000000000201';
  const shop = resources.find((r) => r.ref === SHOP)!;
  /** The demo resources, the shop ad account carrying `metadata` instead of its own. */
  const withShop = (metadata: Record<string, unknown>) =>
    resources.map((r) => (r.ref === SHOP ? { ...r, metadata } : r));
  const executeOn = (fetch: ReturnType<typeof mockFetch>, on: readonly Resource[]) =>
    executeContextOf(metaAdsPlugin, {
      credential: { kind: 'api-key', fields: { [TOKEN_FIELD]: 'EAAtesttoken123' }, metadata: {} },
      fetch,
      resources: on,
    });
  /** parts declines the call; execute refuses it with the same reason, before any request. */
  const reason = async (
    tool: string,
    args: Record<string, unknown>,
    on: readonly Resource[] = resources,
  ) => {
    const outcome = partsOfMetaAds(tool, args, on);
    if (!('declined' in outcome)) throw new Error(`${tool}: expected a decline`);
    const fetch = mockFetch([]);
    const result = await metaAdsPlugin.execute(executeOn(fetch, on), tool, args);
    expect(result.isError, tool).toBe(true);
    expect((result.content[0] as { text: string }).text, tool).toBe(outcome.declined);
    expect(fetch.calls, tool).toHaveLength(0);
    return outcome.declined;
  };
  const outside = (field: string, amount: number, ceiling: string) =>
    `${field}: ${amount} is not within the ${ceiling} ceiling of the ad account you named; its owner sets each ceiling on the gateway's Meta Ads account page, with Settings on the ad account's line in its label's card (under "What an agent may do on each label"), in major units of the account's currency; the next call reads it`;
  const budget = { ad_account: SHOP, level: 'adset', id: ADSET, daily_budget: 1 };
  const bid = { ad_account: SHOP, adset_id: ADSET, bid_amount: 1 };

  it('refuses every budget or bid change on an ad account whose ceiling is empty or malformed, in the words of an amount above it', async () => {
    expect(parts(TOOL.setDailyBudget, budget)).toEqual([
      { type: 'account', resource: SHOP, action: ACTION.budgetWrite },
    ]);
    for (const ceiling of [[], ['fifty'], ['10', '20'], '80', ['0'], undefined]) {
      const on = withShop({ ...shop.metadata, max_daily_budget: ceiling, max_bid: ceiling });
      expect(await reason(TOOL.setDailyBudget, budget, on), JSON.stringify(ceiling)).toBe(
        outside('daily_budget', 1, 'max_daily_budget'),
      );
      expect(await reason(TOOL.setBid, bid, on), JSON.stringify(ceiling)).toBe(
        outside('bid_amount', 1, 'max_bid'),
      );
    }
  });

  it('refuses an amount on an ad account whose currency is unknown or missing, in the same words', async () => {
    for (const currency of ['XXX', 'eur', undefined]) {
      const on = withShop({ ...shop.metadata, currency });
      expect(await reason(TOOL.setDailyBudget, budget, on), String(currency)).toBe(
        outside('daily_budget', 1, 'max_daily_budget'),
      );
    }
  });

  it('creates a campaign paused: status is no argument, and the request says PAUSED', async () => {
    const campaign = { ad_account: SHOP, name: 'Winter sale', objective: 'OUTCOME_SALES' };
    for (const status of ['ACTIVE', 'PAUSED']) {
      expect(await reason(TOOL.createCampaign, { ...campaign, status }), status).toMatch(/status/);
    }
    expect(parts(TOOL.createCampaign, campaign)).toEqual([
      { type: 'account', resource: SHOP, action: ACTION.createPaused },
    ]);
    const fetch = mockFetch([
      { method: 'POST', url: `${GRAPH_API_BASE}/act_${SHOP}/campaigns`, body: { id: '1' } },
    ]);
    const result = await metaAdsPlugin.execute(
      executeOn(fetch, resources),
      TOOL.createCampaign,
      campaign,
    );
    expect(result.isError).toBeUndefined();
    expect(new URLSearchParams(String(fetch.calls[0]!.body)).get('status')).toBe('PAUSED');
  });

  it('takes budget sharing as true or false only', async () => {
    const campaign = { ad_account: SHOP, name: 'Winter sale', objective: 'OUTCOME_SALES' };
    for (const sharing of ['false', 'true', 0, 1, null]) {
      expect(
        await reason(TOOL.createCampaign, {
          ...campaign,
          is_adset_budget_sharing_enabled: sharing,
        }),
        String(sharing),
      ).toBe('is_adset_budget_sharing_enabled: expected true or false');
    }
    expect(
      parts(TOOL.createCampaign, { ...campaign, is_adset_budget_sharing_enabled: true }),
    ).toEqual([{ type: 'account', resource: SHOP, action: ACTION.createPaused }]);
  });
});
