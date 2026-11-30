---
title: An agent connects an account by handing its key to the vaubaan plugin, in its creator's name; nothing else about accounts opens
status: proposed
date: 2026-11-30
author: drafted with Claude, for the product owner's review
---

# An agent connects an account by handing its key to the vaubaan plugin, in its creator's name; nothing else about accounts opens

## Context

Connecting an account whose service takes a key is possible only in the connect form, in a signed-in
web session. An agent that sets up the work (often having made the key itself at the service) has
to hand the key to a person, who pastes it. [platform-management-is-a-plugin-on-the-execution-door](platform-management-is-a-plugin-on-the-execution-door.md)
keeps the `vaubaan` plugin away from the account service, and spec §4.1 bis lists "connecting,
sharing, transferring or revoking an account" as never exposed.

## Decision

The `vaubaan` plugin gains one tool that connects an account of a service connecting by key, from
the service id, the form's fields and a name. The account belongs to the calling mission's creator
and is connected through the same path as the form: the plugin's check, the first discovery,
encryption, the `account-created` entry; a failure stores nothing. Sharing, transferring,
reconnecting and revoking an account stay never exposed; a service connecting by its own sign-in is
refused.

## Consequences

- **Spec §2.4 is kept, not amended; its scope is written down**: the gateway never hands a service
  credential to an executor. A key an agent hands in is one it already holds, and the answer never
  echoes it. What weakens is the developer's gain "never handing over a credential": it holds once
  the account is connected, not before. §2.4 and the tool's Reference page say so in one sentence.
- **The plugin's ports gain one method**, the creator's key connect, beside the mission service; the
  hard deny (`hard-deny.test.ts`) lists it, and nothing else of the account service. It reaches only
  host-composed plugins (the `host` credential kind, compiled in, never loaded from an archive), so a
  third-party plugin can no more ask for it than for the mission service.
- **The key is a [secret argument](secret-arguments-masked-in-the-approval-view.md)**: a fingerprint
  on the approval view, never in the audit, the logs or the answer.
- **The risk asks the creator at every trust level.** Its facts (`data: secret`, `blast: account`)
  must place it where Trusting still asks; if the risk model's decision tree does not, this ADR is
  revised before it is accepted, never worked around with a gate set by hand. A teammate's key is
  refused, as for every `vaubaan__` tool.

## Rejected alternatives

### An HTTP route opened by a token

A third credential with no risk catalog, budget nor approval: the retired management door, back.

### Accounts declared in the configuration file or environment

Long-lived keys in the operator's files, owned by the operator rather than the person issuing missions.

### A generic command line beside the v4 importer

Needs a shell in the container, which an agent neither has nor should; the v4 importer is temporary.

### Keep the form as the only way in

The status quo: the key still travels from the agent to a person, by chat or copy, unrecorded.
