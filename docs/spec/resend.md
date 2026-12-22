---
title: Resend service — spec
status: stable
---

# Resend service — spec

> **Status:** stable. _What_ the Resend service exposes and _why_; _how_: the
> [Resend handbook](../handbook/services/resend.md). Vocabulary:
> [vaubaan-gateway](./vaubaan-gateway.md) §0; risk model:
> [gateway-risk-model](./gateway-risk-model.md).

## 0. Vision

The gateway's **outbound email** service: transactional emails from a verified domain, broadcasts
to a curated contact list (drafted, and under a distinct risk sent), and sending domains (add,
verify, check). The model is organised around **who the email goes to** (an arbitrary address can
exfiltrate anything the agent read, irreversibly) and **how many it reaches** (a batch or broadcast
multiplies one decision). Who it comes _from_ is the mission's scope, not a risk axis.

## 1. Vocabulary

An account ([vaubaan-gateway](./vaubaan-gateway.md) §0) is here what an API key authenticates: one
Resend account.

- **Sending domain** — a domain of the account to send from; a resource.
- **Segment** — a named contact list broadcasts target; a resource.
- **Contact** — a subscriber; personal data; in zero or more segments. **Member** — a contact as a
  member of one segment.
- **Broadcast** — a campaign email targeting one segment; a draft until sent. **Email** — a sent
  transactional email (status only). **Batch** — 1 to 100 transactional emails in one call.
- **Recipient** — who an email sent from a sending domain goes to: a resource under that domain,
  named by calls and never listed, sorted by the owner's rules like any resource: "the first rule
  that matches a resource puts it in its label", and **Unsorted** "holds every resource no rule
  matches and carries no rights" ([gateway-risk-model](./gateway-risk-model.md) §4.7).
- **Envelope header** — a header deciding who receives or sends (`To`, `Cc`, `Bcc`, `From`,
  `Sender`, `Reply-To`, `Return-Path`, their `Resent-*`).

## 2. Data model

One plane, `email`: `domain` (with `dns-record`, the recipients of its emails, and the synthetic
`recipient-count[batch]`), `segment` (with the synthetic `member`, and `broadcast`), `contact`,
`email`. Synthetic entities exist so a risk can be named for them.

- `domain` roots every send, so it carries the mission scope and the labels of a send;
  `segment` carries a campaign's.
- **Contacts and sent emails are not confined by resource selection**: a contact risk reaches every
  contact of the account; only membership is confined to the selected segments.

## 3. Account and resources

### 3.1 Credential

One **full-access API key**, pasted; a sending-only key cannot list domains or segments, so nothing
could be selected.

### 3.2 Resources

One resource per sending domain (ref: the lower-cased name) and per segment (its id), each with an
owner may label. The recipients of a domain are named by calls, never listed. Discovery reads a
bounded number of each.

### 3.3 Mission scope

- A send or broadcast whose `from` is not on a mission domain is refused; exact match, a subdomain
  is another domain.
- An operation naming a domain, segment, membership or broadcast outside the mission is refused; a
  broadcast is acted on only if it really targets the named segment (§8).
- Lists of domains, segments and broadcasts return only the mission's. A refusal never falls back to
  "any domain of the account".

### 3.4 Labels and rules

Both belong to the owner. A recipient "the account does not know yet" is placed "by the rules on the
fields the call gives, and one no rule matches is Unsorted" ([gateway-risk-model](./gateway-risk-model.md)
§3.1): until a rule sorts it, a recipient is refused. A resource refresh never erases what the owner
set.

## 4. Who an email goes to

### 4.1 Recipients

A send is a part on the domain of its `from` and one on each distinct recipient, decided on the
label the rules put it in: "Several recipients: one part per recipient; each must pass"
([gateway-risk-model](./gateway-risk-model.md) §7.5).

- All recipients count (`to` ∪ `cc` ∪ `bcc`).
- Addresses are parsed (`Alice <alice@acme.com>` reads as its address); an unparseable address, or
  no recipient, is refused.
- Who an email goes to is read from `from`, `to`, `cc`, `bcc` only: a custom header naming an envelope field, a
  malformed header name or a multi-line value is refused.

### 4.2 Recipient count

Only a batch carries the batch action, on each of its sending domains, beside the parts of its
emails' recipients, each recipient once; a single send carries none. A batch of 0 or over 100 emails
is refused.

### 4.3 Broadcasts

Not split by recipient (members are unknown at the call). `resend.broadcast-send` is self-contained; reach
is controlled by who may change membership and which segments the mission selected. A create or
update asking to send or schedule is refused.

