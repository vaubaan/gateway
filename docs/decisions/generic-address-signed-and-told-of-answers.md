---
title: A generic address is signed with a secret of its own and also hears how a request ended
status: accepted
date: 2026-12-13
author: Renaud Pelissier
---

# A generic address is signed with a secret of its own and also hears how a request ended

## Context

A tool a person works in (an IDE, an agent host) wants to show the requests waiting for that
person and take them off its list once answered. The generic messaging address already posts the
notification's JSON to any public https URL, but the URL is its only secret, nothing tells the tool
a message really came from the instance, and nothing tells it that a request was answered. The ADR
[notifications-reach-the-persons-own-channels](notifications-reach-the-persons-own-channels.md)
keeps channels the person's and notifications free of anything a decision could be made from.

## Decision

The subscriber is still the person's generic address: no application registration, no OAuth. Each
generic address gets a signing secret, shown once when it is added and sealed like the address, and
every message to it is signed in the Standard Webhooks scheme (`webhook-id`, `webhook-timestamp`,
`webhook-signature`, HMAC-SHA256 over the exact body). Its body carries the message's id and, for a
request, the request's id, sort (one of the five) and state. A request granted, refused or expired is a notification
kind of its own that reaches the generic addresses only; no answer is ever taken from a tool.

## Consequences

- A tool checks the signature with any Standard Webhooks library and rejects a forgery or a replay.
- Devices, mail and the vendors' addresses stay as they were: an answer the person gave themselves
  does not ring their phone.
- A new secret means removing the address and adding it again; generic addresses older than the
  secret were removed by the migration that added it.
- The body still holds no argument, fingerprint, resource or person: the request's id leads to its
  page, where the yes is given.

## Rejected alternatives

### A registered application with OAuth scopes

A second credential kind and a consent flow for one listener; the person's own address already
says whose requests it hears. Kept open as a later layer.

### A secret derived from an instance key

Nothing to store, but every secret falls with one key, and none could be replaced alone.

### Decision events on every channel

Noise on the lock screen for an answer the person just gave.
