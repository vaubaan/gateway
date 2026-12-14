# `@vaubaan/plugin-brevo`

Email through [Brevo](https://www.brevo.com) as a Vaubaan Gateway plugin, **email only**:
transactional sends classified by **who the email goes to**, batches, contact lists and their
contacts, and campaigns drafted then sent — with **one resource per sending domain and one per
contact list**. The model is the Resend plugin's.

- **What it lets an agent do, permission by permission**: its page,
  [vaubaan.com/plugins/brevo](https://vaubaan.com/plugins/brevo) — the data model, every
  permission and its five facts, the macro-actions and what each trust level does with them, the
  tools, and how to connect an account. Generated from this folder; nothing here repeats it.
- **What it does not cover**: every channel but email, and Brevo's coupons and e-commerce (coupon
  collections, products, orders): no tool reaches them. The full list is the spec's §9.
- **How it is modelled, and why**: spec [`docs/spec/brevo.md`](../../docs/spec/brevo.md), handbook
  [`docs/handbook/services/brevo.md`](../../docs/handbook/services/brevo.md).
- **Writing or changing a plugin**: the [author's guide](https://vaubaan.com/docs/plugins-guide);
  for the plugins of this repository, [`plugins/README.md`](../README.md).

## Tests

```bash
npx vitest run plugins/brevo
```

No test calls the service, and none needs a credential.
