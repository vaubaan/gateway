---
title: Brevo plugin
tracks:
  - plugins/brevo/src/
  - plugins/brevo/README.md
last_reviewed: 2026-12-18
---

# Brevo plugin — handbook

`@vaubaan/plugin-brevo`: transactional email, batches, contact lists and campaigns over Brevo's API
v3, email only. The model is Resend's, on Brevo's API: spec [`brevo.md`](../../spec/brevo.md);
Resend's handbook [`resend.md`](./resend.md) explains the zoning rules both share.

> 5.x tree, regenerated when 5.x is removed; the SDK 6 tree is under Invariants.

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
account  · root, the account itself
│  ▸ List the sending domains of the mission and their recipient zones
│  ▸ List the contact lists of the mission
│  ▸ List the campaigns of the mission
│  ▸ List the transactional templates of the mission
│  ▸ Read delivery events of sent emails
│  ▸ Create contacts
│  ▸ Uncategorized write
├─ domain  · sorted by rules on identifier (`*.acme.com`) or by hand
│     ▸ Send an email to internal recipients
│     ▸ Send an email to allow-listed recipients
│     ▸ Send an email to any address
│     ▸ Send a batch of up to 100 emails
│     ▸ Read transactional email templates
│     ▸ Create and change transactional email templates
│     ▸ Uncategorized write
└─ list  · sorted by rules on name (`newsletter-*`) or by hand
      ▸ Read the contacts of a list
      ▸ Read campaigns and their statistics
      ▸ Change the membership of a list
      ▸ Draft a campaign
      ▸ Send a campaign to its list
      ▸ Uncategorized write
