---
title: Cloudflare DNS plugin
tracks:
  - plugins/cloudflare-dns/src/
  - plugins/cloudflare-dns/README.md
last_reviewed: 2026-12-18
---

# Cloudflare DNS plugin — handbook

`@vaubaan/plugin-cloudflare-dns`: zones, records, settings, DNSSEC, cache purge. One resource per
zone the token reaches; no service label. Rules common to every plugin: [services README](README.md).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/resource-types.ts` and `src/actions.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
account  · root, the account itself
│  ▸ List the zones of the mission
└─ zone  · sorted by rules on name (`*.dev`) or by hand
      ▸ Read zone and account metadata
      ▸ Read DNS records (IPs, CNAMEs, MX, TXT values)
      ▸ Export the whole zone as a BIND file (all records in one dump)
      ▸ Create / update a DNS record
      ▸ Change an apex, wildcard, MX or NS record
      ▸ Delete a DNS record
      ▸ Bulk import DNS records from a BIND zone file
      ▸ Edit zone settings (SSL mode, minimum TLS, cache level…)
      ▸ Enable / disable DNSSEC on a zone
      ▸ Purge the CDN cache (everything, by URL, tag, host or prefix)
      ▸ Delete a whole DNS zone (the domain stops resolving)
```

<!-- resource-tree:end -->

## Start here

- [`src/resources.ts`](../../../plugins/cloudflare-dns/src/resources.ts) — every grammar, zone
  resolution, the critical-record verdict (`isCriticalRecord`, `recordSensitivity`).
- [`src/call.ts`](../../../plugins/cloudflare-dns/src/call.ts) — `readCloudflareDnsCall`, the
  call read once for `parts` and `execute`.
- [`src/parts.ts`](../../../plugins/cloudflare-dns/src/parts.ts) — the split, `toolActions`.
- [`src/execute.ts`](../../../plugins/cloudflare-dns/src/execute.ts) — `ROUTES`, guards,
  discovery.

## SDK 6: parts, use cases and default limits

The plugin follows the [porting guide](../plugin-sdk-6-porting.md). The tree: **`account`**, the
root, listed first by discovery with the constant ref `account` (one token may reach zones of
several Cloudflare accounts, so no Cloudflare account id names the root); and
**`zone`** under it. Records are actions on the zone: an apex, wildcard, MX or NS record is told
apart by the call's arguments. Every zone starts in `zones`, with no rights. `zonesOf` (in
`resources.ts`) leaves the root out, so `zone_id: account` is refused like any zone outside the
mission, and `list_zones` still answers the mission's zones only.

[`src/parts.ts`](../../../plugins/cloudflare-dns/src/parts.ts) first runs `readCloudflareDnsCall`
and declines what it refuses with its sentence. `list_zones` is one part on the root; every
other call is parts on its zone: every read of a zone carries `read-zone-metadata`, every record
change `record-write`, a deletion adds `record-delete`, and an apex, wildcard, MX or NS record,
or one whose type and name are not given, adds `critical-record-write`. The actions keep their
ids; the catch-all `cloudflare-dns.uncategorized-write` drops (migration 0083's frozen inputs).

Use cases ([`src/demo.ts`](../../../plugins/cloudflare-dns/src/demo.ts), the invented Nordwind
account and its two `.example` domains), one agent looking after the DNS on a heavy working day:

| Use case                                                   | Calls per run                           | Runs |
| ---------------------------------------------------------- | --------------------------------------- | ---- |
| Look up the records of a name                              | list records                            | 8    |
| Check one record after a change                            | get record                              | 6    |
| Point a new subdomain at a service                         | create record                           | 3    |
| Move a subdomain to a new address                          | update record                           | 2    |
| Remove a subdomain no service answers any more             | delete record                           | 1    |
| Move the mail of the domain to a new mail host             | update record (MX)                      | 1    |
| Point the apex of the domain at the new site               | update record (apex)                    | 1    |
| Check a zone: its status, its settings and DNSSEC          | get zone, get zone settings, get DNSSEC | 2    |
| List the zones to find the one to work on                  | list zones                              | 2    |
| Back up the zone file before a large change                | export records                          | 1    |
| Import the records of a domain moved from another DNS host | import records                          | 1    |
| Set the zone to strict SSL                                 | edit zone settings                      | 1    |
| Turn DNSSEC on for a zone                                  | edit DNSSEC                             | 1    |
| Purge the cache after a deploy                             | purge cache                             | 2    |
| Delete the zone of a domain given up                       | delete zone                             | 1    |

**The rule of the default limits** (common to lot 8, from the risk model
[§4.6](../../spec/gateway-risk-model.md#46-rows-templates-and-default-limits)): the busy day of
the use cases (calls with a part of the action), times ×2 in row 1, ×1.5 in row 2, ×1.25 in
row 3, ×1 in row 4, rounded up to the next number of 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25,
30, 40, 50, 60, 80, 100, … The templates then multiply it by ×1, ×3 and ×10 (Careful,
Trusting, Autonomous). The rate ceilings are Cloudflare's speed, unchanged.

| Action                  | Row | Busy day | Headroom | Default limit |
| ----------------------- | --- | -------- | -------- | ------------- |
| `read-zone-list`        | 1   | 2        | ×2       | 4 per day     |
| `read-zone-metadata`    | 1   | 21       | ×2       | 50 per day    |
| `read-records`          | 1   | 14       | ×2       | 30 per day    |
| `export-zone-file`      | 2   | 1        | ×1.5     | 2 per day     |
| `record-write`          | 3   | 8        | ×1.25    | 10 per day    |
| `critical-record-write` | 3   | 2        | ×1.25    | 3 per day     |
| `record-delete`         | 3   | 1        | ×1.25    | 2 per day     |
| `import-records`        | 3   | 1        | ×1.25    | 2 per day     |
| `zone-settings-write`   | 3   | 1        | ×1.25    | 2 per day     |
| `dnssec-write`          | 3   | 1        | ×1.25    | 2 per day     |
| `cache-purge`           | 2   | 2        | ×1.5     | 3 per day     |
| `zone-delete`           | 4   | 1        | ×1       | 1 per day     |

## Invariants

- **Critical fails closed**: MX or NS whatever the name, the apex (`@` or the zone name), an apex
  wildcard, and also a type or name outside the grammars, an unknown zone name, or a write lacking
  `type` or `name`. Case and trailing dots are ignored (`Example.COM..` is the apex); whitespace is
  not trimmed and makes the name critical.
- **A deletion is a record write**: `delete_record` goes through `recordSensitivity`; without
  `type` + `name` it is priced critical, not refused (requiring them would break existing calls).
- **A declared-ordinary update or delete is checked**: the executor `GET`s the record first and
  refuses when it is critical today or the answer has no type and name to compare.
- Layering is deliberate: every record change carries `record-write`, a critical record or a
  deletion adds its action on top; reading records carries both read actions; `zone-delete` is
  `delete_zone` only.
- The executor always puts the resolved zone ref in the URL, never the raw argument.
- **`zone_id` is an id or a name**, through `resolveZoneResource` in both `parts` and `execute`:
  the ref matched as given first, else the zone's DNS name (`zone_name` metadata, which discovery
  sets to Cloudflare's name; the display name only as fallback, since the owner may relabel it),
  compared after `dnsName` on both sides (DNS is case-insensitive: `Example.COM.` is
  `example.com`; no prefix or subdomain match). A name resolves among the zones the mission reaches
  first (`resourceByName`, `PartsAccount.reached`, 6.2.0, P923): the same domain in an account outside the
  mission changes nothing for a mission zone, and a name no mission zone bears is refused to the agent as an id no zone bears (`unknownResource`, the gateway answers `label-not-in-mission`), whatever the account holds; when exactly one zone outside the mission bears it, the split lands on that zone, which the gateway refuses the same, and only the "reach this resource" request the person answers names it. A value that is no id but printable text of at most 256 characters (`givenName`) is declined as an id no zone bears; only other values are malformed. A name two mission zones share
  (same domain in two accounts) is declined naming their ids; the agent calls again with the id. A
  call without `zone_id` is refused, even on an account
  of one zone; no refusal names or counts a zone outside the mission: `parts` sees every zone of the account, so a
  refusal repeats only what the agent gave and points to `list_zones` (handbook plugin-sdk-6-porting, "What a refusal of parts() says").
- **`list_zones` sends no request**: it answers the mission's zones from `ctx.resources` (id, name,
  account). Filtering one page of `GET /zones` (20 by default) to the mission dropped mission zones
  as soon as the account held more; walking every page would read the other zones only to drop
  them. Live status and nameservers come from `get_zone`. It takes no `page`/`per_page` any more.
- **The tree (ADR
  [a-plugin-declares-its-resource-tree-from-root](../../decisions/a-plugin-declares-its-resource-tree-from-root.md)):**
  root is the "account" (the API token, which may span several Cloudflare accounts). `list_zones`
  is `read-zone-list` on the root, without the Cloudflare account id; every other action sits on
  the zone.

## Traps

- `zone_id`, `record_id` must pass `pathIdent` (`[A-Za-z0-9_-]{1,64}`): `encodeURIComponent('..')`
  is `..`, so `record_id: '..'` would be priced a record deletion while the request deletes
  `/zones/<zone>/`.
- `_dmarc`, `_sip._tcp` and `xn--…` are DNS names (ordinary); `@`, bare `*`, an inner wildcard or
  an empty label are not, and make the write critical.
- `list_zones` returning fewer zones than the dashboard is expected (mission zones only); a zone
  added to Cloudflare after the account's discovery is not a resource until rediscovered.
- Discovery stops at `MAX_DISCOVERED_ZONES` (500): a token reaching more zones gets a list flagged
  as cut (`truncated`), so the zones it did not list are not marked gone; nothing is deleted.
- `a.b` as `zone_id` is a DNS name, so it is refused as "not a known Cloudflare DNS zone", not as
  malformed; a name never reaches the URL or the part, only the matched resource's ref does.

## Outside the repo

- A custom **API token** over Include, All zones, with Zone · Zone, DNS, Zone Settings: Edit and
  Cache Purge: Purge (`src/credential.ts`); a Global API Key is refused by the field pattern (it
  rejects `|`). Checked at paste with `GET /user/tokens/verify` (status, `expires_on`) and the first
  page of zones (account names); an account-owned token (Manage Account → API Tokens) is not
  verifiable there and is refused.

## Debug

- `zone_id: argument missing` → pass `zone_id` (id or name); `list_zones` gives them.
- `zone_id: 'z9' is not a known Cloudflare DNS zone` → not in the account's discovery: refresh
  the resources; a zone outside the mission is refused by the host, after the split.
- `'example.com' is not a known zone` for a name `list_zones` shows → the same domain in two
  accounts, declined like an unknown name: pass the id `list_zones` gives.
- Update or delete refused on `critical-record-write` → `type`/`name` missing, or apex / wildcard /
  MX / NS: name an ordinary record fully, or hold the risk.
- `the record is a critical record (…) but the call declared an ordinary one` → repeat with the real
  type and name; empty values mean the read-back failed.
- Discovery `UpstreamAuthError 401` → invalid or revoked token.
