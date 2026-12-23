# {{displayName}} — a Vaubaan Gateway plugin

This project is a plugin for [Vaubaan Gateway](https://github.com/vaubaan/gateway), an MCP gateway:
coding agents work under a **mission** (a set of labels on the accounts a person connected)
instead of holding the service's credentials. The plugin teaches the gateway one service, `{{id}}`:
what it holds, what a call can do there and how hard that is to repair, how to split each call into
its parts, how to connect, how to call it. The plugin never decides: the gateway does, from the
parts.

You work in this project only. You never need the gateway's source, never edit it, never open a
pull request on `vaubaan/gateway`.

The project starts as a complete plugin for an imaginary service (widgets in workspaces). Its checks
pass. The skills below replace the imaginary service with the real one, file by file.

## Words

- **Resource type**: one kind of thing at the service, in its word (`workspace`, `branch`). One
  type is the root, the account itself; every other has one parent (`src/resource-types.ts`).
- **Resource**: one thing of a type an account reaches (`ws-1`). Discovery lists it, or a call
  names it.
- **Action**: one thing a call can do on one resource type (`{{id}}.widget-write`), with five facts
  about what it does, a default limit and a rate ceiling (`src/actions.yaml`). People see it as a
  "permission".
- **Part**: one resource and one action of a call (`ws-1`, `{{id}}.widget-write`). `parts()`
  returns them; the gateway judges each.
- **Label**: a set of resources of one type, filled by the account's rules, carrying rights per
  action. A mission picks labels. The plugin never sees labels, rights or missions.

## Files

| File                          | What it holds                                                                          |
| ----------------------------- | -------------------------------------------------------------------------------------- |
| `src/identity.ts`             | `SERVICE_ID`, the tool names (`TOOL`), the credential field name. The only place ids are written. |
| `src/resource-types.ts`       | The resource tree from the root, the fields a rule may test, the default rules.        |
| `src/actions.yaml`            | The actions, each on one type: five facts, default limit, rate ceiling.                |
| `src/tools.ts`                | The MCP tools: description, JSON input schema, a short title each.                     |
| `src/parts.ts`                | `(tool, args, resources) → parts`, and `toolActions`. Pure, fails closed. The security-critical file. |
| `src/call.ts`                 | The argument readers `parts` and `execute` share, so a call runs where it was split.   |
| `src/examples.ts`             | At least one realistic sample call per tool; the tests and `npm run try` run them.     |
| `src/demo.ts`                 | Demo resources and use cases; the kit replays them to size the default limits.         |
| `src/credential.ts`           | How an account connects: the token page, the guide, `verify`.                          |
| `src/execute.ts`              | The calls to the service through `httpJson`, and `discoverResources`.                  |
| `src/icon.ts`                 | The service's mark (one 24×24 SVG path) and its colour.                                |
| `src/index.ts`                | `definePlugin({...})`, the default export.                                             |
| `tests/unit/*.test.ts`        | The SDK's test kit and your cases. No test calls a real service.                       |

## Skills, in order

Each skill is in `.claude/skills/<name>/SKILL.md` (and `.agents/skills/`). Each ends on a command
whose exit code 0 means its step is done. Do not start a skill before the previous one is done.

1. `vaubaan-model-service` — read the service's API docs; draw the resource tree, choose the tools.
2. `vaubaan-actions` — the actions, their facts and limits, the actions of each tool. **Stops for a human on each action that is not a read.**
3. `vaubaan-parts` — the split (`parts`), its tests, the examples; each tool tried with `npm run try`.
4. `vaubaan-credential` — the credential guide and `verify`. **Stops for a human on the credential choice.**
5. `vaubaan-execute` — the calls to the service, resource discovery, tests against `mockFetch`.
6. `vaubaan-ship` — build, sign with the company key, hand the archive to a gateway.
7. `vaubaan-submit` — submit the plugin to the public catalog (optional).
8. `vaubaan-upgrade` — move to a newer `@vaubaan/plugin-sdk` (when a gateway asks for it).

## Hard rules

- **`parts` is pure**: no network, no clock, no credential, no file, nothing of labels or missions.
  Same input, same output.
- **`parts` fails closed**: an unknown tool, a missing or malformed argument, a value that names no
  resource of the account → `{ declined: '<sentence>' }`. Never a broader part "to be safe", never
  a resource the call left out, not even the only one of its type.
- **Never a milder action than the call does.** A call that changes anything, sends anything, or
  hands out a credential or a signed URL never carries a read alone. When the docs do not say,
  ask the human.
- **A decline tells nothing** of the resources the call did not name: no name, no count, no fact.
- **What is split is what is sent**: `execute` reads identifiers with the functions `parts` uses
  (`src/call.ts`); a value outside its grammar is refused, never escaped or repaired.
- **Stop and ask the human** before writing the facts of each action that is not a read (its
  facts, its default limit) and before choosing the credential (kind of token, scope, expiry).
  Show your proposal, wait for an explicit answer, write what they decided.
- **Never rename nor remove an action id** once shipped: labels store it. Deprecate it
  (`deprecated: true`, `replaced_by`).
- **Never activate a plugin.** An administrator activates it in the gateway's interface. You may
  upload an archive; you never activate, roll back nor remove one.
- **Never commit, print or paste a private key** (`*.key.pem`) or a service token. `.gitignore`
  excludes `*.key.pem`; keep the company key outside the project.
- Read the service's documentation from its source, never from memory. Name the pages you used in
  a comment of the file that relies on them.
- `src/` imports `@vaubaan/plugin-sdk` (and libraries you add to `dependencies`); never
  `process.env`, never `fetch` outside the SDK's transport.
- Write the service id and tool names only in `src/identity.ts`; everything else imports
  `SERVICE_ID` and `TOOL`.
- Never weaken a test or an assertion of the kit to make it pass. Fix the plugin.

## Commands

```bash
npm run check                          # tsc --noEmit, then vitest run: the kit's assertions
npm run try -- <tool> '<json args>' [--resources <ref>,…]
                                       # one call split by parts(): each part's type, resource, action
                                       # exit 0 split, 1 declined or a part outside the declaration, 2 usage error
npm run build                          # dist/plugin/ and dist/plugin.tgz (unsigned)
npx vaubaan-plugin keygen --out <path> # once per company: <path>.key.pem, <path>.pub.pem
npx vaubaan-plugin sign dist/plugin --key <path>.key.pem   # signs, repacks dist/plugin.tgz
VAUBAAN_SIGNING_KEY=<path>.key.pem npm run sign            # the same, the path from the environment (CI)
VAUBAAN_MISSION_TOKEN=… npx vaubaan-plugin deploy --gateway <url>  # uploads dist/plugin.tgz, pending
npx vaubaan-plugin submit [--owners <user>,<org>/<team>] [--dry-run]   # the catalog's pull request
```

`npm run try` decides nothing: it shows how your plugin splits a call, the parts a mission's labels
are then checked against on a gateway, or the reason the split declines it, as you wrote it.
Without arguments it runs the tool's first example.

## Where to read more

- The author's guide, one page per skill, written for a person:
  https://vaubaan.com/docs/plugins-guide (append `.md` to any page's path for Markdown; the whole
  site as one file: https://vaubaan.com/llms-full.txt).
- The contract: `node_modules/@vaubaan/plugin-sdk/README.md` and the types of `ServicePlugin`.
- The SDK's changes: the "Plugin SDK" sections of
  https://github.com/vaubaan/gateway/blob/main/CHANGELOG.md
