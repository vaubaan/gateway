---
title: Fly.io plugin
tracks:
  - plugins/fly/src/
  - plugins/fly/README.md
  - apps/gateway/src/server/config/self-resources.ts
  - apps/gateway/src/server/requests/masked-arguments.ts
last_reviewed: 2026-12-18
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

This tree is still the 5.x one, read from `src/paths.ts` and `src/risk-catalog.yaml`: the generator regenerates it from `resourceTypes` when 5.x is removed (lot 7, step 10). Until then the SDK 6 tree is in [SDK 6: parts, use cases and default limits](#sdk-6-parts-use-cases-and-default-limits).

## Start here

- [`src/call.ts`](../../../plugins/fly/src/call.ts) — `readFlyCall`, shared by classify and
  execute; app resolution, image guard.
- [`src/identifiers.ts`](../../../plugins/fly/src/identifiers.ts) — one grammar per kind.
- [`src/execute.ts`](../../../plugins/fly/src/execute.ts) — requests, app identity, snapshot,
  lease, secret redaction, discovery.
- [`src/created.ts`](../../../plugins/fly/src/created.ts) — the app `create_app` made.

## SDK 6: parts, use cases and default limits

The plugin declares SDK 6 beside its 5.x classifier, which goes when 5.x is removed
([porting guide](../plugin-sdk-6-porting.md)). The tree: **`organization`**, the root, listed
first by discovery with the constant ref `organization` and the account's org slug as its name
(the slug as a ref would be read by 5.x as an app wherever a slice names `org[<slug>]`); and
**`app`** under it. Machines, volumes, secrets, addresses and certificates are actions on the
app, not resources: Fly makes and destroys machines on every deploy, so no label could keep
them. Every app starts in `apps`, with no rights. `ownApps` (in `call.ts`) leaves the root out,
so a call naming `app: organization` is refused like any app outside the mission. An app tool
without `app` is refused, even on an organization of one app; no refusal names or counts an app:
`parts` sees every app of the organization, so a refusal repeats only what the agent gave and
points to `list_apps` (handbook plugin-sdk-6-porting, "What a refusal of parts() says").

[`src/parts.ts`](../../../plugins/fly/src/parts.ts) first runs `readFlyCall` (the reader
`execute` sends from, the image checked against the account's allowed prefixes) and declines what
it refuses with the same sentence. The organization's tools are one part on the root, a new app
naming itself (`creates`); every other call is parts on its app, one per thing it does, as the
5.x slices were (checked sample by sample against the 5.x classifier). The actions keep their
5.x ids; the catch-all `fly.uncategorized-write` drops (migration 0083's frozen inputs).

Use cases ([`src/demo.ts`](../../../plugins/fly/src/demo.ts), the invented Nordwind
organization), one agent operating a Vaubaan gateway app on a heavy working day; its image is
under the default allowed prefix, so no account setting is needed:

| Use case                                                        | Calls per run                                          | Runs |
| --------------------------------------------------------------- | ------------------------------------------------------ | ---- |
| Check the health of the gateway                                 | get app, list machines, get machine                    | 8    |
| Read the logs of the gateway to find an error                   | get logs                                               | 6    |
| Deploy a new version after a snapshot                           | create snapshot, deploy image, wait machine            | 2    |
| Restart a stuck machine and read its events                     | restart machine, list machine events                   | 2    |
| Rotate a secret                                                 | list secrets, set secrets                              | 1    |
| Remove a secret no version reads any more                       | unset secret                                           | 1    |
| Give a machine more memory                                      | scale machine                                          | 1    |
| Add a machine in a second region                                | create machine                                         | 1    |
| Change the configuration of a machine                           | update machine                                         | 1    |
| Run a command in a machine to check its data                    | exec machine                                           | 2    |
| Read the volume and grow it                                     | get volume, extend volume                              | 1    |
| Restore a volume from a snapshot, snapshots kept two weeks      | list snapshots, create volume (snapshot, retention)    | 1    |
| Keep the snapshots of a volume longer                           | update volume                                          | 1    |
| Give the gateway an address and a certificate for its domain    | allocate IP, list IPs, request, check, get certificate | 1    |
| Stop a machine and destroy it                                   | stop machine, destroy machine                          | 1    |
| Remove the certificate of an old domain and release its address | remove certificate, release IP                         | 1    |
| Create a preview app                                            | list regions, create app, list apps                    | 1    |
| Tear down an app: its volumes, then the app                     | list volumes, destroy volume, destroy app              | 1    |

**The rule of the default limits** (common to lot 8, from the risk model
[§4.6](../../spec/gateway-risk-model.md#46-rows-templates-and-default-limits)): the busy day of
the use cases (calls with a part of the action), times ×2 in row 1, ×1.5 in row 2, ×1.25 in
row 3, ×1 in row 4, rounded up to the next number of 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25,
30, 40, 50, 60, 80, 100, … The templates then multiply it by ×1, ×3 and ×10 (Careful,
Trusting, Autonomous). The rate ceilings are Fly's speed, unchanged.

| Action                   | Row | Busy day | Headroom | Default limit |
| ------------------------ | --- | -------- | -------- | ------------- |
| `read-org`               | 2   | 2        | ×1.5     | 3 per day     |
| `read-app`               | 1   | 8        | ×2       | 20 per day    |
| `read-runtime`           | 1   | 25       | ×2       | 50 per day    |
| `read-secret-names`      | 1   | 1        | ×2       | 2 per day     |
| `read-logs`              | 2   | 6        | ×1.5     | 10 per day    |
| `app-create`             | 2   | 1        | ×1.5     | 2 per day     |
| `app-destroy`            | 4   | 1        | ×1       | 1 per day     |
| `machine-create`         | 2   | 1        | ×1.5     | 2 per day     |
| `machine-config-write`   | 3   | 2        | ×1.25    | 3 per day     |
| `deploy`                 | 2   | 4        | ×1.5     | 6 per day     |
| `scale`                  | 3   | 2        | ×1.25    | 3 per day     |
| `machine-power`          | 2   | 3        | ×1.5     | 5 per day     |
| `machine-destroy`        | 3   | 1        | ×1.25    | 2 per day     |
| `machine-exec`           | 4   | 2        | ×1       | 2 per day     |
| `volume-create`          | 2   | 1        | ×1.5     | 2 per day     |
| `volume-restore`         | 3   | 1        | ×1.25    | 2 per day     |
| `volume-extend`          | 4   | 1        | ×1       | 1 per day     |
| `volume-backup-settings` | 2   | 2        | ×1.5     | 3 per day     |
| `volume-snapshot`        | 2   | 2        | ×1.5     | 3 per day     |
| `volume-destroy`         | 4   | 1        | ×1       | 1 per day     |
| `secret-write`           | 3   | 2        | ×1.25    | 3 per day     |
| `ip-write`               | 2   | 1        | ×1.5     | 2 per day     |
| `ip-release`             | 4   | 1        | ×1       | 1 per day     |
| `certificate-write`      | 2   | 2        | ×1.5     | 3 per day     |
| `certificate-remove`     | 3   | 1        | ×1.25    | 2 per day     |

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
