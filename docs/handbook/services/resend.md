---
title: Resend plugin
tracks:
  - plugins/resend/src/
  - plugins/resend/README.md
last_reviewed: 2026-12-16
---

# Resend plugin — handbook

`@vaubaan/plugin-resend`: sends, domains, contacts, segments and broadcasts. Recipients, envelope
headers and the catalog rationale are product rules: spec [`resend.md`](../../spec/resend.md).

> The resource tree below is the 5.x one, regenerated when 5.x is removed; the SDK 6 tree is in [SDK 6: tree, use cases and default limits](#sdk-6-tree-use-cases-and-default-limits).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
account  · root, the account itself
│  ▸ Read email send status and metadata
│  ▸ List the sending domains of the mission
│  ▸ List the segments of the mission
│  ▸ List the broadcasts of the mission
│  ▸ Read the contacts of the account (PII)
│  ▸ Create, update or delete contacts
│  ▸ Add a sending domain
│  ▸ Create a segment
│  ▸ Uncategorized Resend write
├─ domain  · sorted by rules on identifier (`*.acme.com`) or by hand
│     ▸ Send a transactional email to internal recipients only
│     ▸ Send a transactional email to pre-approved external recipients
│     ▸ Send a transactional email to an arbitrary external recipient
│     ▸ Send a batch of transactional emails (up to 100 per call)
│     ▸ Read sending domains and DNS verification status
│     ▸ Trigger DNS verification of a domain
│     ▸ Update or remove a sending domain
│     ▸ Uncategorized Resend write
└─ segment  · sorted by rules on name (`newsletter-*`) or by hand
      ▸ Read broadcast campaigns
      ▸ Read segments and their members (PII)
      ▸ Add or remove the members of a segment
      ▸ Delete a segment
      ▸ Create or update a broadcast (draft, not sent)
      ▸ Send a broadcast to its segment (mass email delivery)
      ▸ Delete a broadcast
      ▸ Uncategorized Resend write
```

<!-- resource-tree:end -->

## SDK 6: tree, use cases and default limits

- **Tree** ([`src/resource-types.ts`](../../../plugins/resend/src/resource-types.ts)): the
  account is the root; its sending domains (type `sending-domain`, word "domain", listed, ref =
  the lower-cased domain) and its segments (listed, ref = the segment id) are under it; the
  recipients are under the sending domain they are sent from (lot 7's `correspondentType`: named
  by calls, never listed, ref qualified by the domain, `mail.shop.example:ada@acme.example`,
  sorted by rules on `domain` or the address `name`, risk model §7.5). The sending domain's id
  is not `domain`, which is the recipient's rule field. The account's ref is the SDK's
  `ACCOUNT_ROOT_REF` (`account`): Resend gives the account no id — no endpoint names it, and the
  key's check names it by its domains (`GET /domains`). Contacts, broadcasts and sent emails are
  no type: contacts are the account's base (on the root), broadcasts sit on their segment, an
  email's status on the root.
- **`parts()`** ([`src/parts.ts`](../../../plugins/resend/src/parts.ts)) reads the call through
  `readResendCall` ([`src/call.ts`](../../../plugins/resend/src/call.ts)), the reader `execute`
  and the 5.x classifier read through too, and declines what it refuses (attachments,
  scheduling, envelope headers, a `from` on no domain of the mission, a malformed address or id,
  an empty batch or more than 100 emails): what `parts` declines is never sent, and both layers
  refuse the same calls while the 5.x catalog is carried.
- **A send** is `send-from` on its sending domain (the domain of `from`) and `send-to` on each
  distinct recipient, lower-cased and deduplicated over to, cc and bcc, its domain a rule field;
  each must pass, and the call counts once per (label, action) (§10). Without the domain part a
  mission holding `send-to` on internal would send from any domain of the account. A batch does
  the same per email and adds `send-batch` on each of its sending domains (§2.1: a bulk act is
  its own action, never a count inside a part). **`send-from` never goes without `send-to`**
  (lot 7, pinned by the sdk6 test): it takes the most permissive of the 5.x zone rights at the
  migration, which only the recipient part keeps from widening.
- **A broadcast** names no recipient, so it never sends under `send-from`: it is held to its
  segment and to `broadcast-from` on the domain it sends from (intent "Hold a campaign to the
  label of its sending domain too", with brevo's `campaign-from`). Creating it, and updating it
  with a `from`, carry that part. Sending it names the domain in a required argument,
  `sender_domain`, because `send_broadcast` carries no `from` and `parts()` reads only the call:
  `execute` reads the broadcast first and refuses with "broadcast N does not send from D: it is
  not acted on" when its `from` is elsewhere. The 5.x classifier requires the argument too.
- **Zone lists** (`internal_domains`, `allowlist_domains`, `allowlist_addresses` on each domain)
  become, at the release, the recipient labels `internal` and `allowlist` of each domain, one
  rule per entry naming the domain as parent, so one domain's list never opens another's sends
  (frozen in [migration 0083's inputs](../../../apps/gateway/migrations/inputs/0083/inputs.json), lot 7's
  format, word for word brevo's; the 5.x zone rights go to `send-to`, the strictest when several
  meet). The external zone has no label: its recipients stay Unsorted and carry no rights.
  Discovery keeps writing the lists while the 5.x catalog reads them; `describe_zones` never
  answers them (P893): it gives the mission's domains (ref, env) and points to the mission's
  catalog (`GET /mcp/catalog`), where the recipient labels and their rules are read.
- **Porting table** (frozen in [migration 0083's inputs](../../../apps/gateway/migrations/inputs/0083/inputs.json)):
  the three `send-email-<zone>` → `send-from` on the domain's label, declared `most_permissive`;
  the 5.x replacements `read-audiences` → `read-segments`, `audience-write` → `segment-write`;
  the fallback `resend.uncategorized-write` falls (`tombe`). Every other action keeps its id.
  `send-to` is new: its rights come from the zone labels in migration 0083's frozen inputs. `broadcast-from` is new too:
  `grant_with` gives it to each domain label of a mission that held `broadcast-draft` or
  `broadcast-send` on a segment, the most permissive of those as the porting guide sets it (in
  5.x a broadcast's `from` had to be on a domain of the mission), and it never goes without its segment part (sdk6 test).
- **Use cases** ([`src/demo.ts`](../../../plugins/resend/src/demo.ts)), on a heavy day of an agent
  running a shop's email: check a delivery (20 runs), alert the team (15), answer a customer with
  support in copy (30), send a digest batch (2), look around (3), grow a segment (8), tidy
  contacts (3), prepare a broadcast (2), send it (1), drop a draft (1), add a sending domain
  (1), retire a domain and a segment (1).
- **The rule of the margin** (risk model §4.6, the kit's `defaultLimitFrom`): default limit =
  the busy day of the use cases × 2 (row 1), × 1.5 (row 2), × 1.25 (row 3), × 1 (row 4),
  rounded up in 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100… The busy day
  is a heavy working day, not an average one, and every action is reached by a use case; the
  sdk6 test pins each limit to the kit's `suggestedLimit`. Templates then multiply by ×1, ×3,
  ×10 (Careful, Trusting, Autonomous). The rate ceiling is the service's speed and does not
  follow this rule.

| Action                                                                   | Row | Busy day | ×    | Default limit |
| ------------------------------------------------------------------------ | --- | -------- | ---- | ------------- |
| Read email send status and metadata (`resend.read-email-status`)         | 1   | 20       | 2    | 40 per day    |
| Read sending domains and DNS verification status (`resend.read-domains`) | 1   | 20       | 2    | 40 per day    |
| List the sending domains of the mission (`resend.list-domains`)          | 1   | 3        | 2    | 6 per day     |
| List the segments of the mission (`resend.list-segments`)                | 1   | 3        | 2    | 6 per day     |
| List the broadcasts of the mission (`resend.list-broadcasts`)            | 1   | 3        | 2    | 6 per day     |
| Read the contacts of the account (`resend.read-contacts`)                | 2   | 3        | 1.5  | 5 per day     |
| Read segments and their members (`resend.read-segments`)                 | 2   | 10       | 1.5  | 15 per day    |
| Read broadcast campaigns (`resend.read-broadcasts`)                      | 1   | 2        | 2    | 4 per day     |
| Send from the domain (`resend.send-from`)                                | 3   | 47       | 1.25 | 60 per day    |
| Send to the recipient (`resend.send-to`)                                 | 3   | 47       | 1.25 | 60 per day    |
| Send a batch (`resend.send-batch`)                                       | 4   | 2        | 1    | 2 per day     |
| Create, update or delete contacts (`resend.contact-write`)               | 3   | 14       | 1.25 | 20 per day    |
| Add or remove the members of a segment (`resend.segment-member-write`)   | 3   | 19       | 1.25 | 25 per day    |
| Create a segment (`resend.segment-create`)                               | 3   | 1        | 1.25 | 2 per day     |
| Delete a segment (`resend.segment-write`)                                | 3   | 1        | 1.25 | 2 per day     |
| Draft a broadcast (`resend.broadcast-draft`)                             | 1   | 4        | 2    | 8 per day     |
| Send a broadcast (`resend.broadcast-send`)                               | 4   | 1        | 1    | 1 per day     |
| Send a broadcast from the domain (`resend.broadcast-from`)               | 3   | 5        | 1.25 | 8 per day     |
| Delete a broadcast (`resend.broadcast-delete`)                           | 3   | 1        | 1.25 | 2 per day     |
| Add a sending domain (`resend.domain-create`)                            | 3   | 1        | 1.25 | 2 per day     |
| Update or remove a sending domain (`resend.domain-write`)                | 3   | 2        | 1.25 | 3 per day     |
| Trigger DNS verification (`resend.domain-verify`)                        | 1   | 2        | 2    | 4 per day     |

The rate ceilings stay those of 5.x (`port-actions` copied them); `send-from` and `send-to`
take the internal zone's (60 a minute), `broadcast-from` the draft's (20).

- **Why these margins.** Reads and a draft are row 1: twice the day. Contacts and segment
  members read are row 2 (personal data, the whole base). A transactional send (costly to undo:
  an email cannot be recalled, but it reaches one inbox), changing contacts, members, segments
  and domains, and deleting a broadcast, are row 3, held close to the day. A batch and a
  broadcast sent are row 4 (bulk, irreversible): exactly the day. `broadcast-from` counts the
  drafts that name a domain (4) and the broadcast sent (1). The limits are far below the 5.x
  quotas: those were never sized from a day of work; a mission that needs more raises its label.

## Start here

- [`src/zones.ts`](../../../plugins/resend/src/zones.ts) — `parseAddress` and `collectRecipients`
  (the recipients `parts` reads), and the zone of an address and worst zone of a send the 5.x
  classifier still computes until 5.x is removed.
- [`src/resources.ts`](../../../plugins/resend/src/resources.ts) — resource kinds and every
  identifier grammar, shared by classify and execute.
- [`src/call.ts`](../../../plugins/resend/src/call.ts) — `readResendCall`, every refusal of a
  call, shared by parts, execute and classify.
- [`src/classify.ts`](../../../plugins/resend/src/classify.ts) — pure; `from` **is** the resource.
- [`src/execute.ts`](../../../plugins/resend/src/execute.ts) — reads the call first, builds each
  request field by field.

## Invariants

- **One string is one address**: the field is decided on the parsed address and sent as given, so a
  string a mail API could split into several recipients is refused (no `,` `;` `@` `"` `\`, angle
  bracket or control character in the display name; no `,` `;` in the local part). Several
  recipients are an array.
