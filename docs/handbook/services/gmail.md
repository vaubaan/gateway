---
title: Gmail plugin
tracks:
  - plugins/gmail/src/
  - plugins/gmail/package.json
last_reviewed: 2026-12-18
---

# Gmail plugin — handbook

`@vaubaan/plugin-gmail`: reads, drafts and labels over IMAP (`imap.gmail.com:993`) and sends over
SMTP (`smtp.gmail.com:465`, implicit TLS), both with the mailbox's app password
([gmail-over-imap-with-an-app-password](../../decisions/gmail-over-imap-with-an-app-password.md)).
One resource, the mailbox, granted whole. In 5.x the owner's labels of the correspondents
qualified the permissions (gmail 3.0.0, SDK 3.3); SDK 6 refuses a qualifying level, so
`paths.ts` declares none and the 5.x catalog qualifies nothing (`gmail.send-to`, never
`gmail[partners].send-to`). The correspondents screen reads the sorting labels of the
correspondent type (lot 7's route, `correspondentType`). Rules
common to every plugin: [services README](README.md). Gmail 5.0.0 declares SDK 6 beside it
([plugin-sdk-6-porting](../plugin-sdk-6-porting.md)): the mailbox is the root, the account
itself, and the correspondent is a type under it, named by calls and sorted by the user's rules on
its address and its `domain` (`src/resource-types.ts`, `src/parts.ts`, `src/actions.yaml`);
Migration 0083's frozen inputs say where each former id went. `parts` declines with `ROOT_UNKNOWN`
when the mailbox is missing from the resources or two carry the root type (`rootResourceOf`:
never the first; reconnect the account).

The resource tree below is the 5.x one, regenerated when 5.x is removed; the SDK 6 tree is in the introduction above.

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

The account holds one mailbox: a call naming none is a call on it.

```text
google account  · root, the account itself
│  (no action: nothing reaches the google account)
└─ mailbox  · sorted by hand
   │  ▸ Read mailbox structure (labels, threads, message headers)
   │  ▸ Read messages from automated / notification senders
   │  ▸ Read existing drafts
   │  ▸ Read mail under a Gmail label you marked sensitive
   │  ▸ Bulk read across the mailbox (non-discriminating query)
   │  ▸ Read messages from the correspondents of a label
   │  ▸ Create a draft addressed to the mailbox itself only
   │  ▸ Create a draft to the correspondents of a label
   │  ▸ Send a message to the mailbox itself only
   │  ▸ Send a message to the correspondents of a label
   │  ▸ Apply / remove labels on a thread or message (single)
   │  ▸ Create a user label
   │  ▸ Bulk apply / remove labels across many threads
   │  ▸ Uncategorized Gmail write
   └─ correspondent
      └─ thread
         └─ message
```

<!-- resource-tree:end -->

## Start here

- [`src/classify.ts`](../../../plugins/gmail/src/classify.ts) — pure, fail closed; the labels of
  each address (`correspondentLabels`, from `ClassifyAccount.labels`), sensitive labels (from the
  account's setting, [`src/settings.ts`](../../../plugins/gmail/src/settings.ts)); [`src/q-parser.ts`](../../../plugins/gmail/src/q-parser.ts) and
  [`src/address.ts`](../../../plugins/gmail/src/address.ts) are its parsers.
- [`src/parts.ts`](../../../plugins/gmail/src/parts.ts) — the SDK 6 split, with the classifier's
  own argument readers; [`src/demo.ts`](../../../plugins/gmail/src/demo.ts) — the use cases the
  default limits come from.
- [`src/execute.ts`](../../../plugins/gmail/src/execute.ts) — `planOf()` checks every argument,
  then one IMAP session per call; `send_message` opens SMTP only, `send_draft` IMAP then SMTP.
- [`src/transport.ts`](../../../plugins/gmail/src/transport.ts) — the `imapflow` session;
  [`src/smtp.ts`](../../../plugins/gmail/src/smtp.ts) — the `nodemailer` send, one connection
  each, no pool.

## Invariants

- **SDK 6 splits a call into parts** ([`src/parts.ts`](../../../plugins/gmail/src/parts.ts)),
  never reading the user's labels (they place the parts afterwards). A search bounded by
  `from:<address>` clauses has a `read-from` part on each sender, `fields: { domain }`; a fetch or
  a search not bounded by its senders has `read-any-sender` on the mailbox (risk model §3.1, the
  part on the parent), `bulk-read` too when nothing bounds it. A draft or a send has one part per
  recipient (`correspondentParts`), the mailbox's own address one like any other (a draft to
  nobody is a part on it); discovery lists no correspondent. The self zone's rights go to the label `self`
  (migration 0083's frozen inputs): a default rule `name is <account_email>` (the value read from the mailbox's metadata when the rule is written: when the account is added, and by the migration) sends the account's own address to the label `self`, which starts with no rights; without that value the rule is not written and the address stays Unsorted (P783: no built-in correspondent). A no-reply sender is the address it is: the 5.x `automated` case
  needed the owner's labels to stay unspoofable, which a split never sees; its rights drop. Writing a label that
  is or may be sensitive is `sensitive-label-write`, not the fallback. The `self` rule is the only default
  rule, and it grants nothing: nobody is trusted before the user says so (§2.3). A right held for `unlabelled` in 5.x drops at the
  migration: Unsorted holds none.
- **Nothing reaches the root** (SDK 5.0, root word "google account"): every macro-action and the
  fallback sit at `mailbox`. Slices name no `mailbox[ref]`, so they reach the mailbox through
  `singleResource` (kept until SDK 6.0); the root card still shows the "nothing reaches" line.
- **A stale mailbox is refused at the classifier** (`staleMailboxDenial`): when the account's
  public field `email` no longer is the mailbox's address, the call is denied, never left to fall
  to root once the account holds no single live mailbox. `execute` checks the same against the
  credential.
- **A refused call opens no IMAP and no SMTP connection**: execute re-reads every argument with
  classify's functions before the session.
- **A draft or a send is decided per recipient**, Bcc included: one `draft-to` / `send-to` part
  on each recipient's correspondent (`parts.ts`, `addressed`), decided on the label the account's
  rules put that address in; each must pass, and an address no rule matches is Unsorted and
  receives nothing. The mailbox's own address is a correspondent like any other (the default rule
  sends it to `self`); a draft to nobody is a part on it. 1 to 100 recipients for a send.
