/**
 * The refusals of the `axonaut` split, branch by branch: unknown tool, account
 * outside the mission, ambiguous or malformed account, missing or malformed
 * arguments, an update that changes nothing. `parts` and `execute` read a call
 * with the same `readCall` (`src/call.ts`). Cases written from Axonaut's
 * OpenAPI file (doc.json, read 2026-11-05).
 */
import { describe, expect, test } from 'vitest';

import { ROOT_UNKNOWN, toolPrefixFor, type Resource } from '@vaubaan/plugin-sdk';

import { readArguments } from '../../src/fields.ts';
import { AXONAUT_TOOL_SPECS } from '../../src/tools.ts';
import { COMPANY_FILE_TYPE, SERVICE_ID, TOOL } from '../../src/identity.ts';
import { ACTION, partsOfAxonaut } from '../../src/index.ts';
import { ACCOUNT, account, otherAccount } from './fixtures.ts';

function denied(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [account],
): string {
  const out = partsOfAxonaut(tool, args, resources);
  return 'declined' in out ? out.declined : `split: ${JSON.stringify(out.parts)}`;
}

describe('the account', () => {
  test('the account is the root, the company file: absent, or named by its own id', () => {
    const onAccount = {
      parts: [{ type: COMPANY_FILE_TYPE, resource: ACCOUNT, action: ACTION.readWork }],
    };
    expect(partsOfAxonaut(TOOL.getTask, { task_id: '1' }, [account])).toEqual(onAccount);
    expect(partsOfAxonaut(TOOL.getTask, { account: ACCOUNT, task_id: '1' }, [account])).toEqual(
      onAccount,
    );
    // Another id is refused, even when a resource carries it: the root alone is the account.
    expect(denied(TOOL.getTask, { account: '777', task_id: '1' }, [account, otherAccount])).toBe(
      "'777' is not a known company-file",
    );
    const foreign: Resource = { service: 'other', ref: '777', displayName: 'Foreign' };
    expect(denied(TOOL.getTask, { account: '777', task_id: '1' }, [account, foreign])).toBe(
      "'777' is not a known company-file",
    );
  });

  test('refuses an unknown root or a malformed account', () => {
    expect(denied(TOOL.listTasks, {}, [])).toBe(ROOT_UNKNOWN);
    expect(denied(TOOL.listTasks, {}, [otherAccount])).toBe(ROOT_UNKNOWN);
    for (const hostile of ['..', '%2e%2e', '4242/..', '04242', '-1', '', 4.2, null, true]) {
      expect(denied(TOOL.listTasks, { account: hostile })).toBe('account: malformed Axonaut id');
    }
    const dotted: Resource = { ...account, ref: '..' };
    expect(denied(TOOL.listTasks, {}, [dotted])).toBe(ROOT_UNKNOWN);
  });

  test('an id given as a JSON number is the same id', () => {
    expect(partsOfAxonaut(TOOL.getCompany, { account: 4242, company_id: 33 }, [account])).toEqual(
      partsOfAxonaut(TOOL.getCompany, { account: '4242', company_id: '33' }, [account]),
    );
    expect(denied(TOOL.getCompany, { account: 4242, company_id: 33 })).toMatch(/^split: /);
  });
});