```

<!-- resource-tree:end -->

## Start here

- [`src/zones.ts`](../../../plugins/brevo/src/zones.ts) — address grammar and resource kinds, and
  the zone lists and worst zone the 5.x reader still computes until 5.x is removed; copied from
  Resend's `zones.ts` and `resources.ts` (plugins share no code).
- [`src/call.ts`](../../../plugins/brevo/src/call.ts) — `readCall`, the one reader: the slices and
  the action `execute` runs (a request, a local answer, a filtered list, a checked campaign).
- [`src/execute.ts`](../../../plugins/brevo/src/execute.ts) — filtering to the mission, the
  campaign check, discovery.
- [`src/parts.ts`](../../../plugins/brevo/src/parts.ts) — SDK 6: the parts of a call, from the
  slices, recipients and sending domain `readCall` gives;
  [`src/actions.yaml`](../../../plugins/brevo/src/actions.yaml) and
  [`src/resource-types.ts`](../../../plugins/brevo/src/resource-types.ts) declare what they name.

## Invariants

- **A recipient is `{ email, name? }`** and the address must be bare: no display name to parse, so
  no string can be decided on one address and delivered to another. A name with a control
  character, an angle bracket or a quote is refused.
- **The sender is the resource**: its domain must be a mission domain, exactly; a subdomain is
  another domain. Each recipient is a `recipient` under that domain, decided on the label the
  account's rules put it in (`send-to`); one no rule matches is Unsorted and receives nothing. The
  zone lists discovery still writes on the domain feed only the 5.x classifier, until 5.x is
  removed.
- **At most 50 recipients per email**, 1 to 100 versions per batch; a batch adds `send-batch` on
  the sending domain beside each recipient's `send-to`.
- No risk is qualified by a label (spec §8): `send-email-external-unbounded` is one risk a mission
  accepts or not; the trust level per label of the domain sets whether it asks first.
- **A campaign targets one list**: `create_campaign` sets `recipients.listIds` to the named list;
  `get_campaign` and `send_campaign` read the campaign first and decline unless its lists are
  exactly the named one and it targets no segment.
- **A template belongs to its sender's domain**: `get_template` and `update_template` take the
  mission `domain` and read the template first (`GET /smtp/templates/{id}`), declining one whose
  `sender.email` is on another domain; `list_templates` keeps only the mission domains' templates
  and drops Brevo's account-wide `count`. A new `sender` on update must be on a mission domain; a
  move writes on both domains. No tool sends a template.
- `list_domains`, `list_lists`, `list_campaigns` and `list_templates` are filtered to the mission; contacts and email
  events are account-level and are not.
- **The resource tree** (SDK 5.0, root word "account"; two grant levels, so a label has a
  `labels.level`):
  - root: "Check the account" (`read-domains`, `list-lists`, `list-campaigns`, `list-templates`),
    "Read delivery events" (`read-email-events`), "Create contacts" (`contact-write`);
  - domain: "Send emails", "Read email templates" (`read-templates`), "Write email templates";
  - list: "Check lists and campaigns" (`read-lists`, members only, and `read-campaigns`), "Run
    campaigns" (`list-member-write`, `campaign-draft`, `campaign-send`);
  - the fallback at all three (`levels: [root, domain, list]`).
- **The listings emit root leaves** (`domains.R` for `list_domains` and `describe_zones`,
  `lists.R`, `campaigns.R`, `templates.R`): a pattern cannot tell a listing from a read of one
  item, so only the classifier keeps a listing off the items' labels.
- **Splits of catalog 4**, each new id `carries_rights_of` the old one: `list-lists` ←
  `read-lists`, `list-campaigns` ← `read-campaigns`, `list-templates` ← `read-templates`,
  `list-member-write` ← `contact-write`. `create_contact` with `list_ids` needs both
  `contact-write` (root) and `list-member-write` (each list).
- **`get_email_events` reads every domain of the account** (P715: not filtered, it would take a
  lookup per `messageId`): a root right whose group says "all domains of the account".
- Attachments, schedules, a `templateId` on a send, custom headers and `messageVersions` as such are
  not declared arguments: asking for them is refused.

- **SDK 6: the tree.** The account is the root (ref `account`: Brevo gives no account id to what
  discovery reads), listed first by discovery; the sending domains (type `sending-domain`, word
  "domain": never `domain`, the recipient's rule field) and the lists sit under it. The
  recipients hang under each sending domain (`correspondentType`): named by the calls, never
  listed, sorted by rules on their `domain` or address; one no rule sorts is Unsorted and
  receives nothing.
- **SDK 6: a send is a domain part and a part per recipient.** `send_email` gives `send-from` on
  the sender's domain and one `send-to` per distinct address (to, cc, bcc, lower-cased); a batch
  adds `send-batch` on the domain (§2.1); a call counts once per label and action, never per
  address. `send-from` never passes alone (the sdk6 test checks every sample).
- **SDK 6: a campaign answers for its domain too** (intent "Hold a campaign to the label of its
  sending domain too"): `create_campaign` adds `campaign-from` on the sender's domain;
  `send_campaign` takes a required `sender_domain`, adds `campaign-from` on it, and `execute`
  declines a campaign whose sender is on another domain (`campaign N does not send from D`).
  Its recipients are the list's, never named: `campaign-from` stands beside the list's part.
- **SDK 6: porting.** The three zone risks go to `send-from` on the domain label that held them,
  at their most permissive (`most_permissive` in migration 0083's frozen inputs: every send also needs
  `send-to`, so nothing widens); their recipient side becomes the labels Internal and Allowlist,
  one rule per entry of the domain's lists, naming the domain as parent
  (migration 0083's frozen inputs); the external zone has none. `campaign-from` is new: the migration
  grants it beside the missions' `campaign-draft` and `campaign-send` (`grant_with`). The
  recipients' refs are `<domain>:<address>`. Every other id is kept; the fallback drops.

## Use cases and default limits

The test kit replays the use cases of [`src/demo.ts`](../../../plugins/brevo/src/demo.ts) on an invented account with a production and a staging sending domain, each with its zone lists, and two contact lists
and counts the calls of a busy working day per action (`tests/unit/sdk6.test.ts`): a heavy day,
not an average one, and every action reached by at least one use case. Each default limit is that
day times the headroom of the action's row (risk model §4.6: about twice the day for a harmless
read, tight for an act that cannot be repaired), rounded up to the next number of 1, 2, 3, 4, 5, 6,
8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100…: ×2 in row 1 (harmless), ×1.5 in row 2 (worth a
look), ×1.25 in row 3 (repairable at a price), ×1 in row 4 (cannot be repaired). The templates then
multiply it by 1, 3 or 10 (Careful, Trusting, Autonomous), so a low default stays workable. The
rate ceilings are the 5.x rate limits, unchanged: they protect the service's API, never a user's
right.

Use cases (runs per busy day): send one customer a transactional email (a receipt, a reply to a ticket) (30), send the team an internal notice, with a partner in copy (6), read the delivery events of a mail a customer did not receive (8), send a batch of personalised digests to a handful of customers (2), add a new contact and put them on the newsletter, or take one off (10), draft the monthly newsletter, check it, and send it to its list (1), read how the last campaigns did (3), read a transactional template, fix its wording, or create a new one (3), read the sending domains of the mission and whom each trusts (2), send a test email from the staging domain to the team (5).

| Action                                                                   | Row | Busy day | Default limit |
| ------------------------------------------------------------------------ | --- | -------- | ------------- |
| Read delivery events of sent emails (`brevo.read-email-events`)          | 2   | 16       | 25 per day    |
| List the sending domains of the mission (`brevo.read-domains`)           | 1   | 4        | 8 per day     |
| List the contact lists of the mission (`brevo.list-lists`)               | 1   | 10       | 20 per day    |
| List the campaigns of the mission (`brevo.list-campaigns`)               | 1   | 4        | 8 per day     |
| List the transactional templates of the mission (`brevo.list-templates`) | 1   | 3        | 6 per day     |
| Read the contacts of a list (`brevo.read-lists`)                         | 2   | 10       | 15 per day    |
| Read campaigns and their statistics (`brevo.read-campaigns`)             | 1   | 7        | 15 per day    |
| Send email from this domain (`brevo.send-from`)                          | 3   | 43       | 60 per day    |
| Send an email to this recipient (`brevo.send-to`)                        | 3   | 43       | 60 per day    |
| Send campaigns from this domain (`brevo.campaign-from`)                  | 3   | 2        | 3 per day     |
| Send a batch of up to 100 emails (`brevo.send-batch`)                    | 4   | 2        | 2 per day     |
| Create contacts (`brevo.contact-write`)                                  | 3   | 10       | 15 per day    |
| Change the membership of a list (`brevo.list-member-write`)              | 3   | 30       | 40 per day    |
| Draft a campaign (`brevo.campaign-draft`)                                | 1   | 1        | 2 per day     |
| Send a campaign to its list (`brevo.campaign-send`)                      | 4   | 1        | 1 per day     |
| Read transactional email templates (`brevo.read-templates`)              | 1   | 3        | 6 per day     |
| Create and change transactional email templates (`brevo.template-write`) | 2   | 6        | 10 per day    |

## Traps

- An **SMTP key** or an **MCP server key** is not an API key: Brevo answers 401 with it.
- Brevo may restrict API keys to **authorised IP addresses** (Security › Authorised IPs): the
  instance's outbound address must be authorised, or every call answers 401.
- `sendNow` answers 204 with no body; a campaign already sent answers 400.
- Brevo pages lists by 50: discovery reads at most 500.
- `read-domains` matches `domain[*].R`, not `domain[**].R`: a trailing `[**]` also matches deeper
  paths, so every template read would have touched it too.
- `PUT /smtp/templates/{id}` answers 204; a template body under 10 characters answers 400, so the
  plugin refuses it first.

## Outside the repo

- An **API key** made on SMTP & API › API Keys, the MCP option off. It does not expire; deleting
  it at Brevo ends the account.
- The owner labels each domain and list, and sorts recipients into labels by rules on the address
  or its domain, in the gateway; nothing in Brevo holds them.

## Debug

- `sender: 'x' is not a known sending domain` → select the domain; Brevo's sender must
  be on an authenticated domain anyway.
- A send refused on a recipient (`label-not-in-mission`, or `action-not-granted` on `send-to`) →
  the address is Unsorted or in a label the mission does not hold or does not grant `send-to`:
  sort it into a label by a rule, or grant the label; the mission's catalog shows the labels it
  holds and their rules.
- The agent asks who a domain sends to → `describe_zones` answers the mission's domains (ref, env)
  and points to the mission's catalog (`GET /mcp/catalog`), where the recipient labels and their
  rules are read (P893); it never answers the zone lists, which decide nothing in SDK 6.
- `campaign N does not target list L alone` → the campaign was edited in Brevo to add a list or a
  segment; recreate it on one list.
