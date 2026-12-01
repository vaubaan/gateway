# `@vaubaan/plugin-mux`

Video through [Mux](https://www.mux.com) as a Vaubaan Gateway plugin: videos, uploads, playback ids,
live streams and playback metrics — with **one account per Mux environment**, publishing a video
publicly and deleting one each under a permission of its own, and stream keys never shown to the
agent.

- **What it lets an agent do, permission by permission**: its page,
  [vaubaan.com/plugins/mux](https://vaubaan.com/plugins/mux) — the data model, every permission and
  its five facts, the macro-actions and what each trust level does with them, the tools, and how to
  connect an account. Generated from this folder; nothing here repeats it.
- **How it is modelled, and why**: spec [`docs/spec/mux.md`](../../docs/spec/mux.md), handbook
  [`docs/handbook/services/mux.md`](../../docs/handbook/services/mux.md).
- **Writing or changing a plugin**: the [author's guide](https://vaubaan.com/docs/plugins-guide);
  for the plugins of this repository, [`plugins/README.md`](../README.md).

## Tests

```bash
npx vitest run plugins/mux
```

No test calls the service, and none needs a credential.