## 5. Risk catalog

Ids are `resend.<name>`; the catalog file holds labels, patterns and vectors.

### 5.1 Reads

`read-email-status` (no body); `read-domains` (with their DNS records); `read-segments` (members and the
account's contacts: **personal data**); `read-broadcasts` (campaign metadata, no contact data, so a
campaign is checked without opening the contacts).

### 5.2 Transactional sends

`send-from` on the sending domain, `send-to` on each recipient (§4.1), and `send-batch` on each
sending domain of a batch; `send-from` never goes without `send-to`.

### 5.3 Segments and contacts

`segment-write` (create or delete a list) apart from `contact-write` (contacts and memberships,
**personal data**), worth different gates.

### 5.4 Broadcasts

`broadcast-draft` (no outside effect), `broadcast-send` (bulk, irreversible, the highest risk),
`broadcast-delete` (a sent one loses its record; nothing is recalled).

### 5.5 Domains

`domain-write` (posture change, may break delivery); `domain-verify` (idempotent).

### 5.6 Fallback

`resend.uncategorized-write`: no tool reaches it; seeing it in a refusal means an entry is missing,
and accepting it by hand is never the fix.

### 5.7 Deprecated identifiers

`read-audiences` → `read-segments`, `audience-write` → `segment-write`: resolvable, matched by
nothing.

### 5.8 Limits

Only `broadcast-send` declares a per-minute ceiling (gateway-risk-model §4bis); the 100-email batch
bound is a classification refusal, not a cap.

### 5.9 Presets

- `read-only` — status, domains, campaign metadata; no personal data, no write.
- `developer` — the same plus internal and allow-listed sends; no batch, no personal data, no domain
  change.
- `marketing-operator` — reads with personal data, internal and allow-listed sends, batches,
  contacts, segments, broadcasts; batch sends, segment writes and broadcast sends under approval; no
  domain change.
- `domain-admin` — read and verify domains freely, change them under approval; no send.
- **No preset reaches a recipient no rule sorts**: Unsorted carries no rights.

## 6. Tools

Resource arguments are explicit (the domain ref, the segment ref, the domain of `from`).
`describe_zones` is answered by the gateway without calling Resend: the mission's sending domains,
and where the labels of their recipients are read, the mission's catalog with their rules. Labels and rules are never edited through a tool. A domain created by a tool joins no mission
until discovered and selected.

## 7. Classification

A pure function of tool, arguments and mission resources (gateway-risk-model §3, §7); acceptability
is not its decision (§9).

### 7.1 Slice emission rules

1. Slices are rooted at the named resource, so the action carries the resource's labels.
2. **One slice, one named risk**: every slice matches exactly one named entry, never the fallback.
3. **Distinct actions, distinct slices**: a broadcast send or delete ends in a `send` or `delete`
   leaf; without one it is a draft change.
4. A contact named by address is written `*`; identifiers are checked, not escaped (anything but
   plain identifier characters, or dots only, is refused).
5. Refused at classification: a `from` missing, malformed or off the mission; a malformed or missing
   recipient; an attachment or scheduled send (§10); a forbidden header (§4.1); a malformed batch
   (§4.2); a resource outside the mission; a create missing what it creates; a broadcast create,
   update or send asking to send or schedule; an unknown tool.

### 7.2 Multi-slice examples

A batch from two domains has, per domain, `send-from` and `send-batch` on the domain and `send-to`
on each of its recipients; a contact created into a segment emits a contact and a member slice and
touches `contact-write` only.

## 8. Guarantees at execution

1. The call is classified again right before execution; a refused call is not sent.
2. **Only declared arguments reach Resend**; exposing a new field means declaring and classifying
   it.
3. Before reading, updating, sending or deleting a broadcast, the plugin checks it targets the named
   segment.
4. Lists are filtered to the mission.

## 9. Sending to someone no rule sorts

- A recipient no rule matches is Unsorted, which "carries no rights"
  ([gateway-risk-model](./gateway-risk-model.md) §4.7): no mission can send to them, and one such
  recipient refuses the whole send or batch, each part having to pass (§7.5).
- Where a mission may send, the rights of the labels of the domain and of its recipients set the
  difference ("runs freely on staging, ask me first on prod"); a mission that holds only staging
  domains never sends from production.

## 10. Out of scope

- Refused when asked: **attachments**, **scheduled sends**, **scheduled broadcasts**.
- Not exposed: API key management, webhooks, templates, receiving email, editing labels or rules.

## 11. Open points

- **Preset budgets are provisional**: the cross-service decision on default quotas, rates and gates
  is not taken.
