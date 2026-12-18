---
title: Fly.io plugin
tracks:
  - plugins/fly/src/
  - plugins/fly/README.md
  - apps/gateway/src/server/config/self-resources.ts
  - apps/gateway/src/server/requests/masked-arguments.ts
last_reviewed: 2026-12-16
---

# Fly.io plugin — handbook

`@vaubaan/plugin-fly`: native plugin on the Machines REST API (`https://api.machines.dev/v1`) and
the logs endpoint `fly logs` uses. Fly hosts no MCP server (`fly mcp server` is a local flyctl
process), hence native. The resource is a Fly app of the account's organization; its
labels are the owner's, never parsed from the name, and no risk depends on them: every write
carries the vector it had on production. Rules common to every plugin:
[services README](README.md).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
organization  · root, the account itself
│  ▸ List the apps and regions of the organization
│  ▸ Create an app in the organization
└─ app  · sorted by rules on name (`*-staging`) or by hand
   │  ▸ Read an app
   │  ▸ Read machines, volumes, snapshots, IP addresses and certificates
   │  ▸ List the names of the app secrets
   │  ▸ Read the app logs
   │  ▸ Change the image a machine runs
   │  ▸ Start, stop, restart, suspend or cordon a machine
   │  ▸ Resize a machine
   │  ▸ Take a volume snapshot
   │  ▸ Change automatic snapshots of a volume
   │  ▸ Request or re-check a certificate
   │  ▸ Run a command inside a machine
   │  ▸ Create a machine
   │  ▸ Set a machine configuration
   │  ▸ Create an empty volume
   │  ▸ Extend a volume
   │  ▸ Create a volume from a snapshot or another volume
   │  ▸ Allocate an IP address
   │  ▸ Set or remove app secrets
   │  ▸ Destroy a machine
   │  ▸ Destroy a volume
   │  ▸ Destroy an app
   │  ▸ Release an IP address
   │  ▸ Remove a certificate
   │  ▸ Uncategorized write
   └─ machine
      └─ volume
```

<!-- resource-tree:end -->

## Start here

- [`src/call.ts`](../../../plugins/fly/src/call.ts) — `readFlyCall`, shared by classify and
  execute; app resolution, image guard.
- [`src/identifiers.ts`](../../../plugins/fly/src/identifiers.ts) — one grammar per kind.
- [`src/execute.ts`](../../../plugins/fly/src/execute.ts) — requests, app identity, snapshot,
  lease, secret redaction, discovery.
- [`src/created.ts`](../../../plugins/fly/src/created.ts) — the app `create_app` made.

## Invariants

- **Nothing hands out a Fly credential**: `deploy_token`, `/tokens/*` (beyond the paste check),
  `/secretkeys/*`, custom certificate upload and organization-wide lists stay out.
- **The organization is the account's** `org_slug`, never an argument: `create_app` and
  discovery cannot leave it. It changes what a refusal or audit line says, never which risk is
  touched (every pattern matches `org[*]`).
- **App names are reused after destruction**: before every write the executor reads the app and
  declines when its id or organization differs from the recorded `app_id`, or none is recorded.
- **Image guard**: every image a call gives a machine (`deploy_image`, a config's `image`,
  `containers[].image`, `files[].image_config`) is `<repo>[:tag]@sha256:<64 hex>` under one of the
  account's `image_prefixes` (default `ghcr.io/vaubaan/gateway`) at a path boundary
  (`…/gateway-evil` refused, registry with a port refused). `image_prefixes` is an **account
  setting**, not a field of the key form ([ADR](../../decisions/account-settings-live-outside-the-key.md)):
  the owner changes it on the account's page, and classify (`ClassifyAccount.settings`) and execute
  (`ctx.settings`) both read it at each call. No copy sits on the apps: nothing to refresh.
- **Image changes need a fresh snapshot**: each mounted volume must have one from the last 60
  minutes; `deploy_image` and `scale_machine` write under a lease, released even on failure.
- **Secret values never come back**: `show_secrets` is no argument and every secret answer passes an
  allow-list (name, digest, dates, version); `set_secrets` values are
  [masked on the approval page](../../decisions/secret-arguments-masked-in-the-approval-view.md).
- `update_machine` takes a whole config a pure classifier cannot diff, so it is priced as config +
  image + guest. `exec` is one risk, `data: secret`, not classified by its text: on a gateway
  instance even a read reaches the master key.
- `create_app` without `network` is refused: the default network reaches every app of the org.
- Restores read from the same app only (source volume or snapshot listed under its volumes).

## Traps

- **The tree** (SDK 5.0, ADR
  [a-plugin-declares-its-resource-tree-from-root](../../decisions/a-plugin-declares-its-resource-tree-from-root.md)):
  the root word is "organization". Root holds `browse-org` (`read-org`: the regions, which hold no
  data of the organization, and the app list) and `create-apps` (`app-create`). `list_apps` reads
  the collection `org[o].app.R`, not `app[*]`: a pattern on `app[*]` also matches the wildcard
  ident, so it could not tell the list from one app. `get_app` (`org[o].app[<name>].R`) touches
  `fly.read-app` in `observe`, which carries the rights of `read-org`. Every other group and the
  fallback sit at `app`.
- `GET …/secrets?show_secrets=true` returns values (unlike `fly secrets list`).
- `POST …/lease` answers `{ status, data: { nonce, expires_at, owner, version } }`: the nonce is
  under `data` (fly-go's `MachineLease`), never at the top.
- Accounts connected before plugin 0.5.0 kept `image_prefixes` in the key form: that value is no
  longer read. Their owner sets the setting again on the account's page, or the default applies.
- Machines pick up new secrets only when next updated: `deploy_image` with the same image applies
  them.
- The logs endpoint is "not officially supported for external use, but mostly stable": a change
  breaks `get_logs` only.
- The machine config has no registry-credential field: a private GHCR image cannot be pulled.

## Outside the repo

- Fly's OAuth serves extension partners only: use an organization token, from the dashboard's
  Tokens page (`https://fly.io/tokens`, Create Organization token) or
  `fly tokens create org --org <slug> --expiry 2160h`, never `fly auth token`. No caveat is asked:
  the token reaches the whole organization and the missions narrow it (ADR
  one-place-to-authorize-services-token-first, amended 2026-10-31); no tool needs the admin
  features a `NoAdminFeatures` caveat would remove, so a person may still attenuate the token. The paste check (`GET /v1/tokens/current`) requires every macaroon to name the
  organization. Revoke in the dashboard or `fly tokens revoke`.
- **The Fly organization that hosts a gateway is never connected to that gateway**: an org token
  reaches every app and org-level calls are bound to no resource. Any other app to keep out of reach
  goes in `self_resources` as `fly:<app name>`.

## Debug

- "no app id is recorded for it" → refresh the account's resources.
- "the allowed images of this account are malformed" → the owner corrects the setting on the
  account's page.
- Deploy declined for a snapshot → `create_snapshot` on each mounted volume, wait, retry.
- Image refused → pin a digest, under a listed prefix.
- A write refused on a new app the mission did not create → the mission names its apps one by
  one; hold a label the app carries, or name it.
