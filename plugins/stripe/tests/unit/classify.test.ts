/**
 * Security suite of the Stripe classifier — `classifyStripe(tool, args, resources)`.
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/stripe.md.
 *
 * Each test pins down :
 *   - the slice(s) emitted for a given (tool, args) call,
 *   - the mode (test/live) propagation from the resource into every slice,
 *   - the customer-PII overlay on customer reads (research Q3),
 *   - the webhook-endpoint + secret dual emission on create (research Q8),
 *   - the subscription-create + payment-intent worst-case (research §4.3),
 *   - the refund hierarchy slice path (research §5.7),
 *   - the denials (unknown tool, no Stripe resource).
 */
import { describe, expect, test } from 'vitest';

import { serializeSlice, type Resource } from '@vaubaan/plugin-sdk';

import { classifyStripe } from './naming-mode.ts';

const liveResource: Resource = {
  service: 'stripe',
  ref: 'acct_live',
  displayName: 'acct_live',
  env: 'live',
  metadata: { mode: 'live' },
};

const testResource: Resource = {
  service: 'stripe',
  ref: 'acct_test',
  displayName: 'acct_test',
  env: 'test',
  metadata: { mode: 'test' },
};

function classify(
  tool: string,
  args: Record<string, unknown> = {},
  resources: readonly Resource[] = [liveResource],
): string[] {
  const result = classifyStripe(tool, args, resources);
  if ('denied' in result) {
    throw new Error(`unexpected denial: ${result.denied}`);
  }
  return result.slices.map((s) => serializeSlice(s));
}

describe('classifyStripe — reads (catalog)', () => {
  test('list_products → product[*].R', () => {
    expect(classify('stripe__list_products')).toEqual([
      'stripe.account[acct_live].mode[live].product[*].R',
    ]);
  });

  test('list_prices(product=prod_x) → product[prod_x].price[*].R', () => {
    expect(classify('stripe__list_prices', { product: 'prod_x' })).toEqual([
      'stripe.account[acct_live].mode[live].product[prod_x].price[*].R',
    ]);
  });
});

describe('classifyStripe — reads (customers + PII overlay, research Q3)', () => {
  test('list_customers emits both customer[*].R AND customer[*].pii.R', () => {
    const sl = classify('stripe__list_customers');
    expect(sl).toContain('stripe.account[acct_live].mode[live].customer[*].R');
    expect(sl).toContain('stripe.account[acct_live].mode[live].customer[*].pii.R');
  });

  test('retrieve_customer(id=cus_x) emits both customer[cus_x].R AND customer[cus_x].pii.R', () => {
    const sl = classify('stripe__retrieve_customer', { id: 'cus_x' });
    expect(sl).toContain('stripe.account[acct_live].mode[live].customer[cus_x].R');
    expect(sl).toContain('stripe.account[acct_live].mode[live].customer[cus_x].pii.R');
  });
});

describe('classifyStripe — reads (billing history)', () => {
  test('list_subscriptions(customer=cus_x) → customer[cus_x].subscription[*].R', () => {
    expect(classify('stripe__list_subscriptions', { customer: 'cus_x' })).toEqual([
      'stripe.account[acct_live].mode[live].customer[cus_x].subscription[*].R',
    ]);
  });

  test('list_invoices(customer=cus_x) → customer[cus_x].invoice[*].R + the PII overlay', () => {
    expect(classify('stripe__list_invoices', { customer: 'cus_x' })).toEqual([
      'stripe.account[acct_live].mode[live].customer[cus_x].invoice[*].R',
      'stripe.account[acct_live].mode[live].customer[cus_x].pii.R',
    ]);
  });

  test('list_charges → payment-intent[*].charge[*].R + the PII overlay', () => {
    expect(classify('stripe__list_charges')).toEqual([
      'stripe.account[acct_live].mode[live].payment-intent[*].charge[*].R',
      'stripe.account[acct_live].mode[live].customer[*].pii.R',
    ]);
    expect(classify('stripe__list_charges', { customer: 'cus_x', payment_intent: 'pi_x' })).toEqual(
      [
        'stripe.account[acct_live].mode[live].payment-intent[pi_x].charge[*].R',
        'stripe.account[acct_live].mode[live].customer[cus_x].pii.R',
      ],
    );
  });

  test('list_payment_intents → payment-intent[*].R + the PII overlay', () => {
    expect(classify('stripe__list_payment_intents')).toEqual([
      'stripe.account[acct_live].mode[live].payment-intent[*].R',
      'stripe.account[acct_live].mode[live].customer[*].pii.R',
    ]);
  });
});