- **`send_draft` is priced on the recipients its arguments declare**: execute reads the draft's
  envelope and refuses it unsent (`recipients_mismatch`) unless To, Cc and Bcc are exactly the
  declared ones. It relays the stored source byte for byte minus its `Bcc` header, then removes the
  draft from Drafts (`draft_removed: false` if that fails after the send).
- **Recipients go to SMTP as the envelope**, never re-read from headers; Bcc is never a header of
  what is sent. Gmail files the sent copy in Sent itself: nothing is appended.
- Nothing of an SMTP dialogue is logged: nodemailer's logger is off, a failure logs its class and
  the plugin's code only (ADR
  [provider-error-text-stays-with-the-agent](../../decisions/provider-error-text-stays-with-the-agent.md)).
- **A search is bounded only** when it is a pure conjunction with a positive `from:` naming one full
  address: it reads from that address's labels. Anything else (`OR`, parentheses, quotes,
  `from:support`, a domain) also reads from `unlabelled` and costs `bulk-marker`. `get_thread` /
  `get_attachment` always read from `unlabelled` (the sender is unknown before the fetch).
- **Sensitive labels cannot be opted into**: once the owner names Gmail labels in the account's
  setting `sensitive_labels` ("Gmail labels treated as sensitive", comma-separated, sub-labels
  count), a thread fetch always touches `sensitive-label[*]`, and a search only escapes it with
  `-label:<l>` written for each of them. Writing a label that is or may be sensitive lands on the
  fallback, which no macro-action offers. These are labels of the owner's Gmail, never the
  gateway's labels of the correspondents; the setting is read at each call (`ClassifyAccount.settings`,
  `ctx.settings` for `describe_zones`), never copied onto the mailbox. A list still in the
  mailbox's metadata is ignored: migration 0068 moved it into the setting.
