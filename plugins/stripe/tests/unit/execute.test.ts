/**
 * Unit tests for `stripePlugin.execute` — the Stripe REST v1 dispatcher.
 *
 * Tests verify URL routing, HTTP method, headers, and the critical
 * `application/x-www-form-urlencoded` encoding for POST/DELETE bodies.
 * Key selection per mode and resource resolution are in `plugin.test.ts`.
 */
import { describe, expect, test } from 'vitest';

import {
  UpstreamAuthError,
  UpstreamProtocolError,
  type ExecuteContext,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  mockFetch,
  type MockFetch,
  type RecordedCall,
  refusalText,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import { namingMode, stripePlugin } from './naming-mode.ts';
import underTest from '../../src/index.ts';

const TOKEN = 'sk_test_abc123';

const testResource: Resource = {
  service: 'stripe',
  ref: 'acct_1/test',
  env: 'test',
  displayName: 'Acme (test)',
  metadata: { account_id: 'acct_1', mode: 'test' },
};

function ctx(fetch: MockFetch): ExecuteContext {
  return executeContextOf(underTest, {
    credential: { kind: 'api-key', fields: { test_key: TOKEN }, metadata: {} },
    fetch,
    resources: [testResource],
  });
}

/** Run one tool against a Stripe that answers `payload` to anything ; return the request sent. */
async function requestOf(
  tool: string,
  args: Record<string, unknown>,
  payload: unknown,
): Promise<RecordedCall> {
  const fetch = mockFetch([{ url: () => true, body: payload }]);
  const result = await stripePlugin.execute(ctx(fetch), tool, args);
  expect(result.isError).toBeUndefined();
  expect(fetch.calls).toHaveLength(1);
  return fetch.calls[0]!;
}

describe('execute — GET routing', () => {
  test('list_products → GET /v1/products with query params', async () => {
    const call = await requestOf('stripe__list_products', { limit: 10 }, { data: [] });
    expect(call.url).toBe('https://api.stripe.com/v1/products?limit=10');
    expect(call.method).toBe('GET');
    expect(call.headers.authorization).toBe(`Bearer ${TOKEN}`);
  });

  test('list_products with no args → GET /v1/products (no query string)', async () => {
    const call = await requestOf('stripe__list_products', {}, { data: [] });
    expect(call.url).toBe('https://api.stripe.com/v1/products');
  });

  test('retrieve_customer → GET /v1/customers/:id', async () => {
    const call = await requestOf('stripe__retrieve_customer', { id: 'cus_123' }, { id: 'cus_123' });
    expect(call.url).toBe('https://api.stripe.com/v1/customers/cus_123');
    expect(call.method).toBe('GET');
  });

  test('get_balance → GET /v1/balance (no args forwarded)', async () => {
    const call = await requestOf(
      'stripe__get_balance',
      {},
      { available: [{ amount: 1000, currency: 'usd' }] },
    );
    expect(call.url).toBe('https://api.stripe.com/v1/balance');
  });

  test('list_events with type filter → GET /v1/events?type=charge.succeeded', async () => {
    const call = await requestOf(
      'stripe__list_events',
      { type: 'charge.succeeded', limit: 5 },
      { data: [] },
    );
    expect(call.url).toContain('/v1/events?');
    expect(call.url).toContain('type=charge.succeeded');
    expect(call.url).toContain('limit=5');
  });

  test('the tool result carries the Stripe payload as JSON text', async () => {
    const fetch = mockFetch([{ url: () => true, body: { data: [{ id: 'prod_1' }] } }]);
    const result = await stripePlugin.execute(ctx(fetch), 'stripe__list_products', { limit: 5 });
    const first = result.content[0] as { type: string; text: string };
    expect(JSON.parse(first.text)).toEqual({ data: [{ id: 'prod_1' }] });
  });
});

describe('execute — POST form-encoding', () => {
  test('create_product → POST /v1/products with form-encoded body', async () => {
    const call = await requestOf(
      'stripe__create_product',
      { name: 'Pro Plan', description: 'The pro plan', active: true },
      { id: 'prod_new' },
    );
    expect(call.url).toBe('https://api.stripe.com/v1/products');
    expect(call.method).toBe('POST');
    expect(call.headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(call.body).toContain('name=Pro%20Plan');
    expect(call.body).toContain('description=The%20pro%20plan');
    expect(call.body).toContain('active=true');
  });

  test('update_product → POST /v1/products/:id (id stripped from body)', async () => {
    const call = await requestOf(
      'stripe__update_product',
      { id: 'prod_x', name: 'Updated' },
      { id: 'prod_x' },
    );
    expect(call.url).toBe('https://api.stripe.com/v1/products/prod_x');
    expect(call.body).toContain('name=Updated');
    // id should NOT be in the body — it's in the URL.
    expect(call.body).not.toContain('id=prod_x');
  });

  test('create_subscription → POST /v1/subscriptions with nested items form-encoded', async () => {
    const call = await requestOf(
      'stripe__create_subscription',
      { customer: 'cus_123', items: [{ price: 'price_pro', quantity: 2 }] },
      { id: 'sub_new' },
    );
    expect(call.url).toBe('https://api.stripe.com/v1/subscriptions');
    expect(call.method).toBe('POST');
    expect(call.body).toContain('customer=cus_123');
    // Stripe bracket notation for nested arrays.
    expect(call.body).toContain('items%5B0%5D%5Bprice%5D=price_pro');
    expect(call.body).toContain('items%5B0%5D%5Bquantity%5D=2');
  });

  test('create_refund → POST /v1/refunds', async () => {
    const call = await requestOf(
      'stripe__create_refund',
      { charge: 'ch_abc', amount: 500 },
      { id: 're_new' },
    );
    expect(call.url).toBe('https://api.stripe.com/v1/refunds');
    expect(call.method).toBe('POST');
    expect(call.body).toContain('charge=ch_abc');
    expect(call.body).toContain('amount=500');
  });

  test('finalize_invoice → POST /v1/invoices/:id/finalize', async () => {
    const call = await requestOf(
      'stripe__finalize_invoice',
      { id: 'in_123' },
      { id: 'in_123', status: 'open' },
    );
    expect(call.url).toBe('https://api.stripe.com/v1/invoices/in_123/finalize');
    expect(call.method).toBe('POST');
  });

  test('void_invoice → POST /v1/invoices/:id/void', async () => {
    const call = await requestOf(
      'stripe__void_invoice',
      { id: 'in_123' },
      { id: 'in_123', status: 'void' },
    );
    expect(call.url).toBe('https://api.stripe.com/v1/invoices/in_123/void');
  });

  test('create_webhook_endpoint → POST /v1/webhook_endpoints', async () => {
    const call = await requestOf(
      'stripe__create_webhook_endpoint',
      { url: 'https://example.com/hook', enabled_events: ['charge.succeeded'] },
      { id: 'we_new', secret: 'whsec_test' },
    );
    expect(call.url).toBe('https://api.stripe.com/v1/webhook_endpoints');
    expect(call.method).toBe('POST');
    expect(call.body).toContain('url=https%3A%2F%2Fexample.com%2Fhook');
    expect(call.body).toContain('enabled_events%5B0%5D=charge.succeeded');
  });

  test('pause_subscription → POST /v1/subscriptions/:id with pause_collection', async () => {
    const call = await requestOf(
      'stripe__pause_subscription',
      { id: 'sub_x', pause_collection: { behavior: 'void' } },
      { id: 'sub_x' },
    );
    expect(call.url).toBe('https://api.stripe.com/v1/subscriptions/sub_x');
    expect(call.method).toBe('POST');
    expect(call.body).toContain('pause_collection%5Bbehavior%5D=void');
  });
});

describe('execute — only declared arguments reach Stripe', () => {
  /** The refusal the split gives the same call : `execute` declines with that sentence. */
  const undeclared = (key: string, tool: string): string =>
    `${key}: not an argument of '${tool}' — nothing classifies it, so it is not sent.`;

  test('an undeclared argument of a GET is declined with the split sentence, nothing sent', async () => {
    const fetch = mockFetch([]);
    const args = { customer: 'cus_1', expand: ['data.customer'] };
    expect(await refusalText(stripePlugin.execute(ctx(fetch), 'stripe__list_invoices', args))).toBe(
      undeclared('expand', 'stripe__list_invoices'),
    );
    expect(
      underTest.parts('stripe__list_invoices', namingMode(args, [testResource]), [testResource]),
    ).toEqual({
      declined: undeclared('expand', 'stripe__list_invoices'),
    });
    expect(fetch.calls).toHaveLength(0);
  });

  test('an undeclared argument of a POST is declined, nothing sent', async () => {
    const fetch = mockFetch([]);
    const args = { charge: 'ch_abc', reverse_transfer: true };
    expect(await refusalText(stripePlugin.execute(ctx(fetch), 'stripe__create_refund', args))).toBe(
      undeclared('reverse_transfer', 'stripe__create_refund'),
    );
    expect(fetch.calls).toHaveLength(0);
  });

  test('create_invoice states the draft explicitly', async () => {
    const draft = await requestOf(
      'stripe__create_invoice',
      { customer: 'cus_1' },
      { id: 'in_new' },
    );
    expect(draft.body).toBe('auto_advance=false&customer=cus_1');
    const advancing = await requestOf(
      'stripe__create_invoice',
      { customer: 'cus_1', auto_advance: true },
      { id: 'in_new' },
    );
    expect(advancing.body).toBe('auto_advance=true&customer=cus_1');
  });

  test('update_subscription forwards the declared cancellation fields, the id to the path', async () => {
    const call = await requestOf(
      'stripe__update_subscription',
      { id: 'sub_x', cancel_at_period_end: true },
      { id: 'sub_x' },
    );
    expect(call.url).toBe('https://api.stripe.com/v1/subscriptions/sub_x');
    expect(call.body).toBe('cancel_at_period_end=true');
  });

  test('pause_subscription cannot carry a cancellation', async () => {
    const fetch = mockFetch([]);
    const args = {
      id: 'sub_x',
      pause_collection: { behavior: 'void' },
      cancel_at_period_end: true,
    };
    expect(
      await refusalText(stripePlugin.execute(ctx(fetch), 'stripe__pause_subscription', args)),
    ).toBe(undeclared('cancel_at_period_end', 'stripe__pause_subscription'));
    expect(fetch.calls).toHaveLength(0);
  });

  test('a path id that is missing or made of dots never becomes a collection endpoint', async () => {
    for (const id of [undefined, '', '.', '..', 42]) {
      const fetch = mockFetch([]);
      expect(
        await refusalText(stripePlugin.execute(ctx(fetch), 'stripe__update_subscription', { id })),
      ).toMatch('stripe: id: missing or malformed');
      expect(fetch.calls).toHaveLength(0);
    }
  });
});

describe('execute — DELETE routing', () => {
  test('cancel_subscription → DELETE /v1/subscriptions/:id', async () => {
    const call = await requestOf(
      'stripe__cancel_subscription',
      { id: 'sub_123' },
      { id: 'sub_123', status: 'canceled' },
    );
    expect(call.url).toBe('https://api.stripe.com/v1/subscriptions/sub_123');
    expect(call.method).toBe('DELETE');
    expect(call.headers['content-type']).toBe('application/x-www-form-urlencoded');
  });
});

describe('execute — error handling', () => {
  test('surfaces HTTP errors from Stripe API ; a 401 is an UpstreamAuthError', async () => {
    const fetch = mockFetch([
      { url: () => true, status: 401, body: { error: { message: 'Invalid API Key' } } },
    ]);
    const run = stripePlugin.execute(ctx(fetch), 'stripe__list_products', {});
    await expect(run).rejects.toThrow(/401/);
    await expect(run).rejects.toBeInstanceOf(UpstreamAuthError);
  });

  test('an answer that is not JSON is an UpstreamProtocolError : Stripe always answers JSON', async () => {
    const fetch = mockFetch([{ url: () => true, body: '<html>maintenance</html>' }]);
    const run = stripePlugin.execute(ctx(fetch), 'stripe__list_products', {});
    await expect(run).rejects.toBeInstanceOf(UpstreamProtocolError);
    await expect(run).rejects.toThrow(
      'GET https://api.stripe.com/v1/products: the answer is not JSON',
    );
  });

  test('an empty answer reads as an empty object', async () => {
    const fetch = mockFetch([{ url: () => true, status: 200, body: '' }]);
    const result = await stripePlugin.execute(ctx(fetch), 'stripe__delete_customer', {
      id: 'cus_1',
    });
    expect(result).toEqual({ content: [{ type: 'text', text: '{}' }] });
  });

  test('an unknown tool is an error result and sends nothing', async () => {
    const fetch = mockFetch([]);
    const result = await stripePlugin.execute(ctx(fetch), 'stripe__unknown_tool', {});
    expect(result.isError).toBe(true);
    expect(result.content[0]).toEqual({
      type: 'text',
      text: "unknown tool 'stripe__unknown_tool'",
    });
    expect(fetch.calls).toHaveLength(0);
  });
});

describe('execute — coupons, promotion codes, tax-inclusive prices, webhook endpoints', () => {
  test('list_coupons and retrieve_coupon ask Stripe for applies_to, left out unless expanded', async () => {
    expect((await requestOf('stripe__list_coupons', { limit: 3 }, { data: [] })).url).toBe(
      'https://api.stripe.com/v1/coupons?expand%5B%5D=data.applies_to&limit=3',
    );
    const one = await requestOf('stripe__retrieve_coupon', { id: 'SUMMER-25' }, { id: 'x' });
    expect(one.url).toBe('https://api.stripe.com/v1/coupons/SUMMER-25?expand%5B%5D=applies_to');
    expect(one.method).toBe('GET');
  });

  test('create_coupon forwards applies_to, redeem_by, max_redemptions and duration_in_months', async () => {
    const call = await requestOf(
      'stripe__create_coupon',
      {
        percent_off: 100,
        duration: 'repeating',
        duration_in_months: 2,
        applies_to: { products: ['prod_a', 'prod_b'] },
        redeem_by: 1798761600,
        max_redemptions: 50,
      },
      { id: 'co_new', applies_to: { products: ['prod_a', 'prod_b'] } },
    );
    expect(call.url).toBe('https://api.stripe.com/v1/coupons');
    expect(call.body).toBe(
      [
        'expand%5B%5D=applies_to',
        'percent_off=100',
        'duration=repeating',
        'duration_in_months=2',
        'applies_to%5Bproducts%5D%5B0%5D=prod_a',
        'applies_to%5Bproducts%5D%5B1%5D=prod_b',
        'redeem_by=1798761600',
        'max_redemptions=50',
      ].join('&'),
    );
  });

  test('a malformed coupon restriction is declined, nothing sent', async () => {
    for (const args of [
      { percent_off: 10, applies_to: { products: [] } },
      { percent_off: 10, applies_to: { products: ['prod_a'], customers: ['cus_x'] } },
      { percent_off: 10, applies_to: { products: ['../x'] } },
      { percent_off: 10, max_redemptions: 0 },
      { percent_off: 10, redeem_by: 1.5 },
    ]) {
      const fetch = mockFetch([]);
      const result = await stripePlugin.execute(ctx(fetch), 'stripe__create_coupon', args);
      expect(result.isError, JSON.stringify(args)).toBe(true);
      expect(fetch.calls).toHaveLength(0);
    }
  });

  test('update_coupon → POST /v1/coupons/:id with name and metadata only', async () => {
    const call = await requestOf(
      'stripe__update_coupon',
      { id: 'co_x', name: 'Noel', metadata: { campaign: 'xmas' } },
      { id: 'co_x' },
    );
    expect(call.url).toBe('https://api.stripe.com/v1/coupons/co_x');
    expect(call.method).toBe('POST');
    expect(call.body).toBe('name=Noel&metadata%5Bcampaign%5D=xmas');
  });

  test('list_promotion_codes and update_promotion_code reach /v1/promotion_codes', async () => {
    const list = await requestOf(
      'stripe__list_promotion_codes',
      { coupon: 'co_x', active: true },
      { data: [] },
    );
    expect(list.url).toBe('https://api.stripe.com/v1/promotion_codes?coupon=co_x&active=true');
    const update = await requestOf(
      'stripe__update_promotion_code',
      { id: 'promo_x', active: false },
      { id: 'promo_x' },
    );
    expect(update.url).toBe('https://api.stripe.com/v1/promotion_codes/promo_x');
    expect(update.body).toBe('active=false');
  });

  test('create_price forwards tax_behavior, lookup_key and transfer_lookup_key', async () => {
    const call = await requestOf(
      'stripe__create_price',
      {
        product: 'prod_x',
        unit_amount: 9500,
        currency: 'eur',
        tax_behavior: 'inclusive',
        lookup_key: 'masterclass',
        transfer_lookup_key: true,
      },
      { id: 'price_new' },
    );
    expect(call.body).toContain('tax_behavior=inclusive');
    expect(call.body).toContain('lookup_key=masterclass');
    expect(call.body).toContain('transfer_lookup_key=true');
  });

  test('update_webhook_endpoint posts the events; neither it nor the list hands back a secret', async () => {
    const fetch = mockFetch([
      { url: () => true, body: { id: 'we_x', url: 'https://a', secret: 'whsec_leak' } },
    ]);
    const result = await stripePlugin.execute(ctx(fetch), 'stripe__update_webhook_endpoint', {
      id: 'we_x',
      enabled_events: ['checkout.session.completed', 'invoice.paid'],
      disabled: false,
    });
    const call = fetch.calls[0]!;
    expect(call.url).toBe('https://api.stripe.com/v1/webhook_endpoints/we_x');
    expect(call.body).toBe(
      'enabled_events%5B0%5D=checkout.session.completed&enabled_events%5B1%5D=invoice.paid&disabled=false',
    );
    const text = (result.content[0] as { text: string }).text;
    expect(JSON.parse(text)).toEqual({ id: 'we_x', url: 'https://a' });

    const listFetch = mockFetch([
      { url: () => true, body: { object: 'list', data: [{ id: 'we_x', secret: 'whsec_leak' }] } },
    ]);
    const listed = await stripePlugin.execute(ctx(listFetch), 'stripe__list_webhook_endpoints', {});
    expect(listFetch.calls[0]!.url).toBe('https://api.stripe.com/v1/webhook_endpoints');
    expect((listed.content[0] as { text: string }).text).not.toContain('whsec_leak');
  });
});
