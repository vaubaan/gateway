/**
 * Identifier positions of the `stripe` plugin : every value that comes from
 * the arguments and reaches the request path, the query string, the form
 * body or a part goes through one grammar (`stripeId`, `stripeAccountRef`
 * in `resources.ts`), in `parts` and in `execute` alike.
 *
 * The cases are the ones that turn an identifier into something else : dot
 * segments (`encodeURIComponent` leaves them and URL parsers collapse them),
 * separators, percent-escapes, query and fragment delimiters, control
 * characters, an overlong value. A refused value reaches no request.
 */
import { describe, expect, test } from 'vitest';

import {
  type ExecuteContext,
  type Part,
  type PartsOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  mockFetch,
  type MockFetch,
  refusalText,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import { namingMode } from './naming-mode.ts';
import { stripePlugin } from './naming-mode.ts';
import { ACTION } from '../../src/parts.ts';
import { readIdArgs, stripeAccountRef, stripeId } from '../../src/resources.ts';
import underTest from '../../src/index.ts';

const HOSTILE: readonly string[] = [
  '..',
  '.',
  'a/../b',
  'a/b',
  '%2e%2e',
  '%2f',
  '..%2f',
  'x'.repeat(5000),
  'cus_1\nx',
  'cus_1?x=1#y',
  'cus_1\\x',
  'cus 1',
  'cus_1&expand[]=data',
  'cus_１',
];

const testResource: Resource = {
  service: 'stripe',
  ref: 'acct_1/test',
  env: 'test',
  displayName: 'Acme (test)',
  metadata: { account_id: 'acct_1', mode: 'test' },
};

/** A Stripe that answers anything : a refusal shows as "no call", not as a mock error. */
function permissiveFetch(): MockFetch {
  return mockFetch([{ url: () => true, body: { ok: true } }]);
}

function ctx(fetch: MockFetch, resources: readonly Resource[] = [testResource]): ExecuteContext {
  return executeContextOf(underTest, {
    credential: { kind: 'api-key', fields: { test_key: 'sk_test_abc123' }, metadata: {} },
    fetch,
    resources,
  });
}

/** The plugin's split, as the host calls it, on a call that names the one mode of the case. */
function partsOf(tool: string, args: Record<string, unknown>): PartsOutcome {
  return underTest.parts(tool, namingMode(args, [testResource]), [testResource]);
}

/** A part on the mode of the case : on SDK 6 a part names the mode, never the object. */
function modePart(action: string): Part {
  return { type: 'mode', resource: 'acct_1/test', action, fields: { mode: 'test' } };
}

/** The identifier arguments as `readIdArgs` reads them when the call carries none. */
const NO_IDS = {
  id: null,
  product: null,
  customer: null,
  coupon: null,
  charge: null,
  payment_intent: null,
} as const;

/** Tools whose `id` is a segment of the request path, with the actions their parts carry. */
const PATH_ID_TOOLS: ReadonlyArray<readonly [tool: string, actions: readonly string[]]> = [
  ['stripe__retrieve_customer', [ACTION.readBillingHistory, ACTION.readCustomerPii]],
  ['stripe__update_product', [ACTION.catalogWrite]],
  ['stripe__update_price', [ACTION.catalogWrite]],
  ['stripe__update_subscription', [ACTION.subscriptionUpdate]],
  ['stripe__cancel_subscription', [ACTION.subscriptionUpdate, ACTION.subscriptionCancel]],
  ['stripe__pause_subscription', [ACTION.subscriptionUpdate]],
  ['stripe__finalize_invoice', [ACTION.invoiceFinalize]],
  ['stripe__void_invoice', [ACTION.invoiceVoid]],
  ['stripe__delete_customer', [ACTION.customerDelete]],
];

/**
 * Identifier arguments that travel in the query string or the form body, with a tool that
 * takes each and the actions its parts carry.
 */
const FORWARDED_IDS: ReadonlyArray<
  readonly [
    tool: string,
    arg: 'product' | 'customer' | 'coupon' | 'charge' | 'payment_intent',
    actions: readonly string[],
  ]
> = [
  ['stripe__list_prices', 'product', [ACTION.readCatalog]],
  ['stripe__create_price', 'product', [ACTION.catalogWrite]],
  ['stripe__list_subscriptions', 'customer', [ACTION.readBillingHistory]],
  ['stripe__list_invoices', 'customer', [ACTION.readBillingHistory, ACTION.readCustomerPii]],
  ['stripe__list_charges', 'customer', [ACTION.readBillingHistory, ACTION.readCustomerPii]],
  ['stripe__list_charges', 'payment_intent', [ACTION.readBillingHistory, ACTION.readCustomerPii]],
  ['stripe__list_payment_intents', 'customer', [ACTION.readBillingHistory, ACTION.readCustomerPii]],
  [
    'stripe__create_subscription',
    'customer',
    [ACTION.subscriptionCreate, ACTION.subscriptionUpdate],
  ],
  ['stripe__create_invoice', 'customer', [ACTION.invoiceCreateDraft]],
  ['stripe__create_promotion_code', 'coupon', [ACTION.catalogWrite]],
  ['stripe__create_refund', 'charge', [ACTION.refundCreate]],
  ['stripe__create_refund', 'payment_intent', [ACTION.refundCreate]],
];

describe('the grammars', () => {
  test('stripeId accepts the ids Stripe issues and the custom ids an account chooses', () => {
    for (const id of [
      'cus_NffrFeUfNV2Hib',
      'pi_3MtwBwLkdIwHu7ix28a3tqPa',
      'acct_1032D82eZvKYlo2C',
      'prod_NWjs8kKbJWmuuc',
      'price_1MoBy5LkdIwHu7ixZhnattbh',
      'sub_1MowQVLkdIwHu7ixeRlqHVzs',
      'in_1MtHbELkdIwHu7ixl4OzzPMv',
      'ch_3MmlLrLkdIwHu7ix0snN0B15',
      'Z4OV52SU',
      'SUMMER-25',
      'com.example.pro-plan_v2',
      'a'.repeat(255),
    ]) {
      expect(stripeId(id)).toBe(id);
    }
  });

  test('stripeId refuses everything that is not one identifier', () => {
    for (const value of [...HOSTILE, '', '...', '.hidden', '-flag', 'a'.repeat(256), 42, null]) {
      expect(stripeId(value)).toBeNull();
    }
    expect(stripeId(undefined)).toBeNull();
    expect(stripeId(['cus_1'])).toBeNull();
  });

  test('stripeAccountRef accepts `<account>` and `<account>/<mode>` only', () => {
    for (const ref of ['acct_1/test', 'acct_1032D82eZvKYlo2C/live', 'acct_live']) {
      expect(stripeAccountRef(ref)).toBe(ref);
    }
    for (const ref of [
      ...HOSTILE,
      '',
      'acct_1/prod',
      'acct_1/test/live',
      '../test',
      'acct_1/',
      '/test',
      'acct.1/test',
      42,
    ]) {
      expect(stripeAccountRef(ref)).toBeNull();
    }
  });
});

describe('`id` — a segment of the request path', () => {
  for (const [tool, actions] of PATH_ID_TOOLS) {
    test(`${tool} : a hostile id is refused by the split and reaches no request`, async () => {
      for (const id of HOSTILE) {
        expect(partsOf(tool, { id })).toEqual({ declined: 'id: malformed identifier' });
        const fetch = permissiveFetch();
        expect(await refusalText(stripePlugin.execute(ctx(fetch), tool, { id }))).toMatch(
          'stripe: id: missing or malformed',
        );
        expect(fetch.calls).toHaveLength(0);
      }
    });

    test(`${tool} : an empty or absent id never becomes the collection endpoint`, async () => {
      for (const id of ['', undefined, null]) {
        const fetch = permissiveFetch();
        expect(await refusalText(stripePlugin.execute(ctx(fetch), tool, { id }))).toMatch(
          'stripe: id: missing or malformed',
        );
        expect(fetch.calls).toHaveLength(0);
      }
    });

    test(`${tool} : the path names exactly the object the split reads`, async () => {
      // An object is no resource on SDK 6: the parts name the mode, and the id is read once,
      // by `readIdArgs`, the reading the split and execute share, into the path sent.
      const id = 'obj_1Mo.By5-Lk_d';
      expect(partsOf(tool, { id })).toEqual({ parts: actions.map(modePart) });
      expect(readIdArgs({ id })).toEqual({ ids: { ...NO_IDS, id } });
      const fetch = permissiveFetch();
      await stripePlugin.execute(ctx(fetch), tool, { id });
      expect(fetch.calls).toHaveLength(1);
      const sent = fetch.calls[0]!.url;
      expect(sent).toMatch(
        new RegExp(`^https://api\\.stripe\\.com/v1/[a-z_]+/obj_1Mo\\.By5-Lk_d(/finalize|/void)?$`),
      );
      // What a URL parser resolves is what was written : nothing is collapsed.
      expect(new URL(sent).href).toBe(sent);
    });
  }
});

describe('identifiers that travel in the query string or the form body', () => {
  for (const [tool, arg, actions] of FORWARDED_IDS) {
    test(`${tool}.${arg} : a hostile value is refused by the split and reaches no request`, async () => {
      for (const value of HOSTILE) {
        expect(partsOf(tool, { [arg]: value })).toEqual({
          declined: `${arg}: malformed identifier`,
        });
        const fetch = permissiveFetch();
        expect(await refusalText(stripePlugin.execute(ctx(fetch), tool, { [arg]: value }))).toMatch(
          `stripe: ${arg}: malformed identifier`,
        );
        expect(fetch.calls).toHaveLength(0);
      }
    });

    test(`${tool}.${arg} : the value sent is the value the split reads`, async () => {
      const value = 'obj_1Mo.By5-Lk_d';
      expect(partsOf(tool, { [arg]: value })).toEqual({ parts: actions.map(modePart) });
      expect(readIdArgs({ [arg]: value })).toEqual({ ids: { ...NO_IDS, [arg]: value } });
      const fetch = permissiveFetch();
      await stripePlugin.execute(ctx(fetch), tool, { [arg]: value });
      expect(fetch.calls).toHaveLength(1);
      const call = fetch.calls[0]!;
      const sent =
        call.method === 'GET'
          ? new URL(call.url).searchParams.get(arg)
          : new URLSearchParams(call.body ?? '').get(arg);
      expect(sent).toBe(value);
      expect(new URL(call.url).pathname).toMatch(/^\/v1\/[a-z_]+$/);
    });
  }

  test('an empty identifier is read as absent by the split and adds nothing to the path', async () => {
    // The 5.x glob (`customer[*]`) is the call that names no customer: the same parts, and a
    // reading that names none.
    const parts = { parts: [ACTION.readBillingHistory, ACTION.readCustomerPii].map(modePart) };
    expect(partsOf('stripe__list_invoices', { customer: '' })).toEqual(parts);
    expect(partsOf('stripe__list_invoices', {})).toEqual(parts);
    expect(readIdArgs({ customer: '' })).toEqual({ ids: NO_IDS });
    const fetch = permissiveFetch();
    await stripePlugin.execute(ctx(fetch), 'stripe__list_invoices', { customer: '' });
    expect(new URL(fetch.calls[0]!.url).pathname).toBe('/v1/invoices');
  });

  test('free-text values cannot leave their query or body field', async () => {
    const hostile = 'x&customer=cus_other#frag\n?y=1';
    const fetch = permissiveFetch();
    await stripePlugin.execute(ctx(fetch), 'stripe__list_events', { type: hostile });
    const url = new URL(fetch.calls[0]!.url);
    expect(url.pathname).toBe('/v1/events');
    expect([...url.searchParams.keys()]).toEqual(['type']);
    expect(url.searchParams.get('type')).toBe(hostile);
    expect(url.hash).toBe('');

    const post = permissiveFetch();
    await stripePlugin.execute(ctx(post), 'stripe__create_product', { name: hostile });
    const body = new URLSearchParams(post.calls[0]!.body ?? '');
    expect([...body.keys()]).toEqual(['name']);
    expect(body.get('name')).toBe(hostile);
  });
});

describe('`account` — the resource the call runs on', () => {
  test('a hostile account is refused by the split and reaches no request', async () => {
    for (const account of [...HOSTILE, '', 'acct_1/test/..', 'acct_1/live/../test']) {
      expect(partsOf('stripe__get_balance', { account })).toEqual({
        declined: 'account: malformed ref',
      });
      const fetch = permissiveFetch();
      expect(
        await refusalText(stripePlugin.execute(ctx(fetch), 'stripe__get_balance', { account })),
      ).toMatch('stripe: account: malformed ref');
      expect(fetch.calls).toHaveLength(0);
    }
  });

  test('the account never reaches the request : the key of its mode is all it selects', async () => {
    const fetch = permissiveFetch();
    await stripePlugin.execute(ctx(fetch), 'stripe__list_products', { account: 'acct_1/test' });
    const call = fetch.calls[0]!;
    expect(call.url).toBe('https://api.stripe.com/v1/products');
    expect(call.headers.authorization).toBe('Bearer sk_test_abc123');
    expect(Object.keys(call.headers).sort()).toEqual(['accept', 'authorization']);
  });

  test('a well-formed account outside the mission is refused by both', async () => {
    expect(partsOf('stripe__get_balance', { account: 'acct_2/test' })).toEqual({
      declined: "'acct_2/test' is not a known mode",
      unknown: { type: 'mode', ref: 'acct_2/test' },
    });
    const fetch = permissiveFetch();
    expect(
      await refusalText(
        stripePlugin.execute(ctx(fetch), 'stripe__get_balance', { account: 'acct_2/test' }),
      ),
    ).toMatch('is not a known mode');
    expect(fetch.calls).toHaveLength(0);
  });
});
