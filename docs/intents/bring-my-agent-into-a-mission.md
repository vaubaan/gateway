---
title: Bring my agent into a mission
status: proposed
actors: [developer, consultant, teammate]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-19
---

# Bring my agent into a mission

As a person who created a mission, I want my agent set up and kept informed without copying
configuration or relaying answers by hand, so that it works alone within what I allowed.

## Add a mission to my agent in one step

Each agent is added by its own mechanism, and Vaubaan writes into no file of another application
([ADR](../decisions/mission-key-reaches-an-agent-through-its-own-secret-store.md)).

### Add a mission to Claude Code or Codex with one line

status: proposed
relieves: four-copy-pastes-per-project
requires: mission, mission-token
spec: ../spec/vaubaan-gateway-04-surfaces.md#44-bootstrap-kit-after-issuance
acceptance:

- The page that shows the key gives one line for Claude Code and one for Codex; after it, the agent lists the mission's tools, with no file edited and no variable exported
- The line writes in the agent's own configuration in my home, never in a file of the project; the page names that file, says the key is in it and that I revoke it from the mission
- On a page opened later the line shows the key masked: the key is shown once
- The configuration naming an environment variable stays offered, for a file my team commits
- Built and tested without the agents; stays proposed until both lines were run on a Mac (handbook desktop-app, "Test the first-call path")

### Connect a desktop assistant without editing a config file

status: proposed
relieves: a-configuration-file-to-edit
requires: mission, mission-token
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-execution-surface
acceptance:

- From the page that shows the key, I open a file Claude Desktop installs, and paste the key once where it asks: no file to edit, no terminal
- The key is kept by the operating system's secret store, and the file I opened holds none
- The assistant's first call lists the mission's tools; revoking the mission ends its access
- Two missions added this way stay two servers in the assistant, each named after its mission
- Built and tested with a stand-in for Claude Desktop; stays proposed until the file was installed in Claude Desktop on a Mac

## Tell my agent what its mission is without pasting anything

status: implemented
relieves: four-copy-pastes-per-project
requires: mission, mission-token
anchors: apps/gateway/src/server/missions/bootstrap-kit.ts, apps/gateway/src/server/execution/door.ts, apps/gateway/src/server/missions/bootstrap-kit.test.ts, apps/gateway/tests/integration/accounts/token-connect.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#44-bootstrap-kit-after-issuance

## Let my agent know my answer

status: implemented
relieves: relaying-my-yes-by-hand
requires: request, approval
anchors: apps/gateway/src/server/execution/request-tool.ts, apps/gateway/src/server/requests/watch.ts, apps/gateway/src/server/execution/request-tool.test.ts, apps/gateway/tests/integration/execution/approval-door.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-execution-surface

## Read what a refusal means

status: implemented
anchors: packages/gateway-core/src/errors.ts, packages/shared/src/refusal.ts, apps/website/src/content/references.ts, apps/gateway/migrations/0079_refusal_codes_five.sql, apps/gateway/tests/integration/requests/four-refusals.test.ts, packages/gateway-core/tests/unit/errors.test.ts
relieves: an-agent-that-keeps-hitting-walls
requires: mission
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-execution-surface
acceptance:

- A refusal on a part names the condition that failed: the resource is in Unsorted, its label is not in the mission, the label does not allow the action, the mission's limit is spent, or the right asks first
- Every refusal carries a stable link to the user docs, at the anchor of its code
- That page lists every refusal code the gateway emits, with the request each one raises and who answers it
- The answers outside the five refusals (`rate-limited`, `account-ambiguous`, `account-unavailable`, `mission-revoked`, `wrong-credential-kind`, `tool-unavailable`, `call-declined`) raise no request, and the codes and URL fields the five replaced are never sent

## See in the catalog which tools my mission can never call

status: implemented
anchors: apps/gateway/src/server/execution/tools.ts, apps/gateway/tests/integration/accounts/token-connect.test.ts
relieves: an-agent-that-keeps-hitting-walls
requires: mission, label, right
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-execution-surface
acceptance:

- `GET /mcp/catalog` marks a tool not callable when no action of its tool's actions is granted by a label the mission picks, root included, on any account of the service the mission holds: a call of it can never succeed, since every part carries one of those actions and every part must be granted
- `tools/list` keeps listing every tool of a served account, so a refused call can still ask for the right it lacks
- A tool marked so still answers a call with its refusal code and the request it raises
- The exact filter, by the parts a call's arguments give, stays an open point of the risk model (§16)

## See in the catalog the labels my mission holds and their rules

status: implemented
anchors: apps/gateway/src/server/execution/label-holdings.ts, apps/gateway/src/server/execution/tools.ts, apps/gateway/src/server/execution/label-holdings.test.ts, apps/gateway/tests/integration/execution/catalog-label-rules.test.ts
relieves: an-agent-that-keeps-hitting-walls
requires: mission, label, rule, resource-type, account
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-execution-surface

## Have my agent pointed to the catalog when it asks who a mail plugin sorts where

status: implemented
anchors: plugins/gmail/src/parts.ts, plugins/outlook/src/mail.ts, plugins/brevo/src/execute.ts, plugins/resend/src/execute.ts, plugins/gmail/tests/unit/execute.test.ts, plugins/outlook/tests/unit/execute-mail.test.ts, plugins/brevo/tests/unit/plugin.test.ts, plugins/resend/tests/unit/plugin.test.ts
relieves: an-agent-that-keeps-hitting-walls
requires: mission, label, rule, account
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-execution-surface

## Let my agent find the resources of its mission

status: proposed
relieves: an-agent-that-keeps-hitting-walls
requires: mission
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-execution-surface
acceptance:

- A service's list tool answers the resources of the mission's labels on that account, at least id and name, and says the others are left out
- A resource named by its id or by the name the service shows is accepted alike
- Every argument a plugin requires to route a call is declared in that tool's input schema
- A tool the service no longer exposes fails with a message that names the plugin as behind the service

## Read my mission's catalog through a tool of the mission

status: proposed
requires: mission
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-execution-surface
acceptance:

- Backlog (P989, assumption): the mission's MCP server lists a tool that answers what `GET /mcp/catalog` answers today (resources, labels and rules, limits left, instructions), for the key of the call
- An agent reads it without copying its key out of its configuration into a script: the server instructions point to the tool, not to the HTTP address
- The tool counts against no label's limit and needs no yes
- `GET /mcp/catalog` keeps answering the same content

## Restrict a mission token to one device

status: deprecated
requires: mission-token
spec: ../spec/vaubaan-gateway-06-security.md
acceptance:

- When a token is made, its holder may bind it to one device; the mission page shows which of its tokens are bound
- A bound token's device holds a private key that never leaves it and signs every call; a call with the bound token and no valid signature from that key is refused with a code of its own, and the audit records it
- An agent whose client only sends a bearer token reaches the gateway through a local relay on the bound device (the desktop app or a Vaubaan command line) that adds the signature; the git remote of the mission works through the same relay
- An unbound token works as today, and binding a token changes nothing in what its mission may do
