---
title: Stripe plugin
tracks:
  - plugins/stripe/src/
  - plugins/stripe/README.md
  - plugins/stripe/porting/
last_reviewed: 2026-12-18
---

# Stripe plugin — handbook

`@vaubaan/plugin-stripe`: one account holds an optional test key and an optional live key;
discovery writes one resource per mode (`acct_…/test`, `acct_…/live`).

> 5.x tree, regenerated when 5.x is removed; the SDK 6 tree is under Invariants.

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
account  · root, the account itself
│  (no action: nothing reaches the account)
└─ mode  · sorted by by hand
   │  ▸ Read catalog (products, prices, coupons, promotion codes)
   │  ▸ Read billing history (subscriptions, invoices, charges, payment intents)
   │  ▸ Read balance, ledger and events (cash position)
   │  ▸ Read customer PII (email, name, address, phone)
   │  ▸ Create / update products, prices, coupons, promotion codes
   │  ▸ Read webhook endpoints (URL, events, status)
   │  ▸ Create / update / delete a webhook endpoint configuration
   │  ▸ Mint a webhook signing secret (create_webhook_endpoint)
   │  ▸ Create a subscription (may charge immediately)
   │  ▸ Update a subscription (plan, quantity, pause, metadata)
   │  ▸ Create a draft invoice (no customer notification)
   │  ▸ Finalize an invoice (locks it, notifies, attempts collection)
   │  ▸ Create a refund (real money out of the merchant account)
   │  ▸ Create a payout (moves the balance to the bank account on file)
   │  ▸ Cancel a subscription (stops future charges)
   │  ▸ Void a finalized invoice (cannot be undone)
   │  ▸ Delete a customer (cancels its subscriptions, cannot be undone)
   │  ▸ Uncategorized Stripe write
   └─ customer
