# `@vaubaan/plugin-template`

The scaffold a plugin starts from: a complete, working plugin for an
imaginary service (`template`: workspaces that hold widgets), written the way
the shipped plugins are. It loads, it passes the SDK test kit, and it is
never registered in the gateway.

**Starting a plugin?** Follow [`plugins/README.md`](../README.md) step by
step; it tells you when to copy this folder and what to change in each file.
After the copy, rewrite this README for your service, keeping the sections
below: they are the ones every shipped plugin documents (compare
[`plugins/cloudflare-dns/README.md`](../cloudflare-dns/README.md)).

Contract: [`plugin-contract-and-credential-spec`](../../docs/decisions/plugin-contract-and-credential-spec.md).
SDK handbook: [`docs/handbook/plugin-sdk.md`](../../docs/handbook/plugin-sdk.md).

## Files

| File                        | What goes in it                                                                                                                                |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`              | `@vaubaan/plugin-<id>`, the version (equal to `version` in `src/index.ts`), the SDK as the only runtime dependency.                            |
| `src/identity.ts`           | `SERVICE_ID`, the tool names derived from it (`TOOL`), the credential field name. The one place ids are written.                               |
| `src/resource-types.ts`     | The resource tree: the account at the root, each type under its parent, the fields a rule may test and the default rules.                      |
| `src/actions.yaml`          | The actions, each on one resource type, with its five facts, its default limit and its rate ceiling.                                           |
| `src/tools.ts`              | The MCP tools, named `<prefix><verb>_<noun>` (`template__list_widgets`), with their JSON input schema.                                         |
| `src/parts.ts`              | `(tool, args, resources) → parts`. The security-critical part: pure, fails closed, tested branch by branch.                                    |
| `src/call.ts`               | The argument readers `parts` and `execute` share (the workspace resolver), so a call runs where it was placed.                                 |
| `src/credential.ts`         | The `CredentialSpec`: the token page, the guide (steps, how wide to grant and why, permissions, expiry) and `verify`, the check at paste.      |
| `src/execute.ts`            | The calls to the service through the SDK's `httpJson`, with the credential the gateway hands over, and `discoverResources`.                    |
| `src/index.ts`              | `definePlugin({...})`: the wiring, the default export the gateway registers.                                                                   |
| `tests/unit/plugin.test.ts` | The SDK kit (well-formed, hostile identifiers), the split's cases, `execute` against `mockFetch`.                                              |
| `tests/unit/sdk6.test.ts`   | The SDK 6 kit: the split covered by the samples, declines that name nothing, the use cases replayed on the demo data under the default limits. |

## Resource types

```
account                        the account the key opens (the root)
  └─ workspace[<workspace id>] what every action acts in; labelled by the default rules (production, work)
```

## Credential and resources

Kind `api-key`, one required secret field:

| Field     | Pattern               | Purpose                                                |
| --------- | --------------------- | ------------------------------------------------------ |
| `api_key` | `^[A-Za-z0-9_-]{8,}$` | An API key over all workspaces, with every permission. |

The connect page shows the guide of `src/credential.ts`: the key page, the
steps, the grant (all workspaces, every permission: each mission narrows it)
and the permissions with the tools they serve. `verify` asks `GET /me` who the
key acts as before anything is stored.

`discoverResources` calls `GET /workspaces` and returns **one resource per
workspace**: `ref` is the workspace id every tool takes as `workspace`,
`displayName` its name. The answer is read through a type guard, and a
payload the guard refuses, or a workspace id that is not a path-safe
identifier, fails the discovery as the service's failure
(`UpstreamProtocolError`).

## Tools

Four tools named `template__<verb>_<noun>`. Each takes `workspace`, which
must be one of the account's workspaces; a call that names none is declined,
even when there is only one. Each call is one part on that workspace:

| Tool                      | Action                   |
| ------------------------- | ------------------------ |
| `template__list_widgets`  | `template.read-widgets`  |
| `template__get_widget`    | `template.read-widgets`  |
| `template__update_widget` | `template.widget-write`  |
| `template__delete_widget` | `template.widget-delete` |

`workspace` and `widget_id` end up in the request path, so both must be one
path-safe segment, `^[A-Za-z0-9_-]{1,64}$` (the SDK's `pathIdent`, applied by
`parts` and by `execute`). `.`, `..`, a `/` or any other character is declined
before the split and before any call.

## Actions

`src/actions.yaml`: three actions, each on a workspace.

| Action                   | Notes                                                         |
| ------------------------ | ------------------------------------------------------------- |
| `template.read-widgets`  | Every widget read; nothing is modified.                       |
| `template.widget-write`  | A widget created or modified; visible to customers.           |
| `template.widget-delete` | A widget deleted; irreversible, apart from the other changes. |

A delete is its own action, never a write as well: a label may allow a change
without a delete.

## Tests

`npx vitest run plugins/_template` — the SDK kit (`assertPluginWellFormed`,
`assertIdentifiersRefused` on the plugin's `examples`, `src/examples.ts`, and in
`sdk6.test.ts` `assertPartsCoverage`, `assertDeclinesTellNothing`,
`assertUseCases`), the version and default-export check, the split branch by
branch (refusals and path-safe identifiers included), `execute` and
`discoverResources` against `mockFetch`. No test calls a service.
