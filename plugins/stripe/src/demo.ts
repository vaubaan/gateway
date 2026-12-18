/**
 * The demo data and use cases of the `stripe` plugin (SDK 6, `definePluginDemo`; risk model
 * §4.6). The test kit replays each use case on the demo data and counts the calls of a busy
 * day per action; the default limits of `actions.yaml` are sized from them
 * (docs/handbook/services/stripe.md, "Use cases and default limits"). Every name is invented.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';
import { ACCOUNT_TYPE, MODE_TYPE } from './parts.ts';

const ACCOUNT = 'acct_lumen';
const LIVE = `${ACCOUNT}/live`;
const TEST = `${ACCOUNT}/test`;

export const stripeDemo = definePluginDemo({
  resources: [
    { type: ACCOUNT_TYPE, ref: ACCOUNT, name: 'Lumen' },
    { type: MODE_TYPE, ref: TEST, name: 'Lumen (test)', parent: ACCOUNT, fields: { mode: 'test' } },
    { type: MODE_TYPE, ref: LIVE, name: 'Lumen (live)', parent: ACCOUNT, fields: { mode: 'live' } },
  ],
  useCases: [
    {
      id: 'answer-a-billing-question',
      title: 'Look up a customer, their subscription, invoices and payments to answer a ticket',
      runsPerBusyDay: 12,
      calls: [
        { tool: TOOL.listCustomers, args: { account: LIVE } },
        { tool: TOOL.retrieveCustomer, args: { account: LIVE, id: 'cus_ines' } },
        { tool: TOOL.listSubscriptions, args: { account: LIVE, customer: 'cus_ines' } },
        { tool: TOOL.listInvoices, args: { account: LIVE, customer: 'cus_ines' } },
        { tool: TOOL.listCharges, args: { account: LIVE, customer: 'cus_ines' } },
      ],
    },
    {
      id: 'refund-a-double-charge',
      title: 'Refund a customer charged twice',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.listCharges, args: { account: LIVE, customer: 'cus_ines' } },
        { tool: TOOL.createRefund, args: { account: LIVE, charge: 'ch_twice' } },
      ],
    },
    {
      id: 'change-a-plan',
      title: 'Move a customer to the yearly plan, or schedule the end of a subscription',
      runsPerBusyDay: 4,
      calls: [
        { tool: TOOL.listPrices, args: { account: LIVE, product: 'prod_pro' } },
        { tool: TOOL.updateSubscription, args: { account: LIVE, id: 'sub_ines' } },
        {
          tool: TOOL.updateSubscription,
          args: { account: LIVE, id: 'sub_omar', cancel_at_period_end: true },
        },
      ],
    },
    {
      id: 'pause-or-cancel-a-subscription',
      title: 'Pause the collection of one subscription and cancel another at once',
      runsPerBusyDay: 2,
      calls: [
        {
          tool: TOOL.pauseSubscription,
          args: { account: LIVE, id: 'sub_lea', pause_collection: {} },
        },
        { tool: TOOL.cancelSubscription, args: { account: LIVE, id: 'sub_old' } },
      ],
    },
    {
      id: 'sign-up-a-customer-by-hand',
      title: 'Start a subscription for a customer who signed by phone',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.createSubscription, args: { account: LIVE, customer: 'cus_new', items: [] } },
      ],
    },
    {
      id: 'bill-an-extra',
      title: 'Draft an invoice for an extra service, finalize it, or void a wrong one',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.createInvoice, args: { account: LIVE, customer: 'cus_ines' } },
        { tool: TOOL.finalizeInvoice, args: { account: LIVE, id: 'in_extra' } },
        { tool: TOOL.voidInvoice, args: { account: LIVE, id: 'in_wrong' } },
      ],
    },
    {
      id: 'prepare-a-promotion',
      title: 'Create a winter coupon and its promotion code, in test first',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.listCoupons, args: { account: TEST } },
        { tool: TOOL.createCoupon, args: { account: TEST, percent_off: 15 } },
        { tool: TOOL.createPromotionCode, args: { account: TEST, coupon: 'WINTER-15' } },
        { tool: TOOL.retrieveCoupon, args: { account: TEST, id: 'WINTER-15' } },
        { tool: TOOL.listPromotionCodes, args: { account: TEST, coupon: 'WINTER-15' } },
      ],
    },
    {
      id: 'launch-a-new-price',
      title: 'Add a product and its price, then rename it',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.listProducts, args: { account: LIVE } },
        { tool: TOOL.createProduct, args: { account: LIVE, name: 'Studio' } },
        {
          tool: TOOL.createPrice,
          args: { account: LIVE, product: 'prod_studio', unit_amount: 4900, currency: 'eur' },
        },
        { tool: TOOL.updateProduct, args: { account: LIVE, id: 'prod_studio' } },
        { tool: TOOL.updatePrice, args: { account: LIVE, id: 'price_studio' } },
        { tool: TOOL.updateCoupon, args: { account: LIVE, id: 'SUMMER-25', name: 'Summer' } },
        { tool: TOOL.updatePromotionCode, args: { account: LIVE, id: 'promo_s', active: false } },
      ],
    },
    {
      id: 'reconcile-the-day',
      title: 'Read the balance, the day’s events and payment intents for the books',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.getBalance, args: { account: LIVE } },
        { tool: TOOL.listEvents, args: { account: LIVE, type: 'payout.paid' } },
        { tool: TOOL.listEvents, args: { account: LIVE } },
        { tool: TOOL.listPaymentIntents, args: { account: LIVE } },
      ],
    },
    {
      id: 'pay-out-the-balance',
      title: 'Pay the available balance out to the bank',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.getBalance, args: { account: LIVE } },
        { tool: TOOL.createPayout, args: { account: LIVE, amount: 120000, currency: 'eur' } },
      ],
    },
    {
      id: 'erase-a-customer',
      title: 'Delete a customer who asked to be forgotten',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.retrieveCustomer, args: { account: LIVE, id: 'cus_gone' } },
        { tool: TOOL.deleteCustomer, args: { account: LIVE, id: 'cus_gone' } },
      ],
    },
    {
      id: 'wire-a-webhook',
      title: 'Point a new webhook endpoint at the app in test, then narrow its events',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.listWebhookEndpoints, args: { account: TEST } },
        {
          tool: TOOL.createWebhookEndpoint,
          args: { account: TEST, url: 'https://app.lumen.example/hooks', enabled_events: [] },
        },
        {
          tool: TOOL.updateWebhookEndpoint,
          args: { account: TEST, id: 'we_app', enabled_events: ['invoice.paid'] },
        },
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default stripeDemo;