- A recipient no rule matches is Unsorted and receives nothing (fail closed). Empty zone lists make
  every recipient `external-unbounded` in the 5.x classifier until 5.x is removed; `parts` never
  reads the zones.
- The refusal of an external send is the **engine's** (`action-not-granted` when the mission did not
  accept `send-email-external-unbounded`), not the classifier's: a touched risk is never dropped.
  Pinned by `tests/unit/mission-evaluation.test.ts`.
- A single send carries no recipient-count marker: a `single` / `multi` marker would hit the
  fallback, which no macro-action carries.
- Undeclared arguments are **ignored, not refused**: only what the tool's `inputSchema` declares is
  forwarded (`declaredFieldsOf`, per batch email too); resource arguments go in the path or are
  re-resolved, never copied into the body.
- Ids are interpolated as they are, never repaired
  ([ADR](../../decisions/plugin-identifiers-one-grammar-for-classify-and-execute.md));
  `encodeURIComponent` would leave `..`, and `/emails/..` becomes `/`. Only a contact address is
  percent-encoded. The contact id Resend answers to `POST /contacts` is checked before the
  membership call.
- A broadcast named by `id` is first read, and the call declined when its `segment_id`
  (`audience_id` on older payloads) differs from the mission's. `send` on a broadcast create or
  update is refused, even `false`.