describe('classifyStripe — reads (monitoring)', () => {
  test('get_balance → balance.R singleton', () => {
    expect(classify('stripe__get_balance')).toEqual([
      'stripe.account[acct_live].mode[live].balance.R',
    ]);
  });

  test('list_events emits event[*].R, balance-transaction[*].R and the PII overlay', () => {
    expect(classify('stripe__list_events')).toEqual([
      'stripe.account[acct_live].mode[live].event[*].R',
      'stripe.account[acct_live].mode[live].balance-transaction[*].R',
      'stripe.account[acct_live].mode[live].customer[*].pii.R',
    ]);
  });

  test('list_events filtered on a family without customer payload drops the overlay', () => {
    for (const type of ['payout.paid', 'payout.*', 'balance.available', 'price.updated']) {
      expect(classify('stripe__list_events', { type })).toEqual([
        'stripe.account[acct_live].mode[live].event[*].R',
        'stripe.account[acct_live].mode[live].balance-transaction[*].R',
      ]);
    }
  });

  test('any other type filter keeps the overlay (fail closed)', () => {
    for (const type of ['customer.created', 'charge.*', '*', 'payout', 'payout.paid,charge.*', 7]) {
      expect(classify('stripe__list_events', { type })).toContain(
        'stripe.account[acct_live].mode[live].customer[*].pii.R',
      );
    }
  });
});

describe('classifyStripe — writes (catalog)', () => {
  test('create_product → product.W (no ident)', () => {
    expect(classify('stripe__create_product')).toEqual([
      'stripe.account[acct_live].mode[live].product.W',
    ]);
  });

  test('update_product(id=prod_x) → product[prod_x].W', () => {
    expect(classify('stripe__update_product', { id: 'prod_x' })).toEqual([
      'stripe.account[acct_live].mode[live].product[prod_x].W',
    ]);
  });

  test('create_price(product=prod_x) → product[prod_x].price.W', () => {
    expect(classify('stripe__create_price', { product: 'prod_x' })).toEqual([
      'stripe.account[acct_live].mode[live].product[prod_x].price.W',
    ]);
  });

  test('update_price(id=price_x) → product[*].price[price_x].W', () => {
    expect(classify('stripe__update_price', { id: 'price_x' })).toEqual([
      'stripe.account[acct_live].mode[live].product[*].price[price_x].W',
    ]);
  });

  test('create_coupon → coupon.W', () => {
    expect(classify('stripe__create_coupon')).toEqual([
      'stripe.account[acct_live].mode[live].coupon.W',
    ]);
  });

  test('create_promotion_code(coupon=coup_x) → coupon[coup_x].promotion-code.W', () => {
    expect(classify('stripe__create_promotion_code', { coupon: 'coup_x' })).toEqual([
      'stripe.account[acct_live].mode[live].coupon[coup_x].promotion-code.W',
    ]);
  });
});

