# `@vaubaan/plugin-github-org`

One GitHub organization's Actions secrets and variables, and which of its repositories read
each, over GitHub's REST API (`/orgs/{org}/actions/secrets|variables/…`). Separate from the
GitHub plugin, whose account is one repository.

- **What it lets an agent do, permission by permission**: its page,
  [vaubaan.com/plugins/github-org](https://vaubaan.com/plugins/github-org) — the data model, every
  permission and its five facts, the macro-actions and what each trust level does with them,
  the tools, and how to connect an account. Generated from this folder; nothing here repeats it.
- **How it is modelled, and why**: handbook
  [`docs/handbook/services/github-org.md`](../../docs/handbook/services/github-org.md).
- **Writing or changing a plugin**: the
  [author's guide](https://vaubaan.com/docs/plugins-guide); for the plugins of this repository,
  [`plugins/README.md`](../README.md).

## Tests

```bash
npx vitest run plugins/github-org
```

No test calls the service, and none needs a credential.
