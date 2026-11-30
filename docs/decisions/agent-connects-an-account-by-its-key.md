---
title: An agent connects an account by posting its key from its shell to an HTTP route, never through an MCP tool
status: accepted
date: 2026-11-30
author: Renaud Pelissier (product owner), drafted with Claude
---

# An agent connects an account by posting its key from its shell to an HTTP route, never through an MCP tool

## Context

An account whose service takes a key could be connected only in the connect form, in a signed-in
web session. An agent that sets up the work often holds the key already, in a `.env`; handing it to
a person to paste is a detour with no record. Spec §2.4 keeps service credentials out of the
agent's reach, and the `vaubaan` plugin never connects an account (§4.1 bis).

## Decision

`POST /api/accounts/import`, opened by the key of a mission holding its creator's Vaubaan account
(never a teammate's key), connects an account of a key-connecting service in the creator's name,
through the form's own connect: the key checked, the first discovery, encryption, the
`account-created` entry naming the calling mission; a failure stores nothing. The agent calls it
with `curl` reading the `.env`, so the key travels from a file to the gateway and never through the
model's context. The agent learns it over MCP: a tool the gateway serves itself, which receives no
secret, answers for a service the route, its fields and the `curl` command; the interface documents
nothing of it.

## Consequences

- Spec §2.4 is kept: the gateway never hands a credential out. A key may come in from the agent's
  shell, never from a tool's arguments; the answer and the logs never carry it (spec §2.4, §4.1 quater).
- One connect path: the route calls the account service's connect, never a copy of it; the form's
  rate limit and ceiling of accounts apply.
- The `vaubaan` plugin, its "never exposed" list and `hard-deny.test.ts` are untouched: the tool
  is the gateway's own, next to `vaubaan__request_permission`; it explains, never connects, and
  takes a service id, never a field's value.
- Connecting only: reconnecting, sharing, transferring and revoking stay in the interface.

## Rejected alternatives

### A `vaubaan` tool that receives the key

The key would be a tool argument: it would pass through the model's context and its provider, and
the plugin would gain a port on the account service.

### Accounts declared in the configuration file or environment

Long-lived keys in the operator's files, owned by the operator rather than the person issuing missions.

### A generic command line beside the v4 importer

Needs a shell in the container, which an agent neither has nor should; the v4 importer is temporary.

### Keep the form as the only way in

The key still travels from the agent to a person, by chat or copy, unrecorded.