describe('classifyStripe — writes (subscriptions)', () => {
  test('create_subscription emits BOTH subscription.W AND payment-intent.W (worst-case)', () => {
    const sl = classify('stripe__create_subscription', { customer: 'cus_x' });
    expect(sl).toContain('stripe.account[acct_live].mode[live].customer[cus_x].subscription.W');
    expect(sl).toContain('stripe.account[acct_live].mode[live].payment-intent.W');
  });

  test('update_subscription(id=sub_x) → customer[*].subscription[sub_x].W', () => {
    expect(classify('stripe__update_subscription', { id: 'sub_x' })).toEqual([
      'stripe.account[acct_live].mode[live].customer[*].subscription[sub_x].W',
    ]);
  });

  test('cancel_subscription(id=sub_x) → customer[*].subscription[sub_x].cancel.W', () => {
    expect(classify('stripe__cancel_subscription', { id: 'sub_x' })).toEqual([
      'stripe.account[acct_live].mode[live].customer[*].subscription[sub_x].cancel.W',
    ]);
  });

  test('pause_subscription → subscription update path (not cancel)', () => {
    // Pause maps to the subscription-update risk.
    expect(classify('stripe__pause_subscription', { id: 'sub_x' })).toEqual([
      'stripe.account[acct_live].mode[live].customer[*].subscription[sub_x].W',
    ]);
  });

  test('update_subscription scheduling a cancellation also emits cancel.W', () => {
    const updateAndCancel = [
      'stripe.account[acct_live].mode[live].customer[*].subscription[sub_x].W',
      'stripe.account[acct_live].mode[live].customer[*].subscription[sub_x].cancel.W',
    ];
    for (const extra of [
      { cancel_at_period_end: true },
      { cancel_at_period_end: 'false' },
      { cancel_at_period_end: 0 },
      { cancel_at: 1893456000 },
      { cancel_at: 'max_period_end' },
      { cancel_at_period_end: false, cancel_at: 1893456000 },
    ]) {
      expect(classify('stripe__update_subscription', { id: 'sub_x', ...extra })).toEqual(
        updateAndCancel,
      );
    }
  });

  test('update_subscription clearing a scheduled cancellation stays an update', () => {
    for (const extra of [{ cancel_at_period_end: false }, { cancel_at: '' }, { cancel_at: null }]) {
      expect(classify('stripe__update_subscription', { id: 'sub_x', ...extra })).toEqual([
        'stripe.account[acct_live].mode[live].customer[*].subscription[sub_x].W',
      ]);
    }
  });
});

describe('classifyStripe — writes (invoices)', () => {
  test('create_invoice(customer=cus_x) → customer[cus_x].invoice.W', () => {
    expect(classify('stripe__create_invoice', { customer: 'cus_x' })).toEqual([
      'stripe.account[acct_live].mode[live].customer[cus_x].invoice.W',
    ]);
  });

  test('create_invoice with auto_advance also emits invoice[*].finalize.W', () => {
    for (const auto_advance of [true, 'true', 'false', 1, 0]) {
      expect(classify('stripe__create_invoice', { customer: 'cus_x', auto_advance })).toEqual([
        'stripe.account[acct_live].mode[live].customer[cus_x].invoice.W',
        'stripe.account[acct_live].mode[live].customer[cus_x].invoice[*].finalize.W',
      ]);
    }
    for (const auto_advance of [false, null, undefined]) {
      expect(classify('stripe__create_invoice', { customer: 'cus_x', auto_advance })).toEqual([
        'stripe.account[acct_live].mode[live].customer[cus_x].invoice.W',
      ]);
    }
  });

  test('finalize_invoice(id=inv_x) → invoice[inv_x].finalize.W', () => {
    expect(classify('stripe__finalize_invoice', { id: 'inv_x' })).toEqual([
      'stripe.account[acct_live].mode[live].customer[*].invoice[inv_x].finalize.W',
    ]);
  });

  test('void_invoice(id=inv_x) → invoice[inv_x].void.W (distinct from finalize)', () => {
    expect(classify('stripe__void_invoice', { id: 'inv_x' })).toEqual([
      'stripe.account[acct_live].mode[live].customer[*].invoice[inv_x].void.W',
    ]);
  });
});

