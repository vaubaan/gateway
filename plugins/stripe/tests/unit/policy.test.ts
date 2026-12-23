/**
 * Decision-path suite of the Stripe plugin, on the parts the gateway decides: an argument that
 * changes the nature of a call adds the stronger action, customer PII is its own part next to
 * `read-billing-history`, an argument the tool does not declare is declined, and every part is
 * on the mode the call names (its rule field), never on a mode it cannot read.
 *
 * Moved from the 5.x decision-path suite (classifier, catalog and `evaluateCall`): the same
 * calls, read on `partsOfStripe`.
 */
import { describe, expect, test } from 'vitest';

import { type Resource } from '@vaubaan/plugin-sdk';

import { stripePlugin } from '../../src/index.ts';
import { ACTION, partsOfStripe } from '../../src/parts.ts';

const TEST = 'acct_1/test';
const LIVE = 'acct_1/live';

const testRes: Resource = {
  service: 'stripe',
  ref: TEST,
  displayName: 'Acme (test)',
  metadata: { account_id: 'acct_1', mode: 'test' },
};
const liveRes: Resource = {
  service: 'stripe',
  ref: LIVE,
  displayName: 'Acme (live)',
  metadata: { account_id: 'acct_1', mode: 'live' },
};
const both: readonly Resource[] = [testRes, liveRes];

type Args = Readonly<Record<string, unknown>>;

/** The actions of the parts of a call, or its refusal. */
function actionsOf(
  tool: string,
  args: Args,
  resources: readonly Resource[] = both,
): readonly string[] | { readonly declined: string } {
  const outcome = partsOfStripe(tool, args, resources);
  if ('declined' in outcome) return { declined: outcome.declined };
  return outcome.parts.map((part) => part.action);
}

/** One realistic call per tool ; `account` is added by the caller. */
const SAMPLES: Readonly<Record<string, Args>> = {
  stripe__list_products: {},
  stripe__list_prices: { product: 'prod_x' },
  stripe__list_customers: {},
  stripe__retrieve_customer: { id: 'cus_x' },
  stripe__list_subscriptions: { customer: 'cus_x' },
  stripe__list_invoices: {},
  stripe__list_charges: {},
  stripe__list_payment_intents: {},
  stripe__get_balance: {},
  stripe__list_events: {},
  stripe__create_product: { name: 'Pro' },
  stripe__update_product: { id: 'prod_x', name: 'Pro+' },
  stripe__create_price: { product: 'prod_x', unit_amount: 100, currency: 'eur' },
  stripe__update_price: { id: 'price_x', active: false },
  stripe__create_coupon: {
    percent_off: 10,
    applies_to: { products: ['prod_x'] },
    redeem_by: 1798761600,
    max_redemptions: 1,
  },
  stripe__create_promotion_code: { coupon: 'co_x' },
  stripe__create_subscription: { customer: 'cus_x', items: [{ price: 'price_x' }] },
  stripe__update_subscription: { id: 'sub_x', metadata: { k: 'v' } },
  stripe__cancel_subscription: { id: 'sub_x' },
  stripe__pause_subscription: { id: 'sub_x', pause_collection: { behavior: 'void' } },
  stripe__create_invoice: { customer: 'cus_x' },
  stripe__finalize_invoice: { id: 'in_x' },
  stripe__void_invoice: { id: 'in_x' },
  stripe__create_refund: { charge: 'ch_x' },
  stripe__create_payout: { amount: 100, currency: 'eur' },
  stripe__delete_customer: { id: 'cus_x' },
  stripe__create_webhook_endpoint: { url: 'https://example.test/hook', enabled_events: ['*'] },
  stripe__list_coupons: {},
  stripe__retrieve_coupon: { id: 'co_x' },
  stripe__list_promotion_codes: { coupon: 'co_x' },
  stripe__list_webhook_endpoints: {},
  stripe__update_coupon: { id: 'co_x', name: 'Noel' },
  stripe__update_promotion_code: { id: 'promo_x', active: false },
  stripe__update_webhook_endpoint: { id: 'we_x', enabled_events: ['invoice.paid'] },
};
const TOOLS = Object.keys(SAMPLES);

const on = (ref: string, tool: string): Args => ({ ...SAMPLES[tool], account: ref });

test('the sample table covers every declared tool', () => {
  expect([...TOOLS].sort()).toEqual(stripePlugin.tools.map((t) => t.name).sort());
});

