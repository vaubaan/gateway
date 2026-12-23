# `@vaubaan/plugin-github`

GitHub plugin for Vaubaan Gateway. One account is **one repository** (`owner/repo`, named on the
connect form) and a **fine-grained personal access token** made for it; its items are the
repository's **branches** (`owner/repo:main`), and another repository is another account. A mission
picks branches, by name or by label; the rights of their labels say which actions it may take.
An account made before the form named its repository is not served until it is
reconnected (handbook, "Outside the repo").

- **What it lets an agent do, permission by permission**: its page,
  [vaubaan.com/plugins/github](https://vaubaan.com/plugins/github) — the resource tree, every action
  and its five facts, the tools, and how to connect an account. Generated from this folder; nothing
  here repeats it.
- **How it is modelled, and why**: handbook
  [`docs/handbook/services/github.md`](../../docs/handbook/services/github.md).
- **Writing or changing a plugin**: the
  [author's guide](https://vaubaan.com/docs/plugins-guide); for the plugins of this repository,
  [`plugins/README.md`](../README.md).

## Tests

```bash
npx vitest run plugins/github
```

No test calls the service, and none needs a credential.