describe('classifyStripe — writes (refund — cardinal)', () => {
  test('create_refund(charge=ch_x) → payment-intent[*].charge[ch_x].refund.W', () => {
    expect(classify('stripe__create_refund', { charge: 'ch_x' })).toEqual([
      'stripe.account[acct_live].mode[live].payment-intent[*].charge[ch_x].refund.W',
    ]);
  });

  test('create_refund(payment_intent=pi_x) → payment-intent[pi_x].charge[*].refund.W', () => {
    expect(classify('stripe__create_refund', { payment_intent: 'pi_x' })).toEqual([
      'stripe.account[acct_live].mode[live].payment-intent[pi_x].charge[*].refund.W',
    ]);
  });

  test('create_refund(both charge AND payment_intent) → uses both as idents', () => {
    expect(classify('stripe__create_refund', { charge: 'ch_x', payment_intent: 'pi_x' })).toEqual([
      'stripe.account[acct_live].mode[live].payment-intent[pi_x].charge[ch_x].refund.W',
    ]);
  });
});

describe('classifyStripe — writes (webhook endpoint + secret mint, research Q8)', () => {
  test('create_webhook_endpoint emits BOTH webhook-endpoint.W AND webhook-endpoint[*].secret.W', () => {
    const sl = classify('stripe__create_webhook_endpoint');
    expect(sl).toContain('stripe.account[acct_live].mode[live].webhook-endpoint.W');
    expect(sl).toContain('stripe.account[acct_live].mode[live].webhook-endpoint[*].secret.W');
  });
});

describe('classifyStripe — mode propagation (test vs live)', () => {
  test('live resource produces mode[live] in slices', () => {
    expect(classify('stripe__get_balance', {}, [liveResource])).toEqual([
      'stripe.account[acct_live].mode[live].balance.R',
    ]);
  });

  test('test resource produces mode[test] in slices', () => {
    expect(classify('stripe__get_balance', {}, [testResource])).toEqual([
      'stripe.account[acct_test].mode[test].balance.R',
    ]);
  });

  const mismatch = {
    denied: "account: 'acct_live' is a live-mode resource but its service label is not 'live'",
  };

  test('a resource without env label is refused, never a mode[*] slice', () => {
    const { env: _env, ...noEnv } = liveResource;
    expect(classifyStripe('stripe__get_balance', {}, [noEnv])).toEqual(mismatch);
    expect(classifyStripe('stripe__get_balance', {}, [{ ...liveResource, env: null }])).toEqual(
      mismatch,
    );
  });

  test('a resource whose label is not its mode is refused', () => {
    for (const env of ['production', 'test']) {
      expect(classifyStripe('stripe__get_balance', {}, [{ ...liveResource, env }])).toEqual(
        mismatch,
      );
    }
  });

  test('a resource whose mode cannot be read is refused ; the label alone is not a mode', () => {
    const noMode: Resource = { ...liveResource, metadata: {} };
    expect(classifyStripe('stripe__create_refund', { charge: 'ch_x' }, [noMode])).toEqual({
      denied: "account: cannot determine the test/live mode of 'acct_live'",
    });
  });
});

describe('classifyStripe — arguments', () => {
  test('an argument the tool does not declare refuses the call', () => {
    expect(
      classifyStripe('stripe__list_invoices', { expand: ['data.customer'] }, [liveResource]),
    ).toEqual({
      denied:
        "expand: not an argument of 'stripe__list_invoices' — nothing classifies it, so it is not sent.",
    });
    expect(
      classifyStripe('stripe__create_invoice', { customer: 'cus_x', collection_method: 'x' }, [
        liveResource,
      ]),
    ).toEqual({
      denied:
        "collection_method: not an argument of 'stripe__create_invoice' — nothing classifies it, so it is not sent.",
    });
  });

  test('an identifier made of dots only is refused (it would collapse the URL path)', () => {
    for (const id of ['.', '..', '...']) {
      expect(classifyStripe('stripe__update_subscription', { id }, [liveResource])).toEqual({
        denied: 'id: malformed identifier',
      });
      expect(classifyStripe('stripe__finalize_invoice', { id }, [liveResource])).toEqual({
        denied: 'id: malformed identifier',
      });
    }
  });
});