describe('an argument that changes the nature of the call adds the stronger action (M3)', () => {
  test.each([
    ['cancel_at_period_end: true', { cancel_at_period_end: true }],
    ['cancel_at_period_end as a string', { cancel_at_period_end: 'true' }],
    ['a cancel_at timestamp', { cancel_at: 1893456000 }],
    ['a cancel_at enum', { cancel_at: 'min_period_end' }],
  ])('update_subscription with %s carries subscription-cancel', (_label, extra) => {
    const args = { account: LIVE, id: 'sub_x', ...extra };
    expect(actionsOf('stripe__update_subscription', args)).toEqual([
      ACTION.subscriptionUpdate,
      ACTION.subscriptionCancel,
    ]);
  });

  test('pause_subscription declares no cancellation field : the call is refused outright', () => {
    const args = { account: LIVE, id: 'sub_x', pause_collection: {}, cancel_at_period_end: true };
    expect(actionsOf('stripe__pause_subscription', args)).toEqual({
      declined:
        "cancel_at_period_end: not an argument of 'stripe__pause_subscription' — nothing reads it, so it is not sent.",
    });
  });

  test('a plain update, or one that clears a scheduled cancellation, stays an update', () => {
    for (const extra of [{}, { cancel_at_period_end: false }, { cancel_at: null }]) {
      const args = { account: LIVE, id: 'sub_x', ...extra };
      expect(actionsOf('stripe__update_subscription', args)).toEqual([ACTION.subscriptionUpdate]);
    }
  });

  test('a coupon limited to products is a catalog write and touches no product', () => {
    expect(actionsOf('stripe__create_coupon', on(LIVE, 'stripe__create_coupon'))).toEqual([
      ACTION.catalogWrite,
    ]);
  });

  test('create_invoice with auto_advance carries invoice-finalize', () => {
    for (const auto_advance of [true, 'true', 1]) {
      const args = { account: LIVE, customer: 'cus_x', auto_advance };
      expect(actionsOf('stripe__create_invoice', args)).toContain(ACTION.invoiceFinalize);
    }
    for (const extra of [{}, { auto_advance: false }]) {
      const args = { account: LIVE, customer: 'cus_x', ...extra };
      expect(actionsOf('stripe__create_invoice', args)).toEqual([ACTION.invoiceCreateDraft]);
    }
  });
});

describe('customer PII is its own part, never read under read-billing-history alone (M4)', () => {
  test.each([
    ['stripe__list_invoices', {}],
    ['stripe__list_invoices', { customer: 'cus_x' }],
    ['stripe__list_charges', {}],
    ['stripe__list_payment_intents', {}],
    ['stripe__list_events', {}],
    ['stripe__list_events', { type: 'customer.created' }],
    ['stripe__list_events', { type: 'invoice.*' }],
    ['stripe__list_events', { type: ['payout.paid'] }],
  ])('%s %j returns customer fields : carries read-customer-pii', (tool, extra) => {
    expect(actionsOf(tool, { account: LIVE, ...extra })).toContain(ACTION.readCustomerPii);
  });

  test('reads that carry no customer field stay under their own action', () => {
    expect(actionsOf('stripe__list_subscriptions', { account: LIVE })).not.toContain(
      ACTION.readCustomerPii,
    );
    for (const type of ['payout.paid', 'balance.available', 'product.*', 'price.created']) {
      expect(actionsOf('stripe__list_events', { account: LIVE, type })).not.toContain(
        ACTION.readCustomerPii,
      );
    }
  });

  // A key that is not name-shaped (`expand[]`) is described, never quoted, by the SDK's denial.
  test.each([
    ['expand', 'expand'],
    ['expand[]', 'an argument with a malformed name'],
    ['expand[0]', 'an argument with a malformed name'],
  ])('%s is refused on every tool', (key, label) => {
    for (const tool of TOOLS) {
      const args = { ...on(LIVE, tool), [key]: ['data.customer'] };
      expect(actionsOf(tool, args), tool).toEqual({
        declined: `${label}: not an argument of '${tool}' — nothing reads it, so it is not sent.`,
      });
    }
  });

  test('any argument the tool does not declare is refused', () => {
    for (const [tool, extra] of [
      ['stripe__create_invoice', { collection_method: 'charge_automatically' }],
      ['stripe__create_subscription', { cancel_at: 1893456000 }],
      ['stripe__list_invoices', { created: { gte: 0 } }],
      ['stripe__create_refund', { reverse_transfer: true }],
    ] as const) {
      expect(actionsOf(tool, { ...on(LIVE, tool), ...extra }), tool).toHaveProperty('declined');
    }
  });
});

describe('the mode of a call : resolved from the resource, refused when it cannot be', () => {
  test('every part is on the mode the call names, that mode its rule field', () => {
    for (const [ref, mode] of [
      [TEST, 'test'],
      [LIVE, 'live'],
    ] as const) {
      expect(
        partsOfStripe('stripe__create_refund', on(ref, 'stripe__create_refund'), both),
      ).toEqual({
        parts: [{ type: 'mode', resource: ref, action: ACTION.refundCreate, fields: { mode } }],
      });
    }
  });

  test('a resource with no resolvable mode is refused', () => {
    const noMode: Resource = { service: 'stripe', ref: 'acct_1', displayName: 'Acme' };
    for (const resource of [noMode, { ...noMode, metadata: { mode: 'sandbox' } }]) {
      for (const tool of ['stripe__get_balance', 'stripe__create_refund']) {
        expect(actionsOf(tool, on(resource.ref, tool), [resource])).toEqual({
          declined: "account: cannot determine the test/live mode of 'acct_1'",
        });
      }
    }
  });
});
