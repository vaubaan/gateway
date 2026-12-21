/**
 * The `axonaut` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the user as the root, the company file under it holding every action; the use cases
 * replayed on the demo data under the default limits. A wrong split is a security hole
 * (risk model §7): the cases below are the ones a review asks for.
 */
import { describe, expect, it } from 'vitest';

import {
  assertDeclinesNameNothing,
  assertFieldsDescribeResources,
  assertPartsCoverage,
  assertPortingTable,
  assertUseCases,
  demoResources,
} from '@vaubaan/plugin-sdk/testing';

import axonautDemo from '../../src/demo.ts';
import axonautPlugin, { ACTION, partsOfAxonaut, TOOL } from '../../src/index.ts';

const resources = demoResources(axonautPlugin, axonautDemo);
const actions = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfAxonaut(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts.map((part) => `${part.type}:${part.resource}:${part.action}`);
};
const onFile = (action: string) => `company-file:5150:${action}`;

describe('axonaut in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() =>
      assertPortingTable(new URL('../../', import.meta.url), axonautPlugin),
    ).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(axonautPlugin)).not.toThrow();
    expect(() => assertDeclinesNameNothing(axonautPlugin)).not.toThrow();
  });

  it('gives each resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(axonautPlugin, axonautDemo)).not.toThrow();
  });

  it('replays its use cases on its demo data, reaching every action, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(axonautPlugin, axonautDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day, ×2 to ×1 by row, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('reads the customer too when a list is narrowed to one', () => {
    expect(actions(TOOL.listInvoices, {})).toEqual([onFile(ACTION.readSales)]);
    expect(actions(TOOL.listInvoices, { company_id: '311' })).toEqual([
      onFile(ACTION.readCrm),
      onFile(ACTION.readSales),
    ]);
  });

  it('keeps the 5.x layer of a deletion: the record write too', () => {
    expect(actions(TOOL.deleteOpportunity, { opportunity_id: '124' })).toEqual([
      onFile(ACTION.opportunityWrite),
      onFile(ACTION.deleteRecord),
    ]);
  });

  it('tells an outcome from a change, and an invoice from a quotation', () => {
    expect(actions(TOOL.setQuotationOutcome, { quotation_id: '553', outcome: 'refused' })).toEqual([
      onFile(ACTION.quotationOutcome),
    ]);
    expect(
      actions(TOOL.createInvoice, {
        company_id: '311',
        products: [{ name: 'x', price: 1, quantity: 1, tax_rate: 20 }],
      }),
    ).toEqual([onFile(ACTION.invoiceCreate)]);
  });

  it('never takes the user, the root, for a company file', () => {
    expect(partsOfAxonaut(TOOL.listTasks, { account: '20417' }, resources)).toHaveProperty(
      'declined',
    );
  });
});
