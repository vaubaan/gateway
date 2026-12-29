# `@vaubaan/plugin-s3`

Any S3-compatible bucket (Cloudflare R2, Tigris, Scaleway, OVH, Backblaze B2, MinIO…) as a Vaubaan
Gateway plugin: an agent puts a file in a bucket and hands another tool a **time-limited read
link** to it — never a write link nor the key — with listing, writing, linking and deleting each
under an action of its own.

- **What it lets an agent do, permission by permission**: its page,
  [vaubaan.com/plugins/s3](https://vaubaan.com/plugins/s3) — the resource tree, every action and
  its five facts, the tools, and how to connect an account. Generated from this folder; nothing here
  repeats it.
- **How it is modelled, and why**: ADR
  [`an-s3-bucket-hands-the-agent-read-links-only`](../../docs/decisions/an-s3-bucket-hands-the-agent-read-links-only.md),
  handbook [`docs/handbook/services/s3.md`](../../docs/handbook/services/s3.md).
- **Writing or changing a plugin**: the [author's guide](https://vaubaan.com/docs/plugins-guide);
  for the plugins of this repository, [`plugins/README.md`](../README.md).

## Tests

```bash
npx vitest run plugins/s3
```

No test calls the service, and none needs a credential.