const MISSING_MODE =
  "account: argument missing; name the mode with account. The mission's catalog (GET /mcp/catalog) lists the ones you can name.";

describe('classifyStripe — denials', () => {
  test('unknown tool → denied', () => {
    const result = classifyStripe('stripe__bogus', {}, [liveResource]);
    expect(result).toEqual({ denied: "unknown stripe tool 'stripe__bogus'." });
  });

  test('no Stripe resource in the mission → denied, naming nothing', () => {
    const result = classifyStripe('stripe__get_balance', {}, []);
    expect(result).toEqual({ denied: MISSING_MODE });
  });

  test('non-stripe resources are ignored (resource picker)', () => {
    const other: Resource = { ...liveResource, service: 'gmail' };
    const result = classifyStripe('stripe__get_balance', {}, [other]);
    expect(result).toEqual({ denied: MISSING_MODE });
  });
});

describe('classifyStripe — confirm/transfer/connect tools fall through to denied', () => {
  // The classifier knows the declared tools only ; anything else is denied.
  // Fail-loud by design — adding a new tool requires (1) a classifier case
  // and (2) a catalog risk entry.
  for (const tool of [
    'stripe__confirm_payment_intent',
    'stripe__create_transfer',
    'stripe__create_account', // Connect
  ]) {
    test(`'${tool}' is denied at the classifier (fail-loud)`, () => {
      const result = classifyStripe(tool, {}, [liveResource]);
      expect(result).toEqual({ denied: `unknown stripe tool '${tool}'.` });
    });
  }
});

describe('classifyStripe — money-out and irreversible tools carry their own slice', () => {
  test('create_payout → payout.W', () => {
    expect(classify('stripe__create_payout')).toEqual([
      'stripe.account[acct_live].mode[live].payout.W',
    ]);
  });

  test('delete_customer(id=cus_x) → customer[cus_x].delete.W', () => {
    expect(classify('stripe__delete_customer', { id: 'cus_x' })).toEqual([
      'stripe.account[acct_live].mode[live].customer[cus_x].delete.W',
    ]);
  });

  test('delete_customer without id is denied, never a customer[*] delete', () => {
    const result = classifyStripe('stripe__delete_customer', {}, [liveResource]);
    expect(result).toEqual({ denied: 'id: missing' });
  });
});

