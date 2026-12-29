---
title: Plugin handbooks — index
tracks:
  - plugins/*/src/actions.yaml
  - plugins/*/src/resource-types.ts
  - plugins/*/src/parts.ts
  - plugins/*/src/index.ts
  - apps/gateway/src/server/accounts/shipped-services.test.ts
  - apps/website/src/content/resource-trees.ts
last_reviewed: 2026-12-23
---

# Plugin handbooks

One handbook per plugin (`plugins/<id>`): where to start, the invariants of the split a reviewer
checks, upstream traps, what to set up at the service, debug. Tools, resource types, actions and
the split are read in `src/tools.ts`, `src/resource-types.ts`, `src/actions.yaml` and
`src/parts.ts`. Model: spec [`gateway-risk-model.md`](../../spec/gateway-risk-model.md) and
[`vaubaan-gateway.md`](../../spec/vaubaan-gateway.md) §5; contract:
[plugin-sdk](../plugin-sdk.md), [porting to SDK 6](../plugin-sdk-6-porting.md); new plugin:
[`plugins/README.md`](../../../plugins/README.md).

## Rules every plugin follows (not repeated per handbook)

- **Resource types** in `src/resource-types.ts`: a tree from one root, the account itself
  ([ADR](../../decisions/a-plugin-declares-its-resource-tree-from-root.md)). A place the service
  names (Vercel's environments, Stripe's modes) is a type of its own or a **rule field** of a
  type, never a qualifier of an action ([porting guide](../plugin-sdk-6-porting.md), step 1). A
  build that declares no resource types is refused as built before labels and replaced at the
  start, never run as it is ([plugin-loading](../plugin-loading.md)).
- **Actions** in `src/actions.yaml`, loaded with
  `loadActionsYaml(catalogPathNextTo(import.meta.url, 'actions.yaml'), resourceTypes)`: each id
  `<service>.<name>`, once, on exactly one declared type, with a label, a reason, its five facts
  (reversibility, blast, data, cost, visibility) and a `default_limit`; `rate_ceiling` (optional)
  is the service's speed, answered `rate-limited`, never a user's right. No fallback, no
  qualifier, no group: an act the plugin cannot name is refused by the plugin
  ([`actions.ts`](../../../packages/plugin-sdk/src/actions.ts),
  [ADR](../../decisions/plugin-sdk-6-declares-resource-types-actions-and-parts.md)). An action id
  is never renamed nor removed: `deprecated: true`, with `replaced_by` when a successor exists.
- **Default limits** follow the use cases of `src/demo.ts`: each action they reach has the
  `suggestedLimit` `assertUseCases` returns; one no use case reaches keeps the limit it was
  ported with ([porting guide](../plugin-sdk-6-porting.md), "Default limits").
- **The split**: `parts(tool, args, resources, account?)` is pure and turns a call into parts
  (one resource type, resource and action each) or `{ declined }`; `toolActions` maps each tool
  to the actions its parts may carry. A call it cannot place is declined, never given a broader
  part. Every sample of `src/examples.ts` is split by `definePlugin`, and `assertPartsCoverage`
  holds every action of every tool reached by a sample of that tool.
- **What is executed is what was split**: one reader per plugin, shared by `parts` and
  `execute`; an identifier outside its grammar is refused, never escaped
  ([ADR](../../decisions/plugin-identifiers-one-grammar-for-classify-and-execute.md));
  `assertIdentifiersRefused` runs both on hostile values.
- Undeclared arguments are refused in `parts` and again in `execute` when the executor forwards
  its arguments (`undeclaredArgumentDenial`); a plugin that builds each request field by field
  ignores them.
- **A refusal of `parts` names no resource and counts none**: it sees every resource of the
  account, the mission's and the others (`assertDeclinesTellNothing`;
  [porting guide](../plugin-sdk-6-porting.md), "What a refusal of parts() says").
- What the executor declines is an `isError` result marked `declined`, carrying the reason
  (`ExecutorRefusal`, `refusalResult`); a service failure is thrown: 401/403
  `UpstreamAuthError`, other statuses `UpstreamHttpError`.
