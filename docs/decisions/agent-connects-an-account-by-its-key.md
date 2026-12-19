---
title: An agent connects an account by posting its key from its shell to an HTTP route, never through an MCP tool
status: accepted
date: 2026-11-30
author: Renaud Pelissier (product owner), drafted with Claude
---

# An agent connects an account by posting its key from its shell to an HTTP route, never through an MCP tool

## Context

An account whose service takes a key could be connected only in the connect form. An agent that
sets up the work often holds the key already, in a `.env`; handing it to a person to paste is a
detour with no record. Spec §2.4 keeps service credentials out of the agent's reach.

## Decision

`POST /api/accounts/import`, opened by the key of a mission holding a person's Vaubaan account (whose
one user is that person), connects an account of a key-connecting service in that person's name,
through the form's own connect. The agent calls it with `curl` reading the `.env`, so the key never
passes through the model's context; a tool the gateway serves itself, which receives no secret,
teaches it the command.

**Amendment 2026-12-01, as of SDK 6.** The route is decided as one call, `vaubaan.account-import`,
with one part: the action `vaubaan.account-connect` on the root of the mission's Vaubaan account,
through the execution door's decision, limit, ask and audit: refused unless a label the mission
holds grants it, and approved by a user of the account first when the right asks. The key is never part of that call, its fingerprint or an approval
request. A person reads the capability where every other is read; only the `curl` recipe stays with
the tool.

## Consequences

- Spec §2.4 is kept: the gateway never hands a credential out. A key may come in from the agent's
  shell, never from a tool's arguments; the answer and the logs never carry it (spec §2.4, §4.1 quater).
- One connect path: the account service's connect (key checked, discovery, encryption, the
  `account-created` entry naming the mission), never a copy; a failure stores nothing.
- No `vaubaan` tool connects or reaches the action; the plugin only declares it, and
  `hard-deny.test.ts` is unchanged. The explaining tool is the gateway's own, next to
  `vaubaan__request`, and takes a service id, never a field's value.
- The route is a door of its own on the shared pipeline, as the git remote is: its resource stage is
  the mission's Vaubaan account, its split one fixed part, its upstream the connect.
- Connecting only: reconnecting, sharing, transferring and revoking stay in the interface.

## Rejected alternatives

### A `vaubaan` tool that receives the key

The key would pass through the model's context and its provider; the plugin would gain a port on
the account service.

### A route outside the decision model (the first version, 2026-11-30)

Any mission holding the Vaubaan account connected accounts, at no level the person set: the
capability was invisible in the permissions a person reads.

### The form alone, the configuration, or a command line in the container

The form makes the key travel from the agent to a person, unrecorded; the configuration makes it
the operator's, not the person's; an agent neither has nor should have a shell in the container.
