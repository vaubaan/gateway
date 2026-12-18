---
title: Gmail plugin
tracks:
  - plugins/gmail/src/
  - plugins/gmail/package.json
last_reviewed: 2026-12-16
---

# Gmail plugin — handbook

`@vaubaan/plugin-gmail`: reads, drafts and labels over IMAP (`imap.gmail.com:993`) and sends over
SMTP (`smtp.gmail.com:465`, implicit TLS), both with the mailbox's app password
([gmail-over-imap-with-an-app-password](../../decisions/gmail-over-imap-with-an-app-password.md)).
One resource, the mailbox, granted whole; the owner's labels of the correspondents qualify the
permissions (gmail 3.0.0, SDK 3.3; [risk model §7.5](../../spec/gateway-risk-model.md)). Rules
common to every plugin: [services README](README.md).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

The account holds one mailbox: a call naming none is a call on it.

```text
google account  · root, the account itself
│  (no action: nothing reaches the google account)
└─ mailbox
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
   └─ correspondent  · sorted by rules on identifier (`*@acme.com`) or by hand
      └─ thread
         └─ message
```

<!-- resource-tree:end -->

## Start here

- [`src/classify.ts`](../../../plugins/gmail/src/classify.ts) — pure, fail closed; the labels of
  each address (`correspondentLabels`, from `ClassifyAccount.labels`), sensitive labels (from the
  account's setting, [`src/settings.ts`](../../../plugins/gmail/src/settings.ts)); [`src/q-parser.ts`](../../../plugins/gmail/src/q-parser.ts) and
  [`src/address.ts`](../../../plugins/gmail/src/address.ts) are its parsers.
- [`src/execute.ts`](../../../plugins/gmail/src/execute.ts) — `planOf()` checks every argument,
  then one IMAP session per call; `send_message` opens SMTP only, `send_draft` IMAP then SMTP.
- [`src/transport.ts`](../../../plugins/gmail/src/transport.ts) — the `imapflow` session;
  [`src/smtp.ts`](../../../plugins/gmail/src/smtp.ts) — the `nodemailer` send, one connection
  each, no pool.

## Invariants

- **Nothing reaches the root** (SDK 5.0, root word "google account"): every macro-action and the
  fallback sit at `mailbox`. Slices name no `mailbox[ref]`, so they reach the mailbox through
  `singleResource` (kept until SDK 6.0); the root card still shows the "nothing reaches" line.
- **A stale mailbox is refused at the classifier** (`staleMailboxDenial`): when the account's
  public field `email` no longer is the mailbox's address, the call is denied, never left to fall
  to root once the account holds no single live mailbox. `execute` checks the same against the
  credential.
- **A refused call opens no IMAP and no SMTP connection**: execute re-reads every argument with
  classify's functions before the session.
- **A draft or a send is priced per label of its recipients**, Bcc included: one
  `correspondent[<label>].draft-to.W` / `.send-to.W` slice per distinct label among them, an
  address carrying two labels bringing both, `unlabelled` for anyone no label is given to. Each is
  accepted, gated and charged on its own (`gmail[partners].send-to`). The mailbox's own address
  alone is `to-zone[self]` / `send-zone[self]`, outside the labels. 1 to 100 recipients.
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
  rename or delete it; its globs and addresses may change, from the next call. The executor's
  `describe_zones` answers the labels and their patterns, from `ExecuteContext.labels`.
- One string is one address (`addr` or `Name <addr>`); any other recipient shape denies. `TRASH`
  and `SPAM` are denied as labels: a deletion is not a label write.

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
