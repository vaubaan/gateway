/**
 * The `axonaut` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the user as the root, the company file under it holding every action; the use cases
 * replayed on the demo data under the default limits. A wrong split is a security hole
 * (risk model §7): the cases below are the ones a review asks for.
 */
import { describe, expect, it } from 'vitest';

import {
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertNamesStayInMission,
  assertPartsCoverage,
  assertUseCases,
  demoResources,
  mockFetch,
} from '@vaubaan/plugin-sdk/testing';

import axonautDemo from '../../src/demo.ts';
import axonautPlugin, { ACTION, partsOfAxonaut, TOOL } from '../../src/index.ts';
import { ctx } from './fixtures.ts';

const resources = demoResources(axonautPlugin, axonautDemo);
const actions = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfAxonaut(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts.map((part) => `${part.type}:${part.resource}:${part.action}`);
};
const onFile = (action: string) => `company-file:5150:${action}`;

/** The reason parts declines a call with, and that execute answers it with that reason, sending nothing. */
const declinedBoth = async (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfAxonaut(tool, args, resources);
  if (!('declined' in outcome)) throw new Error(`${tool}: split, expected a decline`);
  const fetch = mockFetch([]);
  const result = await axonautPlugin.execute(ctx(fetch, resources), tool, args);
  expect(fetch.calls, tool).toHaveLength(0);
  expect(result.isError, tool).toBe(true);
  expect((result.content[0] as { text: string }).text, tool).toBe(outcome.declined);
  return outcome.declined;
};

describe('axonaut in SDK 6', () => {
  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(axonautPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(axonautPlugin)).not.toThrow();
    expect(() => assertNamesStayInMission(axonautPlugin)).not.toThrow();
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

  it('declines an outcome outside the values of its record, and execute sends none', async () => {
    expect(
      await declinedBoth(TOOL.setOpportunityOutcome, { opportunity_id: '124', outcome: 'won/..' }),
    ).toBe('outcome: expected one of won, lost');
    expect(
      await declinedBoth(TOOL.setQuotationOutcome, { quotation_id: '553', outcome: 'won' }),
    ).toBe('outcome: expected one of accepted, refused');
  });

  it('declines a value outside its kind before any request', async () => {
    const cases: [string, Record<string, unknown>, RegExp | string][] = [
      [TOOL.createCompany, { name: 'a\u0000b' }, 'name: control characters are not accepted'],
      [TOOL.createCompany, { name: 'x'.repeat(256) }, /^name: expected/],
      [
        TOOL.createContact,
        { company_id: '311', lastname: 'R', email: 'a@example.com, c@example.com' },
        'email: expected one e-mail address',
      ],
      [
        TOOL.createEvent,
        { company_id: '311', title: 't', nature: 7 },
        'nature: expected one of 1, 2, 3, 4, 5, 6',
      ],
      [
        TOOL.updateOpportunity,
        { opportunity_id: '124', probability: 101 },
        /^probability: expected a number from 0 to 100/,
      ],
      [
        TOOL.updateOpportunity,
        { opportunity_id: '124', amount: Infinity },
        /^amount: expected a number/,
      ],
      [
        TOOL.updateTask,
        { task_id: '1', end_date: '2026-11-25' },
        'end_date: expected a date written DD/MM/YYYY',
      ],
      [
        TOOL.recordPayment,
        { invoice_id: '1', amount: 1, nature: 2, date: '05/11/2026' },
        /^date: expected an ISO 8601 date/,
      ],
      [TOOL.listCompanies, { page: 0 }, /^page: expected an integer/],
      [TOOL.listCompanies, { page: 1.5 }, /^page: expected an integer/],
      [TOOL.listCompanies, { is_customer: 'true' }, 'is_customer: expected true or false'],
    ];
    for (const [tool, args, reason] of cases) {
      const declined = await declinedBoth(tool, args);
      if (typeof reason === 'string') expect(declined, tool).toBe(reason);
      else expect(declined, tool).toMatch(reason);
    }
  });
});
