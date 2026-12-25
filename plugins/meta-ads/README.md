# `@vaubaan/plugin-meta-ads`

Meta ads (Facebook and Instagram, Marketing API) as a Vaubaan Gateway plugin: campaigns, ad sets,
ads and results to read, pausing, daily budgets and bids changed **within the ceilings the owner
sets on each ad account**, whole campaigns prepared paused (ad sets, images and videos, creatives,
ads) under the Pages the mission picks, and a launch under the highest permission.
The person connects with a System User token of their own Business Manager.

- **What it lets an agent do, permission by permission**: its page,
  [vaubaan.com/plugins/meta-ads](https://vaubaan.com/plugins/meta-ads) — the resource tree, every
  action and its five facts, the tools, and how to connect an account. Generated from this folder;
  nothing here repeats it.
- **How it is modelled, and why**: spec [`docs/spec/meta-ads.md`](../../docs/spec/meta-ads.md),
  handbook [`docs/handbook/services/meta-ads.md`](../../docs/handbook/services/meta-ads.md).
- **Writing or changing a plugin**: the [author's guide](https://vaubaan.com/docs/plugins-guide);
  for the plugins of this repository, [`plugins/README.md`](../README.md).

## Tests

```bash
npx vitest run plugins/meta-ads
```

No test calls the service, and none needs a credential.
