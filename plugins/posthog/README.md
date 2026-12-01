# `@vaubaan/plugin-posthog`

Product analytics through [PostHog](https://posthog.com) as a Vaubaan Gateway plugin: dashboards,
insights, experiments and error issues to read, SQL over the raw events, analyses to save, and
feature flags to change — with **one resource per PostHog project**, so a mission reads the staging
project freely and changes the production project's flags under approval.

- **What it lets an agent do, permission by permission**: its page,
  [vaubaan.com/plugins/posthog](https://vaubaan.com/plugins/posthog) — the data model, every
  permission and its five facts, the macro-actions and what each trust level does with them,
  the tools, and how to connect an account. Generated from this folder; nothing here repeats it.
- **How it is modelled, and why**: spec [`docs/spec/posthog.md`](../../docs/spec/posthog.md),
  handbook [`docs/handbook/services/posthog.md`](../../docs/handbook/services/posthog.md).
- **Writing or changing a plugin**: the
  [author's guide](https://vaubaan.com/docs/plugins-guide); for the plugins of this repository,
  [`plugins/README.md`](../README.md).

## Tests

```bash
npx vitest run plugins/posthog
```

No test calls the service, and none needs a credential.