```

<!-- resource-tree:end -->

## Start here

- [`src/resources.ts`](../../../plugins/stripe/src/resources.ts) — the mode of a resource,
  `resolveStripeResource`, the id grammars.
- [`src/classify.ts`](../../../plugins/stripe/src/classify.ts) — pure; slices rooted at
  `account[<ref>].mode[<mode>]`.
- [`src/execute.ts`](../../../plugins/stripe/src/execute.ts) — `ROUTES`, form-urlencoded bodies,
  discovery.
- [`src/parts.ts`](../../../plugins/stripe/src/parts.ts) — SDK 6: the parts of a call, from the
  same `readStripeSlices` as `classify`; [`src/actions.yaml`](../../../plugins/stripe/src/actions.yaml)
  and [`src/resource-types.ts`](../../../plugins/stripe/src/resource-types.ts) declare what they name.

## Invariants

- **The mode comes from the key, never from the label**: `modeOf` reads the ref suffix, then
  `metadata.mode`; `execute` picks the key from the mode. A resource whose mode cannot be read is
  refused in classify and execute.
- **The service label must equal the mode**: `test` and `live` are service labels (`paths.ts`, level
  `mode`, given at discovery as `Resource.env` from the key's mode, as migration 0048 wrote them);
  every risk is label-scoped on `[test, live]` and the engine qualifies from that label, so the
  classifier refuses a resource whose label is absent or differs, and a live call is never judged
  as `stripe[test].…`. Both layers are pinned in `policy.test.ts`; the owner cannot give or take a
  service label.
- The fallback is label-scoped too, so a mission on the test mode never accepts a live write.
- **A call names its mode** (SDK 6): `account` (`acct_…/live`) is required and never deduced,
  even when one mode alone is known. A refusal names and counts no mode and sends to the mission's
  catalog (`GET /mcp/catalog`). The 5.x qualifiers live and test convert through
  [`porting/qualifiers.yaml`](../../../plugins/stripe/porting/qualifiers.yaml) to the labels of
  the mode field (`assertQualifiers`); `paths.ts` declares no service label any more.
- **SDK 6: the mode is a rule field, never a qualifier.** The root is the Stripe account
  (`acct_…`, listed first by discovery); each mode is a resource under it (`acct_123/live`) with
  the rule field `mode`, read from the ref the key fixes, and given again on every part
  (`fields: { mode }`). The default rules put live in `live` and test in `test`, with no rights.
  A qualified 5.x id a store holds (`stripe[live].refund-create`) is rewritten through its base id
  by the release's migration of rights. The 5.x `env` check stays in `classify` until the host
  switches.
- **Nothing reaches the root**: balance, events, webhook endpoints and payouts look account-wide
  but Stripe keeps each per mode, so every action sits on `mode`. Both keys name the same account;
  the first key read names the root.
- **What the 5.x patterns covered is kept** (`actionsOfSlice`): customer fields in an answer also
  touch `read-billing-history`, a subscription created or cancelled also touches
  `subscription-update`. The sdk6 test checks every sample against the 5.x classifier, so the port
  widens no label. Porting table: every id is kept but the fallback `stripe.uncategorized-write`
  (`tombe`).
- **Only declared arguments**: the classifier and the executor refuse any key the tool does not
  declare (`undeclaredStripeArgument`, the SDK's `undeclaredArgumentDenial`); declaring a property
  means deciding its cost in `classify.ts`.
- **Customer PII overlay**: every read whose answer carries customer fields (invoices, charges,
  payment intents, events embedding their object) also emits `customer[C].pii.R`, so billing history
  is grantable without identities. `list_events` drops it only for a `type` naming a family without
  customer payload.
- **Only "absent or an explicit no" avoids the stronger slice**: a `cancel_at_period_end` other than
  `false` or a non-empty `cancel_at` makes an update a cancellation; `auto_advance` other than
  `false` makes `create_invoice` a finalization. `execute` sends `auto_advance=false` when unset,
  whatever the account's API version defaults to.
- **An argument that changes the nature of a call adds its slice** (`classify.ts` rule 7):
  `transfer_lookup_key` on `create_price` also writes `product[*].price[*]`, the price that loses
  the key. `tax_behavior` outside inclusive/exclusive/unspecified and a `lookup_key` over 200
  characters are refused by classify and execute alike (`malformedStripeArgument`).
- **Only creation mints a webhook secret**: `update_webhook_endpoint` emits the endpoint write
  alone; its answer and `list_webhook_endpoints`'s have any `secret` field dropped
  (`withoutWebhookSecret`), whatever Stripe sends.
- **A coupon's restriction is set at creation only**: Stripe refuses `applies_to` on an update.
  `create_coupon` forwards `applies_to` as it is, so `malformedStripeArgument` lets through
  `products` alone, a non-empty list of `stripeId` ids; naming products touches no product
  slice (the coupon is the only object written). `redeem_by`, `max_redemptions` and
  `duration_in_months` must be whole numbers above zero.
- **`applies_to` is expandable**: Stripe leaves it out of a coupon unless asked. The routes of
  `create_coupon`, `retrieve_coupon` and `list_coupons` send `expand[]` by default
  (`data.applies_to` on the list); the agent cannot pass `expand` itself.
- Coupons cannot be deactivated at Stripe: only `name` and `metadata` change. To stop a discount,
  deactivate its promotion codes (`update_promotion_code`, `active: false`).
- `STRIPE_ID` must start with a letter or digit: `/customers/..` would reach `/v1/`. It also admits
  account-chosen ids (`SUMMER-25`)
  ([ADR](../../decisions/plugin-identifiers-one-grammar-for-classify-and-execute.md)).

## Use cases and default limits

The test kit replays the use cases of [`src/demo.ts`](../../../plugins/stripe/src/demo.ts) on an invented account with a test and a live mode
and counts the calls of a busy working day per action (`tests/unit/sdk6.test.ts`): a heavy day,
not an average one, and every action reached by at least one use case. Each default limit is that
day times the headroom of the action's row (risk model §4.6: about twice the day for a harmless
read, tight for an act that cannot be repaired), rounded up to the next number of 1, 2, 3, 4, 5, 6,
8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100…: ×2 in row 1 (harmless), ×1.5 in row 2 (worth a
look), ×1.25 in row 3 (repairable at a price), ×1 in row 4 (cannot be repaired). The templates then
multiply it by 1, 3 or 10 (Careful, Trusting, Autonomous), so a low default stays workable. The
rate ceilings are the 5.x rate limits, unchanged: they protect the service's API, never a user's
right.

Use cases (runs per busy day): look up a customer, their subscription, invoices and payments to answer a ticket (12), refund a customer charged twice (3), move a customer to the yearly plan, or schedule the end of a subscription (4), pause the collection of one subscription and cancel another at once (2), start a subscription for a customer who signed by phone (2), draft an invoice for an extra service, finalize it, or void a wrong one (3), create a winter coupon and its promotion code, in test first (2), add a product and its price, then rename it (1), read the balance, the day’s events and payment intents for the books (2), pay the available balance out to the bank (1), delete a customer who asked to be forgotten (1), point a new webhook endpoint at the app in test, then narrow its events (1).

| Action                                                                                                   | Row | Busy day | Default limit |
| -------------------------------------------------------------------------------------------------------- | --- | -------- | ------------- |
| Read catalog (products, prices, coupons, promotion codes) (`stripe.read-catalog`)                        | 2   | 11       | 20 per day    |
| Read billing history (subscriptions, invoices, charges, payment intents) (`stripe.read-billing-history`) | 2   | 68       | 120 per day   |
| Read customer PII (email, name, address, phone) (`stripe.read-customer-pii`)                             | 2   | 56       | 100 per day   |
| Read balance, ledger and events (cash position) (`stripe.read-balance`)                                  | 2   | 7        | 12 per day    |
| Create / update products, prices, coupons, promotion codes (`stripe.catalog-write`)                      | 2   | 10       | 15 per day    |
| Create a subscription (may charge immediately) (`stripe.subscription-create`)                            | 3   | 2        | 3 per day     |
| Update a subscription (plan, quantity, pause, metadata) (`stripe.subscription-update`)                   | 3   | 14       | 20 per day    |
| Cancel a subscription (stops future charges) (`stripe.subscription-cancel`)                              | 4   | 6        | 6 per day     |
| Create a draft invoice (no customer notification) (`stripe.invoice-create-draft`)                        | 1   | 3        | 6 per day     |
| Finalize an invoice (locks it, notifies, attempts collection) (`stripe.invoice-finalize`)                | 3   | 3        | 4 per day     |
| Void a finalized invoice (cannot be undone) (`stripe.invoice-void`)                                      | 4   | 3        | 3 per day     |
| Create a refund (real money out of the merchant account) (`stripe.refund-create`)                        | 4   | 3        | 3 per day     |
| Create a payout (moves the balance to the bank account on file) (`stripe.payout-create`)                 | 4   | 1        | 1 per day     |
| Delete a customer (cancels its subscriptions, cannot be undone) (`stripe.customer-delete`)               | 4   | 1        | 1 per day     |
| Create / update / delete a webhook endpoint configuration (`stripe.webhook-endpoint-write`)              | 2   | 2        | 3 per day     |
| Mint a webhook signing secret (create_webhook_endpoint) (`stripe.mint-webhook-secret`)                   | 2   | 1        | 2 per day     |
| Read webhook endpoints (URL, events, status) (`stripe.read-webhook-endpoints`)                           | 2   | 1        | 2 per day     |

## Traps

- A trailing `[**]` in the catalog matches zero identifiers too, so one slice can touch two entries
  (e.g. `subscription.W` touches create and update); `risk-catalog.test.ts` pins the sets.
- The answer of a write is not modelled as a read.
- `account` is consumed by the gateway, never sent.

## Outside the repo

- Paste the secret key of the sandbox (`sk_test_…`) and/or of live mode in their own fields; the
  guide asks for secret keys (a restricted key fails tool by tool). Checked at paste with
  `GET /v1/account` per key; a restricted key that may not read its account is refused.

## Debug

- `account: argument missing and the mission touches 2 Stripe resources` → the mission holds test
  and live; pass `account`.
- `this account has no live-mode key` → re-run discovery.
- `… is a live-mode resource but its service label is not 'live'` → service label and key mode diverge;
  re-run discovery.
- `list_invoices` refused with `read-customer-pii` missing → the PII overlay; `read-only` leaves it
  out.
- `uncategorized-write` missing → a catalog entry is missing.
