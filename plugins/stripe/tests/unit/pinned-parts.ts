/**
 * The exact parts of every sample of stripe's examples, in the order parts() gives them; `null`
 * for a sample the plugin declines (`expectDenied`). Generated once from the 5.x classifier
 * before its removal (lot 7, step 17b, option A, Refacto 2026-12-23), then read against
 * actions.yaml: the regression test of parts() once classify is gone. A change here is a
 * change of what a call needs, said in its commit.
 */
export const PINNED_PARTS: Readonly<
  Record<
    string,
    readonly (readonly (readonly [type: string, resource: string, action: string])[] | null)[]
  >
> = {
  stripe__list_products: [
    [['mode', 'acct_1/live', 'stripe.read-catalog']],
    [['mode', 'acct_1/live', 'stripe.read-catalog']],
  ],
  stripe__list_prices: [[['mode', 'acct_1/live', 'stripe.read-catalog']]],
  stripe__list_customers: [
    [
      ['mode', 'acct_1/live', 'stripe.read-billing-history'],
      ['mode', 'acct_1/live', 'stripe.read-customer-pii'],
    ],
  ],
  stripe__retrieve_customer: [
    [
      ['mode', 'acct_1/live', 'stripe.read-billing-history'],
      ['mode', 'acct_1/live', 'stripe.read-customer-pii'],
    ],
  ],
  stripe__list_subscriptions: [[['mode', 'acct_1/live', 'stripe.read-billing-history']]],
  stripe__list_invoices: [
    [
      ['mode', 'acct_1/live', 'stripe.read-billing-history'],
      ['mode', 'acct_1/live', 'stripe.read-customer-pii'],
    ],
  ],
  stripe__list_charges: [
    [
      ['mode', 'acct_1/live', 'stripe.read-billing-history'],
      ['mode', 'acct_1/live', 'stripe.read-customer-pii'],
    ],
  ],
  stripe__list_payment_intents: [
    [
      ['mode', 'acct_1/live', 'stripe.read-billing-history'],
      ['mode', 'acct_1/live', 'stripe.read-customer-pii'],
    ],
  ],
  stripe__get_balance: [[['mode', 'acct_1/live', 'stripe.read-balance']], null],
  stripe__list_events: [
    [
      ['mode', 'acct_1/live', 'stripe.read-balance'],
      ['mode', 'acct_1/live', 'stripe.read-billing-history'],
      ['mode', 'acct_1/live', 'stripe.read-customer-pii'],
    ],
  ],
  stripe__list_coupons: [[['mode', 'acct_1/live', 'stripe.read-catalog']]],
  stripe__retrieve_coupon: [[['mode', 'acct_1/live', 'stripe.read-catalog']]],
  stripe__list_promotion_codes: [[['mode', 'acct_1/live', 'stripe.read-catalog']]],
  stripe__list_webhook_endpoints: [[['mode', 'acct_1/live', 'stripe.read-webhook-endpoints']]],
  stripe__create_product: [[['mode', 'acct_1/live', 'stripe.catalog-write']]],
  stripe__update_product: [[['mode', 'acct_1/live', 'stripe.catalog-write']]],
  stripe__create_price: [
    [['mode', 'acct_1/live', 'stripe.catalog-write']],
    [['mode', 'acct_1/live', 'stripe.catalog-write']],
    null,
  ],
  stripe__update_price: [[['mode', 'acct_1/live', 'stripe.catalog-write']]],
  stripe__create_coupon: [[['mode', 'acct_1/live', 'stripe.catalog-write']]],
  stripe__update_coupon: [[['mode', 'acct_1/live', 'stripe.catalog-write']]],
  stripe__create_promotion_code: [[['mode', 'acct_1/live', 'stripe.catalog-write']]],
  stripe__update_promotion_code: [[['mode', 'acct_1/live', 'stripe.catalog-write']]],
  stripe__create_subscription: [
    [
      ['mode', 'acct_1/live', 'stripe.subscription-create'],
      ['mode', 'acct_1/live', 'stripe.subscription-update'],
    ],
  ],
  stripe__update_subscription: [
    [['mode', 'acct_1/live', 'stripe.subscription-update']],
    [
      ['mode', 'acct_1/live', 'stripe.subscription-update'],
      ['mode', 'acct_1/live', 'stripe.subscription-cancel'],
    ],
  ],
  stripe__cancel_subscription: [
    [
      ['mode', 'acct_1/live', 'stripe.subscription-update'],
      ['mode', 'acct_1/live', 'stripe.subscription-cancel'],
    ],
  ],
  stripe__pause_subscription: [[['mode', 'acct_1/live', 'stripe.subscription-update']]],
  stripe__create_invoice: [
    [['mode', 'acct_1/live', 'stripe.invoice-create-draft']],
    [
      ['mode', 'acct_1/live', 'stripe.invoice-create-draft'],
      ['mode', 'acct_1/live', 'stripe.invoice-finalize'],
    ],
    null,
  ],
  stripe__finalize_invoice: [[['mode', 'acct_1/live', 'stripe.invoice-finalize']]],
  stripe__void_invoice: [[['mode', 'acct_1/live', 'stripe.invoice-void']]],
  stripe__create_refund: [
    [['mode', 'acct_1/live', 'stripe.refund-create']],
    [['mode', 'acct_1/live', 'stripe.refund-create']],
  ],
  stripe__create_payout: [[['mode', 'acct_1/live', 'stripe.payout-create']]],
  stripe__delete_customer: [[['mode', 'acct_1/live', 'stripe.customer-delete']], null],
  stripe__create_webhook_endpoint: [
    [
      ['mode', 'acct_1/live', 'stripe.webhook-endpoint-write'],
      ['mode', 'acct_1/live', 'stripe.mint-webhook-secret'],
    ],
  ],
  stripe__update_webhook_endpoint: [
    [['mode', 'acct_1/live', 'stripe.webhook-endpoint-write']],
    [['mode', 'acct_1/live', 'stripe.webhook-endpoint-write']],
  ],
};