describe('refusals', () => {
  test('an unknown tool', () => {
    const unknown = `${toolPrefixFor(SERVICE_ID)}send_event`;
    expect(denied(unknown, { company_id: '1' })).toBe(`unknown ${SERVICE_ID} tool '${unknown}'`);
  });

  test('a missing or malformed identifier, never escaped', () => {
    expect(denied(TOOL.getCompany, {})).toBe('company_id: missing');
    for (const hostile of ['..', '.', 'a/b', '%2f', '1 ', '', '01', 'x'.repeat(16), 1.5, -3]) {
      expect(denied(TOOL.getCompany, { company_id: hostile })).toBe(
        'company_id: malformed Axonaut id',
      );
      expect(denied(TOOL.deleteCompany, { company_id: hostile })).toBe(
        'company_id: malformed Axonaut id',
      );
    }
    expect(denied(TOOL.createTask, { title: 't', project_id: '7/..' })).toBe(
      'project_id: malformed Axonaut id',
    );
  });

  test('an outcome outside its values', () => {
    expect(denied(TOOL.setOpportunityOutcome, { opportunity_id: '1', outcome: 'won/..' })).toBe(
      'outcome: expected one of won, lost',
    );
    expect(denied(TOOL.setQuotationOutcome, { quotation_id: '1', outcome: 'won' })).toBe(
      'outcome: expected one of accepted, refused',
    );
  });

  test('an update that changes nothing', () => {
    for (const [tool, args] of [
      [TOOL.updateCompany, { company_id: '1' }],
      [TOOL.updateContact, { contact_id: '1' }],
      [TOOL.updateOpportunity, { opportunity_id: '1' }],
      [TOOL.updateTask, { task_id: '1' }],
      [TOOL.updateTicket, { ticket_id: '1' }],
    ] as const) {
      expect(denied(tool, { ...args })).toMatch(/^nothing to update/);
    }
  });

  test('values outside their kind', () => {
    expect(denied(TOOL.createCompany, { name: 'a\u0000b' })).toBe(
      'name: control characters are not accepted',
    );
    expect(denied(TOOL.createCompany, { name: 'x'.repeat(256) })).toMatch(/^name: expected/);
    expect(denied(TOOL.createContact, { company_id: '1', lastname: 'R', email: 'a@b, c@d' })).toBe(
      'email: expected one e-mail address',
    );
    expect(denied(TOOL.createEvent, { company_id: '1', title: 't', nature: 7 })).toBe(
      'nature: expected one of 1, 2, 3, 4, 5, 6',
    );
    expect(denied(TOOL.updateOpportunity, { opportunity_id: '1', probability: 101 })).toMatch(
      /^probability: expected a number from 0 to 100/,
    );
    expect(denied(TOOL.updateOpportunity, { opportunity_id: '1', amount: Infinity })).toMatch(
      /^amount: expected a number/,
    );
    expect(denied(TOOL.updateTask, { task_id: '1', end_date: '2026-11-25' })).toBe(
      'end_date: expected a date written DD/MM/YYYY',
    );
    expect(
      denied(TOOL.recordPayment, { invoice_id: '1', amount: 1, nature: 2, date: '05/11/2026' }),
    ).toMatch(/^date: expected an ISO 8601 date/);
    expect(denied(TOOL.listCompanies, { page: 0 })).toMatch(/^page: expected an integer/);
    expect(denied(TOOL.listCompanies, { is_customer: 'true' })).toBe(
      'is_customer: expected true or false',
    );
  });

  test('Infinity, -Infinity and NaN are outside the bounds of every numeric field', () => {
    let read = 0;
    for (const spec of AXONAUT_TOOL_SPECS) {
      for (const [name, field] of Object.entries(spec.fields)) {
        for (const value of [Infinity, -Infinity, NaN]) {
          if (field.kind === 'number' || field.kind === 'integer') {
            const out = readArguments({ [name]: field }, [], { [name]: value });
            expect('denied' in out && out.denied, `${spec.name}.${name} ${value}`).toMatch(
              new RegExp(`^${name}: expected (a number|an integer) from`),
            );
            read += 1;
          }
          if (field.kind === 'product-lines') {
            for (const key of ['price', 'quantity', 'tax_rate', 'discount_percent']) {
              const out = readArguments({ [name]: field }, [], {
                [name]: [{ ...line(), [key]: value }],
              });
              expect('denied' in out && out.denied, `${spec.name}.${key} ${value}`).toMatch(
                new RegExp(`^${name}\\[0\\]\\.${key}: expected a number from`),
              );
              read += 1;
            }
          }
        }
      }
    }
    expect(read).toBeGreaterThan(0);
  });

  test('product lines: at least one, each complete, ids by the grammar', () => {
    expect(denied(TOOL.createInvoice, { company_id: '1', products: [] })).toMatch(
      /^products: expected 1 to 200 product lines/,
    );
    expect(
      denied(TOOL.createInvoice, { company_id: '1', products: [{ name: 'x', price: 1 }] }),
    ).toMatch(/^products\[0\]\.quantity/);
    expect(
      denied(TOOL.createQuotation, {
        company_id: '1',
        products: [{ ...line(), product_id: '..' }],
      }),
    ).toBe('products[0].product_id: malformed Axonaut id');
    expect(denied(TOOL.createQuotation, { company_id: '1', products: ['x'] })).toBe(
      'products[0]: expected an object',
    );
  });

  test('an argument the tool does not declare is ignored, never split or sent', () => {
    expect(partsOfAxonaut(TOOL.getCompany, { company_id: '33', iban: 'FR76…' }, [account])).toEqual(
      partsOfAxonaut(TOOL.getCompany, { company_id: '33' }, [account]),
    );
    expect(denied(TOOL.getCompany, { company_id: '33', iban: 'FR76…' })).toMatch(/^split: /);
  });
});

function line() {
  return { name: 'Audit day', price: 900, quantity: 2, tax_rate: 20 };
}
