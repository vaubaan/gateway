/**
 * How the `stripe` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §2.3, §3, §7.
 * Handbook : docs/handbook/services/stripe.md.
 *
 * Pure. The call is read once, by `readStripeSlices` (`classify.ts`), the reading `execute`
 * sends from; each slice gives the action named by what it touches, on the mode the call
 * targets, with that mode as the part's rule field (read from the ref, which the key fixes,
 * never from a label):
 *
 *   products, prices, coupons, promotion codes      read-catalog / catalog-write
 *   customers, subscriptions, invoices, payments    read-billing-history
 *   customer fields in an answer                    + read-customer-pii
 *   balance, its transactions, events               read-balance
 *   webhook endpoints                               read-webhook-endpoints / webhook-endpoint-write
 *   a subscription made, changed, cancelled         subscription-create / -update / -cancel
 *   an invoice drafted, finalized, voided           invoice-create-draft / -finalize / -void
 *   a refund, a payout, a customer deleted          refund-create, payout-create, customer-delete
 *   an endpoint created                             + mint-webhook-secret
 *
 * An argument that changes what a call does adds its action, as the 5.x slices did
 * (scheduling a cancellation, `auto_advance`, `transfer_lookup_key`). What the 5.x patterns
 * covered beyond their entity is kept too (`actionsOfSlice`), so the port widens no label;
 * the sdk6 test checks every sample against the 5.x classifier.
 */

import {
  declinedOf,
  type PartsOutcome,
  type Resource,
  type SliceSegment,
  type Slice,
} from '@vaubaan/plugin-sdk';

import {
  DECLARED_ARGUMENTS,
  malformedStripeArgument,
  readStripeSlices,
  undeclaredStripeArgument,
} from './classify.ts';
import { SERVICE_ID, TOOL } from './identity.ts';
import { modeOf, resolveStripeResource } from './resources.ts';

/** The root: the Stripe account itself (`acct_…`). */
export const ACCOUNT_TYPE = 'account';
/** A mode of the account, test or live (`acct_123/live`). */
export const MODE_TYPE = 'mode';
/** The rule field of a mode, read from its ref. */
export const MODE_FIELD = 'mode';

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  readCatalog: a('read-catalog'),
  readBillingHistory: a('read-billing-history'),
  readCustomerPii: a('read-customer-pii'),
  readBalance: a('read-balance'),
  readWebhookEndpoints: a('read-webhook-endpoints'),
  catalogWrite: a('catalog-write'),
  subscriptionCreate: a('subscription-create'),
  subscriptionUpdate: a('subscription-update'),
  subscriptionCancel: a('subscription-cancel'),
  invoiceCreateDraft: a('invoice-create-draft'),
  invoiceFinalize: a('invoice-finalize'),
  invoiceVoid: a('invoice-void'),
  refundCreate: a('refund-create'),
  payoutCreate: a('payout-create'),
  customerDelete: a('customer-delete'),
  webhookEndpointWrite: a('webhook-endpoint-write'),
  mintWebhookSecret: a('mint-webhook-secret'),
} as const;

const CATALOG = new Set(['product', 'coupon']);
const BILLING = new Set(['customer', 'payment-intent']);

/**
 * The action of one slice, read off its entity names below the mode (`customer`,
 * `subscription`, `cancel`) and whether the last entity carries an id; `null` when no action
 * names it (the plugin then declines the call).
 */
export function actionsOfSlice(slice: Slice): readonly string[] | null {
  const action = actionOfSlice(slice);
  if (action === null) return null;
  // What the 5.x patterns also covered (`customer[**].R`, `customer[**].subscription[**].W`),
  // kept so that no label gains a call by the port: customer fields come with the billing
  // history, and a subscription made or cancelled with the subscription update.
  if (action === ACTION.readCustomerPii) return [ACTION.readBillingHistory, action];
  if (
    action === ACTION.subscriptionCreate &&
    slice.path.some((s) => s.kind === 'name' && s.value === 'subscription')
  ) {
    return [action, ACTION.subscriptionUpdate];
  }
  if (action === ACTION.subscriptionCancel) return [ACTION.subscriptionUpdate, action];
  return [action];
}

function actionOfSlice(slice: Slice): string | null {
  const below = slice.path.slice(4);
  const names = below.filter((s) => s.kind === 'name').map((s) => s.value);
  const last = names[names.length - 1];
  const hasId = below.length > 0 && below[below.length - 1]!.kind !== 'name';
  const head = names[0] ?? '';
  if (slice.action === 'R') {
    if (last === 'pii') return ACTION.readCustomerPii;
    if (CATALOG.has(head)) return ACTION.readCatalog;
    if (BILLING.has(head)) return ACTION.readBillingHistory;
    if (head === 'balance' || head === 'balance-transaction' || head === 'event') {
      return ACTION.readBalance;
    }
    return head === 'webhook-endpoint' ? ACTION.readWebhookEndpoints : null;
  }
  if (CATALOG.has(head)) return ACTION.catalogWrite;
  switch (last) {
    case 'subscription':
      return hasId ? ACTION.subscriptionUpdate : ACTION.subscriptionCreate;
    case 'payment-intent':
      return hasId ? null : ACTION.subscriptionCreate;
    case 'cancel':
      return ACTION.subscriptionCancel;
    case 'invoice':
      return hasId ? null : ACTION.invoiceCreateDraft;
    case 'finalize':
      return ACTION.invoiceFinalize;
    case 'void':
      return ACTION.invoiceVoid;
    case 'refund':
      return ACTION.refundCreate;
    case 'payout':
      return ACTION.payoutCreate;
    case 'delete':
      return ACTION.customerDelete;
    case 'webhook-endpoint':
      return ACTION.webhookEndpointWrite;
    case 'secret':
      return ACTION.mintWebhookSecret;
    default:
      return null;
  }
}

