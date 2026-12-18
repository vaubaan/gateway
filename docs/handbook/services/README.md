---
title: Plugin handbooks — index
tracks:
  - plugins/*/src/risk-catalog.yaml
  - plugins/*/src/index.ts
  - apps/gateway/src/server/accounts/shipped-services.test.ts
  - apps/website/src/content/resource-trees.ts
last_reviewed: 2026-12-16
---

# Plugin handbooks

One handbook per plugin (`plugins/<id>`): where to start, the classification invariants a reviewer
checks, upstream traps, what to set up at the service, debug. Tools, slices, risks and macro-actions are
read in `src/tools.ts`, `src/classify.ts` and `src/risk-catalog.yaml`. Model: spec
[`gateway-risk-model.md`](../../spec/gateway-risk-model.md) and
[`vaubaan-gateway.md`](../../spec/vaubaan-gateway.md) §5; contract:
[plugin-sdk](../plugin-sdk.md); new plugin: [`plugins/README.md`](../../../plugins/README.md).

## Rules every plugin follows (not repeated per handbook)

- The catalog is loaded with `catalogPathNextTo`; exactly one `<id>.uncategorized-write` fallback,
  `fallback: true`, in no macro-action; a risk id is deprecated (`replaced_by`), never deleted.
- A creator ticks macro-actions at a trust level (risk model §4.6); the persisted policy is always
  the explicit list of risk ids. A catalog has no `presets` (retired).
- Every entry but the fallback and deprecated ones is in exactly one macro-action, unqualified,
  with a base budget; a new entry joins one in the same pull request
  ([ADR](../../decisions/macro-actions-and-trust-levels-prefill-the-policy.md)).
- **What is executed is what was classified**: one reader per plugin, shared by `classify` and
  `execute`; an identifier outside its grammar is refused, never escaped; one the slice grammar
  cannot carry is classified `[*]`
  ([ADR](../../decisions/plugin-identifiers-one-grammar-for-classify-and-execute.md)).
- Undeclared arguments are refused in `classify` and again in `execute` when the executor forwards
  its arguments; a plugin that builds each request field by field ignores them.
- What the executor declines is an `isError` result carrying the reason (no `upstream_error` in the
  audit); a service failure is thrown: 401/403 `UpstreamAuthError`, other statuses
  `UpstreamHttpError`.
- A catalog qualifies a risk **only by a service label its `paths.ts` declares** (risk model §4.4):
  Vercel's `prod`/`preview`/`development` (read on the path), Stripe's `test`/`live` (given at
  discovery). Every other catalog is unqualified, each risk carrying the vector of its worst place
  (production); the owner's labels choose a mission's holding and trust levels, never a risk. A
  label-scoped risk runs only on an item carrying a label its entry lists (`action-not-granted`
  otherwise). A word that is no service label is refused by `definePlugin`; a build made
  before labels is replaced at the start, never run as it is (handbook plugin-loading).
- A catalog, classifier or macro-action change updates the handbook in the same pull request and bumps
  `catalog_version` and the plugin `version` (the guide's [versions](https://vaubaan.com/docs/plugins-guide/sign-and-deploy#versions)). A stricter
  classification, or an executor refusing what it forwarded, is breaking (major; minor before 1.0).
- Each handbook opens on its plugin's **resource tree**, between `<!-- resource-tree:begin -->` and
  `<!-- resource-tree:end -->`, in the model's twelve words: each line a resource type, ▸ the
  actions on it. Rendered from `src/paths.ts` and the catalog by
  `npx tsx apps/website/scripts/resource-trees.ts` (`apps/website/src/content/resource-trees.ts`),
  never edited by hand; `resource-trees.test.ts` fails when a block no longer matches. A new
  plugin's handbook gets its block from the same command. On an SDK 5 declaration, the actions of
  a type are the risks of the macro-actions at its level, and the levels above the first one a
  mission picks labels of are folded into root.

## Index

| Plugin              | Handbook                                     | Credential | In one line                                                             |
| ------------------- | -------------------------------------------- | ---------- | ----------------------------------------------------------------------- |
| Asana               | [`asana.md`](./asana.md)                     | `api-key`  | Personal access token; one resource per project, task proven in it.     |
| Axonaut             | [`axonaut.md`](./axonaut.md)                 | `api-key`  | User API key; one resource, the account; flat records.                  |
| Brevo               | [`brevo.md`](./brevo.md)                     | `api-key`  | Resend's recipient zones on Brevo; email only, campaigns to one list.   |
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
| Resend              | [`resend.md`](./resend.md)                   | `api-key`  | Recipient zones from the domain resource.                               |
| SSH                 | [`ssh.md`](./ssh.md)                         | `ssh-key`  | Pinned host key; command classes.                                       |
| Stripe              | [`stripe.md`](./stripe.md)                   | `api-key`  | One resource per mode (test / live).                                    |
| Supabase            | [`supabase.md`](./supabase.md)               | `api-key`  | Management API; `execute_sql` read-only.                                |
| Upstash Redis       | [`upstash-redis.md`](./upstash-redis.md)     | `api-key`  | Env from the owner's database label.                                    |
| Vaubaan             | [`vaubaan.md`](./vaubaan.md)                 | `host`     | The gateway's own management tools; one click, bound by the host.       |
| Vercel              | [`vercel.md`](./vercel.md)                   | `api-key`  | Service labels read on the path (the `env[<label>]` segment).           |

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
