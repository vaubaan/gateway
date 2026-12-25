/**
 * The `stripe` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the Stripe account as the root, its modes under it with their `mode` rule field, the use
 * cases replayed on the demo data under the default limits, the porting table, and the splits
 * a review asks for (risk model §7). Every sample gives its pinned parts
 * (`pinned-parts.ts`, taken from the 5.x classifier before its removal): the port changed no
 * decision.
 */
import { describe, expect, it } from 'vitest';

import {
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertNamesStayInMission,
  assertPartsCoverage,
  assertUseCases,
  demoResources,
  executeContextOf,
  mockFetch,
  refusalText,
} from '@vaubaan/plugin-sdk/testing';
import type { Resource } from '@vaubaan/plugin-sdk';

import stripeDemo from '../../src/demo.ts';
import stripePlugin, { ACTION, partsOfStripe, stripeExamples, TOOL } from '../../src/index.ts';
import { PINNED_PARTS } from './pinned-parts.ts';

const resources = demoResources(stripePlugin, stripeDemo);
const parts = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfStripe(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts;
};

describe('stripe in SDK 6', () => {
  it('gives every resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(stripePlugin, stripeDemo)).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(stripePlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(stripePlugin)).not.toThrow();
    expect(() => assertNamesStayInMission(stripePlugin)).not.toThrow();
  });

  it('replays its use cases on its demo data, under its default limits', () => {
    const volumes = assertUseCases(stripePlugin, stripeDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day times the row's headroom, rounded up.
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  // Option A (lot 7, step 17b): each sample's exact parts, pinned once from the 5.x
  // classifier and read against actions.yaml; the regression test of parts().
  it('gives every sample exactly its pinned parts, and declines those it declines', () => {
    expect(Object.keys(PINNED_PARTS).sort()).toEqual(Object.keys(stripeExamples).sort());
    for (const [tool, samples] of Object.entries(stripeExamples)) {
      const pinned = PINNED_PARTS[tool] ?? [];
      expect(samples.length, tool).toBe(pinned.length);
      samples.forEach((sample, i) => {
        const outcome = partsOfStripe(tool, sample.args, sample.resources ?? []);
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

  it('puts every part on the mode, with the mode as its rule field', () => {
    expect(parts(TOOL.createRefund, { account: 'acct_lumen/live', charge: 'ch_1' })).toEqual([
      {
        type: 'mode',
        resource: 'acct_lumen/live',
        action: ACTION.refundCreate,
        fields: { mode: 'live' },
      },
    ]);
  });

  it('never takes the account itself for a mode, and never deduces one', () => {
    expect(partsOfStripe(TOOL.getBalance, { account: 'acct_lumen' }, resources)).toEqual({
      declined: "'acct_lumen' is not a known mode",
      unknown: { type: 'mode', ref: 'acct_lumen' },
    });
    const oneMode = resources.filter((r) => !r.ref.endsWith('/test'));
    expect(partsOfStripe(TOOL.getBalance, {}, oneMode)).toEqual({
      declined:
        "account: argument missing; name the mode with account. The mission's catalog (GET /mcp/catalog) lists the ones you can name.",
    });
  });
});

describe('stripe in SDK 6: what the shared readers refuse, in parts and in execute', () => {
  const LIVE = 'acct_lumen/live';
  const executeOn = (fetch: ReturnType<typeof mockFetch>, on: readonly Resource[] = resources) =>
    executeContextOf(stripePlugin, {
      credential: {
        kind: 'api-key',
        fields: { test_key: 'sk_test_abc123', live_key: 'sk_live_0123456789' },
        metadata: {},
      },
      fetch,
      resources: on,
    });
  /** parts declines the call; execute refuses it before any request, and returns its text. */
  const declinedBoth = async (
    tool: string,
    args: Record<string, unknown>,
    on: readonly Resource[] = resources,
  ) => {
    const outcome = partsOfStripe(tool, args, on);
    if (!('declined' in outcome)) throw new Error(`${tool}: expected a decline`);
    const fetch = mockFetch([]);
    const executed = await refusalText(stripePlugin.execute(executeOn(fetch, on), tool, args));
    expect(fetch.calls, tool).toHaveLength(0);
    return { parts: outcome.declined, execute: executed };
  };

  it('keeps the customer-data action on a list of events unless its type filter names a family without customer fields, and sends that filter', async () => {
    const actions = (type: unknown) =>
      parts(TOOL.listEvents, type === undefined ? { account: LIVE } : { account: LIVE, type }).map(
        (p) => p.action,
      );
    for (const type of [
      undefined,
      'customer.created',
      'charge.*',
      '*',
      'payout',
      'payout.paid,charge.*',
      'payout.paid charge.succeeded',
      7,
    ]) {
      expect(actions(type), String(type)).toContain(ACTION.readCustomerPii);
    }
    for (const type of ['payout.paid', 'payout.*', 'balance.available', 'price.updated']) {
      expect(actions(type), type).not.toContain(ACTION.readCustomerPii);
      expect(actions(type), type).toContain(ACTION.readBalance);
    }
    const fetch = mockFetch([{ url: () => true, body: { data: [] } }]);
    const result = await stripePlugin.execute(executeOn(fetch), TOOL.listEvents, {
      account: LIVE,
      type: 'payout.paid',
    });
    expect(result.isError).toBeUndefined();
    expect(fetch.calls.map((c) => c.url)).toEqual([
      'https://api.stripe.com/v1/events?type=payout.paid',
    ]);
  });

  it('declines a mode of the account whose test/live mode cannot be read: a label alone is no mode', async () => {
    for (const unread of [
      { metadata: {} },
      { fields: { mode: 'live' }, metadata: {} },
      { metadata: { mode: 'sandbox' } },
    ]) {
      const odd: Resource = {
        service: 'stripe',
        type: 'mode',
        ref: 'acct_other',
        parent: 'acct_lumen',
        displayName: 'Other',
        ...unread,
      };
      for (const tool of [TOOL.getBalance, TOOL.createRefund]) {
        const args = {
          account: 'acct_other',
          ...(tool === TOOL.createRefund ? { charge: 'ch_1' } : {}),
        };
        expect(await declinedBoth(tool, args, [...resources, odd]), tool).toEqual({
          parts: "account: cannot determine the test/live mode of 'acct_other'",
          execute: "stripe: cannot determine the test/live mode of 'acct_other'",
        });
      }
    }
  });

  it('declines a price with a tax behavior Stripe does not know, or a lookup key empty or over 200 characters', async () => {
    const price = { account: LIVE, product: 'prod_1' };
    expect(
      parts(TOOL.createPrice, { ...price, tax_behavior: 'inclusive', lookup_key: 'k'.repeat(200) }),
    ).toHaveLength(1);
    const tax = 'tax_behavior: expected inclusive, exclusive or unspecified';
    for (const value of ['ttc', 'INCLUSIVE', 1]) {
      expect(await declinedBoth(TOOL.createPrice, { ...price, tax_behavior: value })).toEqual({
        parts: tax,
        execute: `stripe: ${tax}`,
      });
    }
    const key = 'lookup_key: expected a non-empty string of at most 200 characters';
    for (const value of ['', 'k'.repeat(201), 7]) {
      expect(await declinedBoth(TOOL.createPrice, { ...price, lookup_key: value })).toEqual({
        parts: key,
        execute: `stripe: ${key}`,
      });
    }
  });

  it('declines an update or a read of one object that names no id, or an empty one', async () => {
    for (const tool of [
      TOOL.updateCoupon,
      TOOL.updatePromotionCode,
      TOOL.updateWebhookEndpoint,
      TOOL.retrieveCoupon,
    ]) {
      for (const args of [{ account: LIVE }, { account: LIVE, id: '' }]) {
        expect(await declinedBoth(tool, args), `${tool} ${JSON.stringify(args)}`).toEqual({
          parts: 'id: missing',
          execute: 'stripe: id: missing or malformed',
        });
      }
    }
  });
});