- `list_domains` / `list_segments` / `list_broadcasts` are filtered to the mission; `list_contacts`
  is not (contacts are account-level).
- **The resource tree** (SDK 5.0, root word "account"; two grant levels, so a label has a
  `labels.level`):
  - root: "Check the account" (`read-email-status`, `list-domains`, `list-segments`,
    `list-broadcasts`), "Manage contacts" (`read-contacts`, `contact-write`), "Add domains and
    segments" (`domain-create`, `segment-create`);
  - domain: "Send", "Check the domain" (`read-domains`), "Domains" (`domain-verify`,
    `domain-write`);
  - segment: "Check segments" (`read-segments`, `read-broadcasts`), "Campaign";
  - the fallback at all three (`levels: [root, domain, segment]`).
- **The listings emit root leaves** (`domains.R`, `segments.R`, `broadcasts.R`;
  `describe_zones` too): a pattern cannot tell `domain[*].R` from `domain[x].R`, so only the
  classifier keeps a listing off the domains' labels.
- **Splits of catalog 10**, each new id `carries_rights_of` the old one: `list-domains` ←
  `read-domains`, `list-segments` and `read-contacts` ← `read-segments`, `list-broadcasts` ←
  `read-broadcasts`, `domain-create` ← `domain-write`, `segment-create` ← `segment-write`,
  `segment-member-write` ← `contact-write`. `create_contact` with a `segment_id` needs both
  `contact-write` (root) and `segment-member-write` (the segment).
