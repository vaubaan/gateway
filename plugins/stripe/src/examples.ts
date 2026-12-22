/**
 * Representative calls of every tool of the `stripe` service
 * (`ServicePlugin.examples`) : the samples the plugin's tests run through the
 * kit and the site classifies when it builds (ADR
 * plugin-contract-and-credential-spec, amendment 2026-11-05).
 *
 * The samples run on the live mode of one account, the one a mission must
 * guard ; one names the mode explicitly among both.
 */
import { samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import { SERVICE_ID, TOOL } from './identity.ts';
import { MODE_TYPE } from './parts.ts';

export const EXAMPLE_TEST_MODE: Resource = {
  service: SERVICE_ID,
  type: MODE_TYPE,
  ref: 'acct_1/test',
  env: 'test',
  displayName: 'Acme (test)',
  metadata: { account_id: 'acct_1', mode: 'test' },
};
export const EXAMPLE_LIVE_MODE: Resource = {
  service: SERVICE_ID,
  type: MODE_TYPE,
  ref: 'acct_1/live',
  env: 'live',
  displayName: 'Acme (live)',
  metadata: { account_id: 'acct_1', mode: 'live' },
};

const live = EXAMPLE_LIVE_MODE.ref;
const both = [EXAMPLE_TEST_MODE, EXAMPLE_LIVE_MODE];

export const stripeExamples: ToolSamples = samplesOn([EXAMPLE_LIVE_MODE], {
  [TOOL.listProducts]: [{ args: { account: live } }, { args: { account: live }, resources: both }],
  [TOOL.listPrices]: [{ args: { account: live, product: 'prod_x' } }],
  [TOOL.listCustomers]: [{ args: { account: live } }],
  [TOOL.retrieveCustomer]: [{ args: { account: live, id: 'cus_x' } }],
  [TOOL.listSubscriptions]: [{ args: { account: live, customer: 'cus_x' } }],
  [TOOL.listInvoices]: [{ args: { account: live } }],
  [TOOL.listCharges]: [{ args: { account: live } }],
  [TOOL.listPaymentIntents]: [{ args: { account: live } }],
  [TOOL.getBalance]: [
    { args: { account: live } },
    // A mode the account does not hold: an unknown value, said with unknownResource.
    { args: { account: 'acct_unknown/live' }, expectDenied: true },
  ],
  [TOOL.listEvents]: [{ args: { account: live } }],
  [TOOL.listCoupons]: [{ args: { account: live } }],
  [TOOL.retrieveCoupon]: [{ args: { account: live, id: 'SUMMER-25' } }],
  [TOOL.listPromotionCodes]: [{ args: { account: live, coupon: 'SUMMER-25', active: true } }],
  [TOOL.listWebhookEndpoints]: [{ args: { account: live } }],
  [TOOL.createProduct]: [{ args: { account: live, name: 'Pro' } }],
  [TOOL.updateProduct]: [{ args: { account: live, id: 'prod_x' } }],
  [TOOL.createPrice]: [
    { args: { account: live, product: 'prod_x', unit_amount: 1, currency: 'eur' } },
    {
      args: {
        account: live,
        product: 'prod_x',
        unit_amount: 9500,
        currency: 'eur',
        tax_behavior: 'inclusive',
        lookup_key: 'masterclass',
        transfer_lookup_key: true,
      },
    },
    {
      args: {
        account: live,
        product: 'prod_x',
        unit_amount: 1,
        currency: 'eur',
        tax_behavior: 'included',
      },
      expectDenied: true,
    },
  ],
  [TOOL.updatePrice]: [{ args: { account: live, id: 'price_x' } }],
  [TOOL.createCoupon]: [{ args: { account: live, percent_off: 10 } }],
  [TOOL.updateCoupon]: [{ args: { account: live, id: 'SUMMER-25', name: 'Summer' } }],
  [TOOL.createPromotionCode]: [{ args: { account: live, coupon: 'co_x' } }],
  [TOOL.updatePromotionCode]: [{ args: { account: live, id: 'promo_x', active: false } }],
  [TOOL.createSubscription]: [{ args: { account: live, customer: 'cus_x', items: [] } }],
  [TOOL.updateSubscription]: [
    { args: { account: live, id: 'sub_x' } },
    { args: { account: live, id: 'sub_x', cancel_at_period_end: true } },
  ],
  [TOOL.cancelSubscription]: [{ args: { account: live, id: 'sub_x' } }],
  [TOOL.pauseSubscription]: [{ args: { account: live, id: 'sub_x', pause_collection: {} } }],
  [TOOL.createInvoice]: [
    { args: { account: live, customer: 'cus_x' } },
    { args: { account: live, customer: 'cus_x', auto_advance: true } },
    { args: { account: live, customer: 'cus_x', expand: ['customer'] }, expectDenied: true },
  ],
  [TOOL.finalizeInvoice]: [{ args: { account: live, id: 'in_x' } }],
  [TOOL.voidInvoice]: [{ args: { account: live, id: 'in_x' } }],
  [TOOL.createRefund]: [
    { args: { account: live, charge: 'ch_x' } },
    { args: { account: live, payment_intent: 'pi_x' } },
  ],
  [TOOL.createPayout]: [{ args: { account: live, amount: 100, currency: 'eur' } }],
  [TOOL.deleteCustomer]: [
    { args: { account: live, id: 'cus_x' } },
    { args: { account: live }, expectDenied: true },
  ],
  [TOOL.createWebhookEndpoint]: [{ args: { account: live, url: 'https://x', enabled_events: [] } }],
  [TOOL.updateWebhookEndpoint]: [
    {
      args: {
        account: live,
        id: 'we_x',
        enabled_events: ['checkout.session.completed', 'invoice.paid'],
      },
    },
    { args: { account: live, id: 'we_x', disabled: true } },
  ],
});