- A label matches by its globs (comma-separated, `*` any run, case aside) or by the addresses given
  by hand, exactly, never by substring; a no-reply local part is `automated` only on an address
  that carries a label. With no label, every correspondent is `unlabelled`. Nothing suggests a
  label from the mailbox's domain: `*@gmail.com` would make every Gmail user internal.
- **A label the permissions of a running mission name keeps its name**: the gateway refuses to
  rename or delete it; its globs and addresses may change, from the next call.
- **`describe_zones` lists no correspondent** (P893): it answers the mailbox, the sensitive labels
  and a sentence (`labels_of_people`) pointing to the mission's catalog (`GET /mcp/catalog`), which
  shows per account and type the labels the mission holds and the rules in order. A list of
  correspondents, even empty, would tell the agent nobody is sorted; the unit test of
  `execute.test.ts` fails on any `correspondents` / `not_labelled` key or a label's pattern.
- One string is one address (`addr` or `Name <addr>`); any other recipient shape denies. `TRASH`
  and `SPAM` are denied as labels: a deletion is not a label write.

## Demo data, use cases and default limits

`src/demo.ts` is invented: Hugo, founder of a small consultancy, one mailbox whose account marks
the Gmail label `Payroll` sensitive (the demo's `account`). His busy day: the inbox triaged four
times, eight client follow-ups drafted for him to review, three quotes he left in Drafts sent, six
colleagues answered, the summary of the day mailed to himself, one payroll question, one client
label set up. Every thread fetched reads from any sender and, while a label is marked sensitive,
reads that label too: that is why `read-any-sender` and `read-sensitive-label` are high.

The rule of the margin (lot 8, from risk model §4.6): default limit = the busy day × 2 for row 1
(harmless), × 1.5 for row 2, × 1.25 for row 3, × 1 for row 4 (cannot be repaired), rounded up to
the next of 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250,
300, … The templates then multiply by 1, 3 and 10 (Careful, Trusting, Autonomous). Rate ceilings
are the service's speed and did not change.

| Action                                                                                     | Row | Busy day | Default limit |
| ------------------------------------------------------------------------------------------ | --- | -------- | ------------- |
| Read mailbox structure (labels, threads, message headers) (`gmail.read-mailbox`)           | 1   | 39       | 80 per day    |
| Read mail whoever sent it (`gmail.read-any-sender`)                                        | 1   | 24       | 50 per day    |
| Read existing drafts (`gmail.read-drafts`)                                                 | 1   | 3        | 6 per day     |
| Read mail under a Gmail label you marked sensitive (`gmail.read-sensitive-label`)          | 2   | 21       | 40 per day    |
| Bulk read across the mailbox (non-discriminating query) (`gmail.bulk-read`)                | 2   | 4        | 6 per day     |
| Apply / remove labels on a thread or message (single) (`gmail.label-write`)                | 1   | 9        | 20 per day    |
| Create a user label (`gmail.label-create`)                                                 | 1   | 1        | 2 per day     |
| Apply, remove or create a Gmail label you marked sensitive (`gmail.sensitive-label-write`) | 3   | 1        | 2 per day     |
| Read messages from a correspondent (`gmail.read-from`)                                     | 1   | 15       | 30 per day    |
| Create a draft to a correspondent (`gmail.draft-to`)                                       | 1   | 8        | 20 per day    |
| Send a message to a correspondent (`gmail.send-to`)                                        | 4   | 10       | 10 per day    |

The use cases, calls per run, and runs in a busy day:

- `triage-the-inbox` — 1 search_threads, 3 get_thread, 2 label_thread; 4 runs.
- `follow-up-with-a-client` — 1 search_threads, 1 get_thread, 1 create_draft; 8 runs.
- `send-a-prepared-quote` — 1 list_drafts, 1 send_draft; 3 runs.
- `answer-a-colleague` — 1 search_threads, 1 send_message; 6 runs.
- `mail-the-day-summary` — 1 send_message; 1 run.
- `answer-a-payroll-question` — 1 search_threads; 1 run.
- `set-up-a-client-label` — 1 create_label, 1 label_thread; 1 run.

## Traps

- Folders are found by SPECIAL-USE (`\All`, `\Drafts`), never by name: Gmail localizes
  `[Gmail]/All Mail`. The system container is found by structure, never by the name `[Gmail]`.
- A user label is addressed by its **name** over IMAP; a `STORE` to a missing label would create it,
  so the executor answers `not_found` first.
- `-label:legal` does not exclude a nested label upstream: the owner lists nested labels one by one.
- `imapflow`: an unhandled `error` event ends the process (a listener is set); no command may run
  inside a fetch (bodies are downloaded after); it is external to the Next build
  (`apps/gateway/next.config.ts`, `scripts/build-commands.mjs`).
- An SMTP sign-in refusal is the tool error `smtp_sign_in_refused`, never an `UpstreamAuthError`:
  a Workspace admin can block SMTP while IMAP works, and the account must not be marked to
  reconnect for it.
- `smtp_unavailable` (timeout, reset) after the data was handed over may still mean sent: the agent
  checks `in:sent` before sending again.
- Removing a sent draft expunges it from Drafts only; with All Mail shown in IMAP, Gmail's
  "When a message is marked as deleted…" setting decides whether a copy stays archived.
- Gmail's own limits (Workspace: 2 000 messages a day, 100 recipients per SMTP message; a consumer
  account sends fewer). Over the limit Gmail refuses every send for up to 24 hours; missions budget
  under it.