- **`get_email` declines an email whose `from` is on no domain of the mission** (re-read after the
  `GET`; P715): its slice `email[id].R` names no domain, so the check lives in `execute`. A mission
  holding root alone reads no email.

## Traps

- Resend renamed audiences to segments (Nov 2025); the old risk ids stay as deprecated with
  `replaced_by`.
- A 403 is a `validation_error` when the `from` domain is unverified, not an auth failure; any other
  403 is `UpstreamAuthError`.
- The created-resource hook reads the new domain or segment from Resend's answer; the recipients of
  a new domain are placed by the account's recipient rules as soon as a call names them, and one
  no rule matches is Unsorted and receives nothing.
- `create_contact` with `segment_id` is two calls; an answer without a valid `id` stops before the
  second.

## Outside the repo

- A **Full access** API key, checked at paste with `GET /domains` (the domains name the account); a
  Sending access key answers `401 restricted_api_key` and is refused with the permission to choose.
- The owner labels each sending domain, and sorts recipients into labels by rules on the address
  or its domain, in the gateway; nothing in Resend holds them.

## Debug

- `from: 'x' is not a known sending domain` → the domain is not discovered on the account (a
  subdomain is not the verified domain); one the mission does not reach is refused by the gateway.
- A send refused on a recipient (`label-not-in-mission`, or `action-not-granted` on `send-to`) →
  the address is Unsorted or in a label the mission does not hold or does not grant `send-to`:
  sort it into a label by a rule, or grant the label; the mission's catalog shows the labels it
  holds and their rules.
- `carries no domain_id` → refresh the account's resources.
- A field missing upstream → not declared in `tools.ts`; declare and classify it.
