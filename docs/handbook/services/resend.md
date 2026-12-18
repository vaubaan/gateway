---
title: Resend plugin
tracks:
  - plugins/resend/src/
  - plugins/resend/README.md
last_reviewed: 2026-12-16
---

# Resend plugin — handbook

`@vaubaan/plugin-resend`: sends, domains, contacts, segments and broadcasts. Zones, envelope headers
and the catalog rationale are product rules: spec [`resend.md`](../../spec/resend.md).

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

## Start here

- [`src/zones.ts`](../../../plugins/resend/src/zones.ts) — `parseAddress`, the zone of an address,
  the worst zone of a send.
- [`src/resources.ts`](../../../plugins/resend/src/resources.ts) — resource kinds and every
  identifier grammar, shared by classify and execute.
- [`src/classify.ts`](../../../plugins/resend/src/classify.ts) — pure; `from` **is** the resource.
- [`src/execute.ts`](../../../plugins/resend/src/execute.ts) — re-runs the classifier, builds each
  request field by field.

## Invariants

- **One string is one address**: the field is zoned on the parsed address and sent as given, so a
  string a mail API could split into several recipients is refused (no `,` `;` `@` `"` `\`, angle
  bracket or control character in the display name; no `,` `;` in the local part). Several
  recipients are an array.
- Empty zone lists make every recipient `external-unbounded` (fail closed).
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
- The created-resource hook reads the new domain or segment from Resend's answer; a new domain has
  empty zone lists, so it sends externally to nobody until the owner fills them.
- `create_contact` with `segment_id` is two calls; an answer without a valid `id` stops before the
  second.

## Outside the repo

- A **Full access** API key, checked at paste with `GET /domains` (the domains name the account); a
  Sending access key answers `401 restricted_api_key` and is refused with the permission to choose.
- The owner labels each sending domain and fills its zone lists in the gateway; nothing in Resend
  holds them.

## Debug

- `from: 'x' is not a sending domain of this mission` → select the domain; a subdomain is not the
  verified domain.
- Every send is `external-unbounded` → zone lists empty or the recipient domain not listed exactly;
  `describe_zones` shows what the classifier sees.
- `carries no domain_id` → refresh the account's resources.
- `action-not-granted` on `send-email-external-unbounded` → add the recipient to the zone lists, or
  accept the risk in the mission.
- A field missing upstream → not declared in `tools.ts`; declare and classify it.