- An action, resource type or split change updates the handbook in the same pull request and
  bumps the plugin `version` (the guide's
  [versions](https://vaubaan.com/docs/plugins-guide/sign-and-deploy#versions)). A stricter split,
  or an executor refusing what it forwarded, is breaking (major; minor before 1.0).
- Each handbook opens on its plugin's **resource tree**, between `<!-- resource-tree:begin -->` and
  `<!-- resource-tree:end -->`, in the model's twelve words: each line a resource type, ▸ the
  actions on it. Rendered from `src/resource-types.ts` and `src/actions.yaml` by
  `npx tsx apps/website/scripts/resource-trees.ts` (`apps/website/src/content/resource-trees.ts`),
  never edited by hand; `resource-trees.test.ts` fails when a block no longer matches. A new
  plugin's handbook gets its block from the same command. Each type hangs from its parent; a
  deprecated action is left out.

## Index

| Plugin              | Handbook                                     | Credential | In one line                                                             |
| ------------------- | -------------------------------------------- | ---------- | ----------------------------------------------------------------------- |
| Asana               | [`asana.md`](./asana.md)                     | `api-key`  | Personal access token; one resource per project, task proven in it.     |
| Axonaut             | [`axonaut.md`](./axonaut.md)                 | `api-key`  | User API key; one resource, the account; flat records.                  |
| Brevo               | [`brevo.md`](./brevo.md)                     | `api-key`  | Recipients decided by their labels, as Resend; campaigns to one list.   |
| CalDAV Calendar     | [`caldav.md`](./caldav.md)                   | `api-key`  | App password over Basic auth to any CalDAV server; not Google.          |
| Cloudflare DNS      | [`cloudflare-dns.md`](./cloudflare-dns.md)   | `api-key`  | Zone-scoped token; critical-record overlay.                             |
| Context7            | [`context7.md`](./context7.md)               | `api-key`  | Rewrap of mcp.context7.com; one resource per key.                       |
| Fly.io              | [`fly.md`](./fly.md)                         | `api-key`  | Organization token; image guard, fresh snapshot, secrets masked.        |
| GitHub              | [`github.md`](./github.md)                   | `api-key`  | Fine-grained token; also the agents' git remote.                        |
| GitHub Organization | [`github-org.md`](./github-org.md)           | `api-key`  | Fine-grained token; one organization's Actions secrets and variables.   |
| GitHub Projects     | [`github-projects.md`](./github-projects.md) | `api-key`  | Fine-grained token; one organization project per account.               |
| Gmail               | [`gmail.md`](./gmail.md)                     | `api-key`  | App password over IMAP; sends over SMTP.                                |
| Google Calendar     | [`google-calendar.md`](./google-calendar.md) | `oauth2`   | Calendar REST API v3; OAuth client held by a broker.                    |
| Google Drive        | [`google-drive.md`](./google-drive.md)       | `oauth2`   | Drive API v3; list, search, read as text, upload, no share or delete.   |
| Meta Ads            | [`meta-ads.md`](./meta-ads.md)               | `api-key`  | System User token; budget and bid ceilings set by the owner.            |
| Miro                | [`miro.md`](./miro.md)                       | `oauth2`   | Rewrap of Miro's MCP; OAuth client registered by the gateway.           |
| Mux                 | [`mux.md`](./mux.md)                         | `api-key`  | Access token over one environment; stream keys withheld.                |
| Notion              | [`notion.md`](./notion.md)                   | `oauth2`   | Rewrap of Notion's MCP as the person; one resource per teamspace.       |
| OneDrive            | [`onedrive.md`](./onedrive.md)               | `oauth2`   | Graph `/me/drive`; list, search, read text, upload, no share or delete. |
| Outlook             | [`outlook.md`](./outlook.md)                 | `oauth2`   | Mail and calendar over Microsoft Graph; OAuth client held by a broker.  |
| PostHog             | [`posthog.md`](./posthog.md)                 | `api-key`  | Personal API key and region; one resource per project, REST not MCP.    |
| Railway             | [`railway.md`](./railway.md)                 | `api-key`  | Workspace or account token; services bound to their project.            |
| Resend              | [`resend.md`](./resend.md)                   | `api-key`  | Recipients under the sending domain, decided by their labels.           |
| S3-compatible       | [`s3.md`](./s3.md)                           | `api-key`  | Access key at any S3 endpoint; one resource per bucket, read links.     |
| SSH                 | [`ssh.md`](./ssh.md)                         | `ssh-key`  | Pinned host key; command classes.                                       |
| Stripe              | [`stripe.md`](./stripe.md)                   | `api-key`  | One resource per mode (test / live).                                    |
| Supabase            | [`supabase.md`](./supabase.md)               | `api-key`  | Management API; `execute_sql` read-only.                                |
| Upstash Redis       | [`upstash-redis.md`](./upstash-redis.md)     | `api-key`  | Databases under the account, labelled by their owner only.              |
| Vaubaan             | [`vaubaan.md`](./vaubaan.md)                 | `host`     | The gateway's own management tools; one click, bound by the host.       |
| Vercel              | [`vercel.md`](./vercel.md)                   | `api-key`  | Projects, each holding its environments as resources.                   |

## Revoking an account: what happens at the service

Revoking erases the credential and, where the service documents an endpoint, withdraws the grant
there too ([accounts](../accounts.md),
[ADR](../../decisions/provider-side-revocation-on-connection-revoke.md)). An endpoint enters this table only once read in the
service's documentation through Context7, never from memory.

| Service         | Withdrawn by the gateway                                                                                                            | Otherwise, by hand                                                                                           |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Asana           | no                                                                                                                                  | Asana developer console, Personal access tokens: delete the gateway's token                                  |
| Google Calendar | **yes** — `POST /revoke` with the refresh token, relayed by the OAuth broker to Google                                              | Google Account, Security, third-party apps with account access                                               |
| Google Drive    | **yes** — the refresh token revoked at Google, through the client serving `google`                                                  | Google Account, Security, third-party apps with account access                                               |
| Miro            | no                                                                                                                                  | Miro profile settings, apps allowed: remove "Vaubaan Gateway"                                                |
| Outlook         | no — Microsoft offers no endpoint to revoke one refresh token; the broker's `/revoke` calls nothing and the gateway erases its copy | Microsoft account: Privacy → App access (personal) or My Apps → manage apps (work): remove the gateway's app |
| OneDrive        | no — as Outlook: Microsoft has no endpoint for one refresh token; the gateway erases its copy                                       | Microsoft account: Privacy → App access (personal) or My Apps → manage apps (work): remove the gateway's app |
| Axonaut         | no                                                                                                                                  | regenerate the API key in Axonaut, Settings (Paramètres), API                                                |
| SSH             | no                                                                                                                                  | remove the account's public key from `authorized_keys` on the host                                           |
| every other     | no, on purpose: a pasted key or app password                                                                                        | delete it at the service; the gateway erases its copy and deletes nothing there                              |

- Keys are not withdrawn on purpose: a person created them and may use them elsewhere. GitHub's
  `POST /credentials/revoke` is a leak-report endpoint (403 on an authenticated call); no endpoint
  deleting a Supabase or Railway personal token exists.
- Each plugin's "by hand" sentence is its `manualRevocation`, shown in the disconnect dialog.
  `shipped-services.test.ts` pins which plugins declare an endpoint: adding one changes the test
  and this table in the same commit.
