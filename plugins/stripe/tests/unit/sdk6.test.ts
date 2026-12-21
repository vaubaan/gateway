/**
 * The `stripe` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the Stripe account as the root, its modes under it with their `mode` rule field, the use
 * cases replayed on the demo data under the default limits, the porting table, and the splits
 * a review asks for (risk model §7). Every sample gives the same actions as the 5.x
 * classifier gave risks (the fallback aside): the port changes no decision.
 */
import { describe, expect, it } from 'vitest';

import {
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertPartsCoverage,
  assertPortingTable,
  assertQualifiers,
  assertUseCases,
  demoResources,
  risksTouchedByAll,
} from '@vaubaan/plugin-sdk/testing';

import stripeDemo from '../../src/demo.ts';
import stripePlugin, {
  ACTION,
  classifyStripe,
  partsOfStripe,
  stripeCatalog,
  stripeExamples,
  TOOL,
} from '../../src/index.ts';

const resources = demoResources(stripePlugin, stripeDemo);
const parts = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfStripe(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts;
};

describe('stripe in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() =>
      assertPortingTable(new URL('../../', import.meta.url), stripePlugin),
    ).not.toThrow();
  });

  it('converts each 5.x qualifier to the label of its mode, on the mode field', () => {
    const conversion = assertQualifiers(new URL('../../', import.meta.url), stripePlugin);
    expect(conversion?.qualifiers.map((q) => [q.qualifier, q.label])).toEqual([
      ['live', 'live'],
      ['test', 'test'],
    ]);
  });

  it('gives every resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(stripePlugin, stripeDemo)).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(stripePlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(stripePlugin)).not.toThrow();
  });

  it('replays its use cases on its demo data, under its default limits', () => {
    const volumes = assertUseCases(stripePlugin, stripeDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day times the row's headroom, rounded up.
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('gives, for every sample, the actions the 5.x classifier gave as risks', () => {
    for (const [tool, samples] of Object.entries(stripeExamples)) {
      for (const sample of samples) {
        if (sample.expectDenied) continue;
        const old = classifyStripe(tool, sample.args, sample.resources ?? []);
        if ('denied' in old) throw new Error(`${tool}: ${old.denied}`);
        const risks = risksTouchedByAll(old.slices, stripeCatalog.indexed).filter(
          (id) => id !== 'stripe.uncategorized-write',
        );
        const outcome = partsOfStripe(tool, sample.args, sample.resources ?? []);
        if ('declined' in outcome) throw new Error(`${tool}: ${outcome.declined}`);
        expect(new Set(outcome.parts.map((p) => p.action)), tool).toEqual(new Set(risks));
      }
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
      declined:
        "account: 'acct_lumen' is not a known Stripe mode; name one with account. The mission's catalog (GET /mcp/catalog) lists the ones you can name.",
    });
    const oneMode = resources.filter((r) => !r.ref.endsWith('/test'));
    expect(partsOfStripe(TOOL.getBalance, {}, oneMode)).toEqual({
      declined:
        "account: argument missing; name the mode with account. The mission's catalog (GET /mcp/catalog) lists the ones you can name.",
    });
  });
});