- A Workspace administrator can turn off app passwords, or SMTP for the domain: reads work, sends
  fail with `smtp_sign_in_refused`.
- Untested against a real account: behaviour is taken from Google's IMAP extension docs,
  `imapflow`'s and `nodemailer`'s docs. That Gmail SMTP files its own Sent copy comes from mail
  client documentation, not from Google's.

## Outside the repo

- 2-Step Verification on, then an app password (16 letters); IMAP must be on, and "Show in IMAP" on
  for All Mail and Drafts. A Workspace admin can disable app passwords. No scopes, no expiry; the
  gateway cannot delete it (the app passwords page).
- The owner writes the labels of the correspondents in the account page's "Correspondents"
  section (`internal = *@myorg.com`, `partners = *@vendor.com` and addresses by hand), and names
  the Gmail labels to treat as sensitive in the Settings section ("Gmail labels treated as
  sensitive"). Migration 0051 made `internal` and `partners` from the old zoning lists; a
  public webmail domain among the internal ones was left out and needs a look by hand.

## Debug

- Search refused on `gmail[unlabelled].read-from` / `bulk-read` → not bounded by `from:<full address>`.
- Read refused on `read-sensitive-label` → add `-label:<name>` per declared label, or accept it.
- Send refused on `gmail[unlabelled].send-to` while the mission sends to partners → one recipient
  carries no label: label it, or accept "Send to anyone not labelled".
- `send_draft` answers `recipients_mismatch` → declare To, Cc and Bcc as `list_drafts` shows them.
- `smtp_sign_in_refused` while reads work → the admin blocks SMTP or app passwords for the account.
- `Gmail refused the IMAP sign-in of …` → wrong or revoked app password, disabled by the admin, or
  IMAP off.
- `folder_not_found` → Gmail settings, Labels, "Show in IMAP".
- `unsupported_label` → `SENT`, `DRAFT`, `CHAT`, `CATEGORY_*` are not writable over IMAP.
- `identifiers of plugin 'gmail'` … `execute sends 1 request(s)` → a tool opened a session before
  refusing an argument: move the check into its `plan*` function.