/** The modes of the account the host knows, never its root. */
function modesOf(resources: readonly Resource[]): Resource[] {
  return resources.filter((r) => (r.type ?? MODE_TYPE) === MODE_TYPE);
}

export function partsOfStripe(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  if (!DECLARED_ARGUMENTS.has(tool)) return { declined: `unknown ${SERVICE_ID} tool '${tool}'.` };
  const undeclared = undeclaredStripeArgument(tool, args);
  if (undeclared !== null) return { declined: undeclared };
  const malformed = malformedStripeArgument(tool, args);
  if (malformed !== null) return { declined: malformed };
  const target = resolveStripeResource(args, modesOf(resources));
  if ('denied' in target) return declinedOf(target);
  const mode = modeOf(target.resource);
  if (mode === null) {
    return { declined: `account: cannot determine the test/live mode of '${target.resource.ref}'` };
  }
  const root: SliceSegment[] = [
    { kind: 'name', value: 'account' },
    { kind: 'ident', value: target.resource.ref },
    { kind: 'name', value: 'mode' },
    { kind: 'ident', value: mode },
  ];
  const read = readStripeSlices(tool, args, root);
  if ('denied' in read) return { declined: read.denied };
  const each = read.slices.map(actionsOfSlice);
  if (each.includes(null) || each.length === 0) {
    return { declined: `${tool}: no action of the plugin names this call` };
  }
  return {
    parts: [...new Set(each.flatMap((actions) => actions ?? []))].map((action) => ({
      type: MODE_TYPE,
      resource: target.resource.ref,
      action,
      fields: { [MODE_FIELD]: mode },
    })),
  };
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const stripeToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.listProducts]: [ACTION.readCatalog],
  [TOOL.listPrices]: [ACTION.readCatalog],
  [TOOL.listCoupons]: [ACTION.readCatalog],
  [TOOL.retrieveCoupon]: [ACTION.readCatalog],
  [TOOL.listPromotionCodes]: [ACTION.readCatalog],
  [TOOL.listCustomers]: [ACTION.readBillingHistory, ACTION.readCustomerPii],
  [TOOL.retrieveCustomer]: [ACTION.readBillingHistory, ACTION.readCustomerPii],
  [TOOL.listSubscriptions]: [ACTION.readBillingHistory],
  [TOOL.listInvoices]: [ACTION.readBillingHistory, ACTION.readCustomerPii],
  [TOOL.listCharges]: [ACTION.readBillingHistory, ACTION.readCustomerPii],
  [TOOL.listPaymentIntents]: [ACTION.readBillingHistory, ACTION.readCustomerPii],
  [TOOL.getBalance]: [ACTION.readBalance],
  [TOOL.listEvents]: [ACTION.readBalance, ACTION.readBillingHistory, ACTION.readCustomerPii],
  [TOOL.listWebhookEndpoints]: [ACTION.readWebhookEndpoints],
  [TOOL.createProduct]: [ACTION.catalogWrite],
  [TOOL.updateProduct]: [ACTION.catalogWrite],
  [TOOL.createPrice]: [ACTION.catalogWrite],
  [TOOL.updatePrice]: [ACTION.catalogWrite],
  [TOOL.createCoupon]: [ACTION.catalogWrite],
  [TOOL.updateCoupon]: [ACTION.catalogWrite],
  [TOOL.createPromotionCode]: [ACTION.catalogWrite],
  [TOOL.updatePromotionCode]: [ACTION.catalogWrite],
  [TOOL.createSubscription]: [ACTION.subscriptionCreate, ACTION.subscriptionUpdate],
  [TOOL.updateSubscription]: [ACTION.subscriptionUpdate, ACTION.subscriptionCancel],
  [TOOL.pauseSubscription]: [ACTION.subscriptionUpdate],
  [TOOL.cancelSubscription]: [ACTION.subscriptionUpdate, ACTION.subscriptionCancel],
  [TOOL.createInvoice]: [ACTION.invoiceCreateDraft, ACTION.invoiceFinalize],
  [TOOL.finalizeInvoice]: [ACTION.invoiceFinalize],
  [TOOL.voidInvoice]: [ACTION.invoiceVoid],
  [TOOL.createRefund]: [ACTION.refundCreate],
  [TOOL.createPayout]: [ACTION.payoutCreate],
  [TOOL.deleteCustomer]: [ACTION.customerDelete],
  [TOOL.createWebhookEndpoint]: [ACTION.webhookEndpointWrite, ACTION.mintWebhookSecret],
  [TOOL.updateWebhookEndpoint]: [ACTION.webhookEndpointWrite],
};
