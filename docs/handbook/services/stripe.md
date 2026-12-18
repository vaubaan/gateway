---
title: Stripe plugin
tracks:
  - plugins/stripe/src/
  - plugins/stripe/README.md
last_reviewed: 2026-12-16
---

# Stripe plugin — handbook

`@vaubaan/plugin-stripe`: one account holds an optional test key and an optional live key;
discovery writes one resource per mode (`acct_…/test`, `acct_…/live`).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
account  · root, the account itself
│  (no action: nothing reaches the account)
└─ mode  · sorted by by hand; rule field: test, live (given by the service)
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
- **Nothing reaches the root** (SDK 5.0, ADR
  [a-plugin-declares-its-resource-tree-from-root](../../decisions/a-plugin-declares-its-resource-tree-from-root.md)):
  the root word is "account". Balance, events, webhook endpoints and payouts look account-wide but
  Stripe keeps each per mode, so every group and the fallback (`levels: [mode]`) sit at `mode`.
  The fallback keeps its catch-all `stripe.[**].W`: the SDK requires it of every fallback, and
  every write slice is rooted at `account[…].mode[…]` anyway.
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