describe('classifyStripe — coupons, promotion codes, tax-inclusive prices, webhook updates', () => {
  const root = 'stripe.account[acct_live].mode[live]';

  test('list_coupons → coupon[*].R ; retrieve_coupon → coupon[id].R', () => {
    expect(classify('stripe__list_coupons')).toEqual([`${root}.coupon[*].R`]);
    expect(classify('stripe__retrieve_coupon', { id: 'SUMMER-25' })).toEqual([
      `${root}.coupon[SUMMER-25].R`,
    ]);
  });

  test('list_promotion_codes names its coupon, or the glob', () => {
    expect(classify('stripe__list_promotion_codes', { coupon: 'co_x', code: 'NOEL' })).toEqual([
      `${root}.coupon[co_x].promotion-code[*].R`,
    ]);
    expect(classify('stripe__list_promotion_codes')).toEqual([
      `${root}.coupon[*].promotion-code[*].R`,
    ]);
  });

  test('update_coupon → coupon[id].W ; update_promotion_code → coupon[*].promotion-code[id].W', () => {
    expect(classify('stripe__update_coupon', { id: 'co_x', name: 'Noël' })).toEqual([
      `${root}.coupon[co_x].W`,
    ]);
    expect(classify('stripe__update_promotion_code', { id: 'promo_x', active: false })).toEqual([
      `${root}.coupon[*].promotion-code[promo_x].W`,
    ]);
  });

  test('create_coupon limited to products, a date and a count stays one coupon write', () => {
    expect(
      classify('stripe__create_coupon', {
        percent_off: 100,
        applies_to: { products: ['prod_a'] },
        redeem_by: 1798761600,
        max_redemptions: 1,
      }),
    ).toEqual([`${root}.coupon.W`]);
  });

  test('a coupon restriction Stripe would not read as products, or a count below one, is refused', () => {
    const denial = (args: Record<string, unknown>) =>
      classifyStripe('stripe__create_coupon', { percent_off: 10, ...args }, [liveResource]);
    expect(denial({ applies_to: { products: [] } })).toEqual({
      denied: 'applies_to: expected { products: [<product id>, …] } with at least one product',
    });
    expect(denial({ applies_to: ['prod_a'] })).toHaveProperty('denied');
    expect(denial({ applies_to: { products: ['prod_a'], other: 1 } })).toHaveProperty('denied');
    expect(denial({ applies_to: { products: ['a/b'] } })).toEqual({
      denied: 'applies_to.products: malformed product id',
    });
    expect(denial({ max_redemptions: 0 })).toEqual({
      denied: 'max_redemptions: expected a whole number above zero',
    });
    expect(denial({ redeem_by: '2027-01-01' })).toHaveProperty('denied');
    expect(denial({ duration_in_months: -1 })).toHaveProperty('denied');
  });

  test('create_price with a tax behavior and a lookup key stays one catalog write', () => {
    expect(
      classify('stripe__create_price', {
        product: 'prod_x',
        tax_behavior: 'inclusive',
        lookup_key: 'masterclass',
      }),
    ).toEqual([`${root}.product[prod_x].price.W`]);
  });

  test('transfer_lookup_key also writes the price that loses the key', () => {
    expect(
      classify('stripe__create_price', {
        product: 'prod_x',
        lookup_key: 'masterclass',
        transfer_lookup_key: true,
      }),
    ).toEqual([`${root}.product[prod_x].price.W`, `${root}.product[*].price[*].W`]);
    expect(
      classify('stripe__create_price', { product: 'prod_x', transfer_lookup_key: false }),
    ).toEqual([`${root}.product[prod_x].price.W`]);
  });

  test('a tax behavior Stripe does not know, or an oversized lookup key, is refused', () => {
    expect(
      classifyStripe('stripe__create_price', { product: 'prod_x', tax_behavior: 'ttc' }, [
        liveResource,
      ]),
    ).toEqual({ denied: 'tax_behavior: expected inclusive, exclusive or unspecified' });
    expect(
      classifyStripe('stripe__create_price', { product: 'prod_x', lookup_key: 'k'.repeat(201) }, [
        liveResource,
      ]),
    ).toHaveProperty('denied');
  });

  test('list_webhook_endpoints reads ; update_webhook_endpoint writes and mints no secret', () => {
    expect(classify('stripe__list_webhook_endpoints')).toEqual([`${root}.webhook-endpoint[*].R`]);
    expect(
      classify('stripe__update_webhook_endpoint', {
        id: 'we_x',
        enabled_events: ['checkout.session.completed'],
      }),
    ).toEqual([`${root}.webhook-endpoint[we_x].W`]);
  });

  test('an update without its id is refused', () => {
    for (const tool of [
      'stripe__update_coupon',
      'stripe__update_promotion_code',
      'stripe__update_webhook_endpoint',
      'stripe__retrieve_coupon',
    ]) {
      expect(classifyStripe(tool, {}, [liveResource]), tool).toEqual({ denied: 'id: missing' });
    }
  });
});
