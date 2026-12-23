/**
 * Classifier of the `stripe` service : `(tool, args, resources) → slices`.
 *
 * Spec : docs/spec/gateway-risk-model.md §3, §7 ; docs/spec/vaubaan-gateway.md
 *        §10 ("a classification error is a security hole").
 *
 * Pure : no IO, no credential, no `Date`. Every slice is rooted at
 * `stripe.account[<ref>].mode[<mode>]` where `<ref>` is the mission resource
 * the call targets (`acct_123/live`) and `<mode>` its test/live mode. The
 * default `resourceEnvResolver` finds the ref as the first ident segment and
 * qualifies label-scoped risks by the mode's service label (`stripe[live].refund-create`).
 *
 * Stripe-specific conventions :
 *
 *   1. **Mode comes from the resource, never from an argument.** A key is
 *      pinned to one mode and the namespaces are disjoint upstream. A
 *      resource whose mode cannot be read, or whose service label is not
 *      that mode, is refused : the risk qualifier (label) and the API key
 *      (mode) must be the same fact.
 *   2. **Only declared arguments.** An argument the tool's schema does not
 *      declare (`expand`, a Stripe parameter nobody classified) refuses the
 *      call (`undeclaredStripeArgument`) ; `execute` declines it with the
 *      same sentence.
 *   3. **Refund hierarchy** — `payment-intent[PI].charge[CH].refund.W`, with
 *      whichever of `charge` / `payment_intent` the call names.
 *   4. **Webhook secret as a synthetic entity** — `create_webhook_endpoint`
 *      emits both the endpoint write and the `secret.W` mint.
 *   5. **Customer PII overlay** — every read whose answer carries customer
 *      fields emits `customer[C].pii.R` next to its own slice : customers,
 *      invoices (`customer_email`, `customer_name`, `customer_address`),
 *      charges (`billing_details`, `receipt_email`), payment intents
 *      (`receipt_email`, `shipping`), and events, which embed whole objects,
 *      unless the `type` filter names a family without customer payload.
 *      The answer of a write is not modelled as a read.
 *   6. **subscription-create may charge immediately** — it emits the
 *      subscription write and a `payment-intent.W` (worst case).
 *   7. **An argument that changes the nature of a call adds its slice** —
 *      `update_subscription` scheduling a cancellation also emits `cancel.W`,
 *      `create_invoice` with `auto_advance` also emits `finalize.W`,
 *      `create_price` with `transfer_lookup_key` also emits a write on the
 *      price that loses its key (`product[*].price[*].W`).
 *   8. **Updating a webhook endpoint mints no secret** — Stripe returns the
 *      `whsec_*` at creation only, so `update_webhook_endpoint` emits the
 *      endpoint write alone ; listing endpoints reads no secret either.
 *
 * Identifiers coming from the arguments are read by `readIdArgs` (grammar
 * `stripeId` : one path segment, no dot segment, no separator, no escape) —
 * the function `execute` builds its request from ; a malformed id is
 * `denied`, never escaped. A missing optional id is the glob `*` (the call
 * touches an unknown member).
 */

import { type ClassifyOutcome, type Resource, type SliceSegment } from '@vaubaan/plugin-sdk';

import {
  name,
  ident,
  malformedStripeArgument,
  DECLARED_ARGUMENTS,
  undeclaredStripeArgument,
  unknownTool,
  readStripeSlices,
} from './call.ts';
import { modeOf, resolveStripeResource } from './resources.ts';

/** The root every slice of a call hangs from, or the reason the call has none. */
function rootOf(resource: Resource): readonly SliceSegment[] | { readonly denied: string } {
  const mode = modeOf(resource);
  if (!mode) return { denied: `account: cannot determine the test/live mode of '${resource.ref}'` };
  if (resource.env !== mode) {
    return {
      denied: `account: '${resource.ref}' is a ${mode}-mode resource but its service label is not '${mode}'`,
    };
  }
  return [name('account'), ident(resource.ref), name('mode'), ident(mode)];
}

export function classifyStripe(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome {
  if (!DECLARED_ARGUMENTS.has(tool)) return { denied: unknownTool(tool) };
  const undeclared = undeclaredStripeArgument(tool, args);
  if (undeclared !== null) return { denied: undeclared };
  const malformed = malformedStripeArgument(tool, args);
  if (malformed !== null) return { denied: malformed };

  const target = resolveStripeResource(args, resources);
  if ('denied' in target) return target;
  const root = rootOf(target.resource);
  if ('denied' in root) return root;
  return readStripeSlices(tool, args, root);
}
