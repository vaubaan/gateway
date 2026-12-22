---
title: Outlook plugin
tracks:
  - plugins/outlook/src/
  - plugins/outlook/tests/unit/
  - plugins/outlook/package.json
last_reviewed: 2026-12-23
---

# Outlook plugin — handbook

`@vaubaan/plugin-outlook`: mail and calendar of one Microsoft 365 or Outlook.com account, its own 23
tools on Microsoft Graph v1.0 (`https://graph.microsoft.com/v1.0`), called with an access token from
the OAuth broker's `microsoft` provider
([outlook-through-the-oauth-broker-microsoft-provider](../../decisions/outlook-through-the-oauth-broker-microsoft-provider.md),
[broker contract](../oauth-broker-contract.md)). Its resources are the account's mailbox and each of
its calendars (level `mailbox` or `calendar`, Lot 7); no service label. Mail follows Gmail's correspondents (each address sorted into a
label by the user's rules), the calendar Google Calendar's. Rules common to every plugin:
[services README](README.md). Outlook 2.0.0 declares SDK 6 beside it ([plugin-sdk-6-porting](../plugin-sdk-6-porting.md)): the
Microsoft account is the root (ref the id Graph gives the user, `/me` `id`), holding the calendar
list and free/busy; the mailbox and each calendar hang under it (`src/resource-types.ts`,
`src/parts.ts`, `src/actions.yaml`). `parts` declines every call with `ROOT_UNKNOWN` when the root is missing (reconnect the account). Under the mailbox, the correspondent a mail is from or to; under each
calendar, the attendee an event invites: named by calls by their address, sorted by the user's
rules on the address and its `domain` (decision A, the SDK's `correspondentType`). Neither the
mailbox nor a calendar is the root, so both types are `underParent`: a person's ref is
`<mailbox or calendar ref>:<address>`, and a rule may name the parent. A message
whose sender is unknown before it is read, and a search not bounded by exactly one sender, are
`read-any-sender` on the mailbox. Migration 0083's frozen inputs drop every zone right held on the
mailbox or a calendar but the unknown sender (`read-any-sender`), and
turn the zoning lists into the labels `internal`, `allowlist` and `self`, one entry per action.
On the correspondent and the attendee, a default rule `name is <account_email>` (the value read from the parent's metadata when the rule is written: when the account is added, and by the migration) sends the account's own address to the label `self`, which starts with no rights; without that value the rule is not written and the address stays Unsorted (P783: no built-in correspondent).

The resource tree below is the 5.x one, regenerated when 5.x is removed; the SDK 6 tree is in the introduction above.

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
microsoft account  · root, the account itself
│  ▸ List the calendars of the account
│  ▸ Read when people are free or busy
├─ mailbox  · sorted by rules on name (`*@contoso.com`) or by hand
│  │  ▸ Read the mailbox structure (folders, message lists, attachment lists)
│  │  ▸ Read messages from automated / notification senders
│  │  ▸ Read messages from internal-domain senders
│  │  ▸ Read messages from known external contacts (allowlist)
│  │  ▸ Read messages from unknown senders
│  │  ▸ Read existing drafts
│  │  ▸ Bulk read across the mailbox (non-discriminating search)
│  │  ▸ Create a draft or a reply draft (any recipient)
│  │  ▸ Create a draft addressed to the mailbox itself only (or to nobody yet)
│  │  ▸ Create a draft addressed to internal recipients only
│  │  ▸ Create a draft to pre-approved external contacts (allowlist)
│  │  ▸ Send a message to the mailbox itself only
│  │  ▸ Send a message to internal recipients only
│  │  ▸ Send a message to pre-approved external contacts (allowlist)
│  │  ▸ Send a message to any external recipient
│  │  ▸ Move a message, mark it read or unread, flag it, set its categories
│  │  ▸ Create a mail folder
│  │  ▸ Uncategorized Outlook write
│  └─ folder
└─ calendar  · sorted by rules on name (`Team*`) or by hand
      ▸ Read events (subjects, times, places, attendees, bodies)
      ▸ Create events
      ▸ Change events (time, subject, body, place, attendees)
      ▸ Delete events
      ▸ Answer invitations (accept, tentative, decline)
      ▸ Invite people of the company
      ▸ Invite people outside the company
      ▸ Let Exchange mail the attendees about a change or a cancellation
      ▸ Uncategorized Outlook write
```

<!-- resource-tree:end -->

## Start here

- [`src/parts.ts`](../../../plugins/outlook/src/parts.ts) — the SDK 6 split, on what
  `readOutlookCall` read; [`src/demo.ts`](../../../plugins/outlook/src/demo.ts) — the use cases the
  default limits come from. The root is found by its type, never as the mailbox or a calendar
  (`mailboxesOf`, `calendarsOf` leave it out).
- **The 5.x classify stays until the host switch** (porting guide: the 5.x members go when 5.x
  is removed): the refusal of a draft outside the allowlists lives in `classify` only, since
  `parts` and `execute` let the user's rules on each correspondent decide.
- **`describe_zones` answers no zoning** (P893): the mailbox, its address and a sentence
  (`labels_of_people`) pointing to the mission's catalog (`GET /mcp/catalog`), which shows per
  account and type the labels the mission holds and the rules in order. The zone lists still on
  the mailbox's metadata decide nothing in SDK 6; `execute-mail.test.ts` fails if one comes back.
- [`src/call.ts`](../../../plugins/outlook/src/call.ts) — `readOutlookCall`, shared by classify and
  execute: mailbox, identifiers, addresses, zones, argument rules.
- [`src/mission-resources.ts`](../../../plugins/outlook/src/mission-resources.ts) — the mission's
  mailbox and calendars a call names, and `calendarZoning`.
- [`src/classify.ts`](../../../plugins/outlook/src/classify.ts) — the slice table in its header.
- [`src/mail.ts`](../../../plugins/outlook/src/mail.ts), [`src/calendar.ts`](../../../plugins/outlook/src/calendar.ts)
  — the requests; [`src/graph.ts`](../../../plugins/outlook/src/graph.ts) — the one request helper.

## What a refusal of parts() says

`parts` receives every resource of the account, the mission's and the others, so a refusal repeats only what the agent gave and points to where it finds what it may name: it names no resource and counts none (porting guide, "What a refusal of parts() says"; `assertDeclinesTellNothing` in `tests/unit/sdk6.test.ts`). **From the root, yes; from the list, no.** A resource a call leaves out is never taken as "the only one" of the account's list. It may come from the account's declared root, which discovery writes on it (`accountResource`): `metadata.account_email`, the account's address, and `metadata.default_calendar`, the Graph id of its default calendar.

- **Mailbox.** An Outlook account has exactly one mailbox by construction (`/me`): a fact of the root, not a guess. A mail tool without `mailbox` acts on `mailboxRefOf(<the root's address>)`; a root discovered before it carried the address declines `mailbox: argument missing; …` (`MAILBOX_MISSING`), naming nothing. Outlook lists no mailbox: the refusal points to the mission's catalog (`/mcp/catalog`).
- **Calendar.** `calendar` is **required** on every event tool, with no implicit default (`CALENDAR_MISSING`). The agent may give Outlook's alias `default`: it names the calendar the root's `default_calendar` names. When that calendar is not among the resources given, the refusal says `'default' is not a known calendar` and never which calendar it is. Every calendar refusal points to `outlook__list_calendars`.
- `list_calendars` and `suggest_time` zone on the root's address, never on a calendar of the list.

**The root reaches `execute` read-only** (Refacto, 2026-12-21): `execute` reads the call again against `resourcesWithRoot(ctx)`, what the mission reaches (`ctx.resources`, `held.reached`) plus the account's root in `ctx.root`, which the host passes whether or not the mission picks the root label. So a mission that holds the calendar without the root gets `default` and a mail call without `mailbox` resolved from the root, as `parts()` did. The root carries no right there and is never a target of the call: `ctx.resources` stays what the mission reaches (`tests/unit/execute*.test.ts`, "a mission that holds the calendar… without the root").

## 1. Data model

| Plane      | Root                | Below                                                                                                   |
| ---------- | ------------------- | ------------------------------------------------------------------------------------------------------- |
| `mail`     | `mailbox[<ref>]`    | `folder`, `message` → `attachment`, `draft`; markers `from-zone`, `to-zone`, `send-zone`, `bulk-marker` |
| `calendar` | `calendar[<id>\|*]` | `event` → `delete`, `response`, `notify`; marker `guests`                                               |
| `calendar` | `free-busy`         | —                                                                                                       |

Every mail slice names the mission resource. Each calendar is a resource (`/me/calendars` at
discovery, ref its Graph id, `metadata.default` on the default one), sorted by the owner's rules
as on Google Calendar: a calendar slice names it, and the call is decided on its label. `default`
names the calendar the root's `default_calendar` names (discovery copies the id of the calendar it
marks default onto the root). An event call is refused when it names no calendar, or when the
calendar it names (`default` included) is not among the resources given: an event slice always
names a calendar the mission holds ("What a refusal of parts() says" above). **Calendar tools never need the mailbox** (P715 §4): they take no
`mailbox` argument, and guests are zoned on the calendar's own metadata (`account_email`,
`internal_domains`), which discovery copies from the account onto every calendar; the owner edits a
calendar's `internal_domains` like the mailbox's. When the mission also holds the mailbox, its
address fills a calendar that has none and its internal domains join the calendar's
(`calendarZoning`): a calendar stored by 2.0.0-alpha.50 or earlier carries neither, and its calls
were zoned on the mailbox then (every call needed it), owner edits included, so they still are,
never narrower. A calendar with neither and no mailbox in the mission zones every guest
`external` until the next discovery. `suggest_time` reads the account's address off a calendar of
the mission, else the mailbox's, else from `GET /me`. No sensitive-label marker in this version (Outlook
categories could play that part later).

## 2. Tool → parts

What decides a call in SDK 6 is `parts` ([`src/parts.ts`](../../../plugins/outlook/src/parts.ts)),
checked against `toolActions`. `m` the mailbox, `c` a calendar of the mission (`default`
resolved), `r` the root; a person part is one per address, on the correspondent (mail) or the
attendee (event) under `m` or `c`, decided on the label the account's rules put that address in.
The 5.x slices stay in the header of [`src/classify.ts`](../../../plugins/outlook/src/classify.ts)
until 5.x is removed.

| Tool                                        | Parts                                                                                                                                                    |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `describe_zones`, `list_folders`            | `read-mailbox` on `m`                                                                                                                                    |
| `search_messages`                           | one `from:` sender: `read-mailbox` + `read-from` on that correspondent; else `read-mailbox` + `read-any-sender` + `bulk-read`; + `read-drafts` in Drafts |
| `get_message`, attachments                  | `read-mailbox` + `read-any-sender` on `m` (the sender is known only after the fetch)                                                                     |
| `list_drafts`                               | `read-drafts` on `m`                                                                                                                                     |
| `create_draft`                              | `draft-write` on `m` + `draft-to` on each recipient (to, cc, bcc)                                                                                        |
| `create_reply_draft`                        | `draft-write` + `read-mailbox` + `read-any-sender` on `m` (it quotes the message it answers, a copy's source) + `draft-to` on each recipient (to, cc)    |
| `send_message`, `send_draft`                | `send-to` on each recipient (to, cc, bcc), the account's own address included                                                                            |
| `move_message`, `update_message`            | `message-organize` on `m`                                                                                                                                |
| `create_folder`                             | `folder-create` on `m`                                                                                                                                   |
| `list_calendars`, `suggest_time`            | `calendar-list`, `free-busy-read` on `r`                                                                                                                 |
| `list_events`, `search_events`, `get_event` | `event-read` on `c`                                                                                                                                      |
| `create_event`                              | `event-create` on `c` + `invite` on each attendee it adds, the account left out                                                                          |
| `update_event`                              | `event-change` + `notify-guests` on `c` + `invite` on each attendee it adds                                                                              |
| `delete_event`                              | `event-delete` + `notify-guests` on `c`                                                                                                                  |
| `respond_to_event`                          | `event-respond` on `c`                                                                                                                                   |

## 3. Actions

[`src/actions.yaml`](../../../plugins/outlook/src/actions.yaml): on the root `calendar-list`,
`free-busy-read`; on the mailbox `read-mailbox`, `read-any-sender`, `read-drafts`, `bulk-read`,
`draft-write`, `message-organize`, `folder-create`; on the correspondent `read-from`, `draft-to`,
`send-to`; on a calendar `event-read`, `event-create`, `event-change`, `event-delete`,
`event-respond`, `notify-guests`; on the attendee `invite`. Who mail reaches or comes from is the
label of the correspondent; who an event invites, the label of the attendee: the owner sorts an
address into a label by a rule on it or its `domain`, and an address no rule matches is Unsorted,
with no rights. The 5.x risk catalog (`src/risk-catalog.yaml`, macro-actions included) stays
beside it until 5.x is removed.

## 4. Coverage

The samples cover every tool and every action (`sdk6.test.ts`, `assertPartsCoverage`).

| Action                                          | Tools                                                          |
| ----------------------------------------------- | -------------------------------------------------------------- |
| `read-mailbox`                                  | describe_zones, list_folders, search, get_message, attachments |
| `read-from`                                     | search_messages bounded by one `from:`                         |
| `read-any-sender`                               | get_message, attachments, create_reply_draft; any other search |
| `bulk-read`                                     | any search not bounded by one `from:`                          |
| `read-drafts`                                   | list_drafts, search_messages in Drafts                         |
| `draft-write`, `draft-to`                       | create_draft, create_reply_draft                               |
| `send-to`                                       | send_message, send_draft                                       |
| `message-organize`                              | move_message, update_message                                   |
| `folder-create`                                 | create_folder                                                  |
| `calendar-list`, `free-busy-read`, `event-read` | list_calendars; suggest_time; list/search/get_event            |
| `event-create`/`change`/`delete`/`respond`      | create_event; update_event; delete_event; respond_to_event     |
| `invite`                                        | create_event, update_event (each attendee added)               |
| `notify-guests`                                 | update_event, delete_event (always)                            |

`create_reply_draft` takes `read-mailbox` too: it reads the message it quotes, as `get_message`.

## 5. Edge cases

- **`get_message` is a read from an unknown sender**, always, as Gmail's `get_thread`: the sender is
  known only after the fetch. Attachments too (names and contents are anyone's text).
- **A search is bounded only by exactly one `from:<address>`**; then every message returned is that
  sender's: Graph filters it (`$filter`), or, after a full-text `$search`, the executor drops the
  others (`holdsQuery`, also applied after `$filter` as a second lock). Anything else is
  `read-any-sender` + `bulk-read` on the mailbox. The grammar is closed: OR, negation, quotes, parentheses,
  wildcards, KQL operators (`AND`, `OR`, `NOT`, `NEAR`) and unknown operators are refused, so the
  `$search` value is a list of plain words inside one pair of quotes.
- **`$search` and `$filter` are never combined**: Graph documents no such combination on messages
  and says unsupported combinations "might fail silently". A `$filter` always starts with
  `receivedDateTime ge …` (1900-01-01 without `after:`) so `$orderby=receivedDateTime desc` holds
  (`InefficientFilter` otherwise).
- **A reply draft's recipients are replaced by the declared ones**: `createReply`/`createReplyAll`
  prefill recipients unknown before the call, so a PATCH sets `toRecipients`/`ccRecipients` to the
  declared lists and `bccRecipients` to empty. If the PATCH fails, the new draft is deleted and
  the failure thrown: no draft is left with recipients the call was not priced on.
- **`send_draft` is compared with the stored draft**: priced on the declared recipients, it reads
  the draft (`isDraft`, the three recipient lists) and refuses, unsent, any difference.
- **Writes return no content**: Graph answers a PATCH, a move and a reply draft with the whole
  message, body (and the quoted original) included; the executor returns ids and recipients only,
  so a write never reads mail its permission did not price.
- **`notify` on every update and deletion**: Graph has no `sendUpdates` switch; Exchange mails the
  attendees of a meeting the account organises. The attendees are unknown before the call, so the
  classifier always adds `event[e].notify.W`.
- **A move to Deleted Items is refused**: `deleteditems`, `recoverableitemsdeletions`,
  `junkemail` and `outbox` by name in the classifier; a folder id is checked in the executor
  against their ids and walked up its parents (10 levels, deeper refused). No delete tool exists.
- **Immutable ids**: every request sends `Prefer: IdType="ImmutableId"` (a message id otherwise
  changes when it moves); message and event reads add `outlook.body-content-type="text"`.
- **Consumer domains are not internal**: discovery seeds `internal_domains` with the account's
  domain unless it is `outlook.com`, `hotmail.*`, `live.*`, `msn.com` or a common free-mail domain
  (a personal Microsoft account may use a Gmail address).
- **403 is not 401**: a 401 is a rejected token (the host refreshes through the broker and
  retries); Graph's 403 (`ErrorAccessDenied`, a tenant policy, a mailbox not licensed) is reported
  as an upstream failure and never expires the account (upstream stage). 429 carries
  `Retry-After`.
- **No revocation at Microsoft**: the broker's `/revoke` for `microsoft` calls nothing (Microsoft
  has no endpoint for one refresh token; `revokeSignInSessions` would sign the person out
  everywhere). The gateway erases its copy; `manualRevocation` tells the person where to remove
  the app.
- **An address the slice grammar cannot carry** (`alice+ops@…`) makes the mailbox segment `[*]`;
  an id holding `+` or `=` makes its segment `[*]`: classified on every instance, the value sent
  unchanged.

## 6. Credential, discovery, execution, tests

- `oauth2`, `broker: { provider: 'microsoft' }`, eight scopes; `offline_access` is what makes
  Microsoft issue a refresh token. `missingScopes` compares the four Graph permissions only,
  case-insensitively, the `https://graph.microsoft.com/` prefix tolerated; an empty list is "not
  reported".
- Discovery: `GET /me?$select=id,displayName,mail,userPrincipalName` → the mailbox, ref the
  address (`mail`, else `userPrincipalName`) lower-cased with `@` as `~`; no address → a
  `CredentialRefusal`; 403 → `PROFILE_REFUSED`. Then `GET /me/calendars` → one resource per
  calendar, carrying the account's `account_email` and seeded `internal_domains`.
- Execution: one reader (`readOutlookCall`), requests built field by field; bodies are sent as
  `{ contentType: 'Text' }`, recipients as `{ emailAddress: { address } }`; events are addressed
  under their calendar (`/me/calendar/events/{id}`, `/me/calendars/{c}/events/{id}`), never
  `/me/events/{id}`; times are sent and read in UTC. Lists return the first page.
- Tests: see the plugin README; `assertIdentifiersRefused` runs on every sample.

## Identifiers

| Grammar                                      | Accepts                                                    | Lands in                                                    |
| -------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------- |
| `graphId`                                    | `[A-Za-z0-9+=_-]{1,512}` (no `/`, `.`, `%`)                | a path segment, percent-encoded; a slice via `identSegment` |
| `folderRef`                                  | a well-known name (lower-cased) or a `graphId`             | a path segment; `destinationId` in a body                   |
| mailbox                                      | a ref of the mission, or one address mapped to its ref     | the slice root; never a URL (`/me` is used)                 |
| `parseAddress`                               | one bare address, ≤ 320 characters (Gmail's rules)         | JSON bodies; an OData literal (quote doubled)               |
| `instantOf`, `localDateTime`, `timeZoneName` | RFC 3339 with offset; local date-time; Windows/IANA name   | query strings (`URLSearchParams`), JSON bodies              |
| `queryWord`                                  | letters/digits first, then `. _ ' @ -`, not a KQL operator | `$search` inside quotes; client-side checks                 |

Undeclared arguments are refused in classify and in execute (one reader); requests are built
field by field.

Two barriers, two roles: the grammar (`graphId`, `folderRef`) checks an id's shape and refuses
`a b`, `*`; `pathSegment` (through `segment` in `graph.ts`) checks only the URL path structure
(one segment: not empty, no dot segment, no `/ ? # % \` nor control character, then
percent-encoded). It lets a well-formed-but-wrong value through encoded (`a b` → `a%20b`), so the
grammar is the shape barrier; each is proved alone in `tests/unit/identifiers.test.ts`.

## Tools deliberately left out

- `delete_message` and permanent deletion: no deletion of mail is offered.
- `forward`, `reply`, `replyAll`: they send content to recipients unknown before the call; draft,
  then `send_draft`.

- `sendMail` with attachments: no upload path is modelled.
- Mail rules, mailbox settings and automatic replies: posture changes with no risk modelled.
- Other users' and shared mailboxes (`/users/{id}`): one account is one account.
- Calendar sharing and permissions: a change of who can read the agenda, not modelled.
- `event: cancel` with a message: `delete_event` covers it.
- Contacts, To Do, Teams: other services, not asked for.

The first two lines are the plugin's `excludedTools` (`identity.ts`), shown on its public page:
`outlook__delete_message`, `outlook__forward_message`, `outlook__reply_message` and
`outlook__reply_all_message`; the other lines name no tool.

## Demo data, use cases and default limits

`src/demo.ts` is invented: Inès, office manager of a small accounting firm, one Microsoft 365
account. Her busy day: the inbox triaged four times, eight client mails read with their
attachment, three mails she prepared sent, four colleagues told, a note left for tomorrow,
meetings planned (three), checked (four), answered (three), moved (two) and cancelled (one), a
new client filed, eight replies drafted for her to review. The client, the colleague and the
guests are correspondents and attendees the calls name; the mailbox and the calendar carry what
discovery writes on them (her address, her firm's domain).

The rule of the margin (lot 8, from risk model §4.6): default limit = the busy day × 2 for row 1
(harmless), × 1.5 for row 2, × 1.25 for row 3, × 1 for row 4 (cannot be repaired), rounded up to
the next of 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250,
300, … The templates then multiply by 1, 3 and 10 (Careful, Trusting, Autonomous). Rate ceilings
are the service's speed and did not change.

| Action                                                                                           | Row | Busy day | Default limit |
| ------------------------------------------------------------------------------------------------ | --- | -------- | ------------- |
| Read the mailbox structure (folders, message lists, attachment lists) (`outlook.read-mailbox`)   | 1   | 58       | 120 per day   |
| Read mail whoever sent it (`outlook.read-any-sender`)                                            | 1   | 48       | 100 per day   |
| Read existing drafts (`outlook.read-drafts`)                                                     | 1   | 3        | 6 per day     |
| Bulk read across the mailbox (non-discriminating search) (`outlook.bulk-read`)                   | 2   | 4        | 6 per day     |
| Create a draft or a reply draft (any recipient) (`outlook.draft-write`)                          | 1   | 9        | 20 per day    |
| Move a message, mark it read or unread, flag it, set its categories (`outlook.message-organize`) | 1   | 13       | 30 per day    |
| Create a mail folder (`outlook.folder-create`)                                                   | 1   | 1        | 2 per day     |
| Read messages from a correspondent (`outlook.read-from`)                                         | 1   | 8        | 20 per day    |
| Create a draft to a correspondent (`outlook.draft-to`)                                           | 1   | 8        | 20 per day    |
| Send a message to a correspondent (`outlook.send-to`)                                            | 4   | 7        | 8 per day     |
| List the calendars of the account (`outlook.calendar-list`)                                      | 1   | 1        | 2 per day     |
| Read events (subjects, times, places, attendees, bodies) (`outlook.event-read`)                  | 2   | 11       | 20 per day    |
| Read when people are free or busy (`outlook.free-busy-read`)                                     | 1   | 3        | 6 per day     |
| Create events (`outlook.event-create`)                                                           | 1   | 3        | 6 per day     |
| Change events (time, subject, body, place, attendees) (`outlook.event-change`)                   | 3   | 2        | 3 per day     |
| Delete events (`outlook.event-delete`)                                                           | 3   | 1        | 2 per day     |
| Answer invitations (accept, tentative, decline) (`outlook.event-respond`)                        | 1   | 3        | 6 per day     |
| Invite an attendee (`outlook.invite`)                                                            | 4   | 3        | 3 per day     |
| Let Exchange mail the attendees about a change or a cancellation (`outlook.notify-guests`)       | 4   | 3        | 3 per day     |

The use cases, calls per run, and runs in a busy day:

- `triage-the-inbox` — 1 search_messages, 3 get_message, 2 move_message, 1 update_message; 4 runs.
- `answer-a-client` — 1 search_messages, 1 get_message, 1 list_attachments, 1 get_attachment, 1 create_reply_draft; 8 runs.
- `send-a-prepared-mail` — 1 list_drafts, 1 send_draft; 3 runs.
- `tell-a-colleague` — 1 send_message; 4 runs.
- `note-for-later` — 1 describe_zones, 1 create_draft; 1 run.
- `plan-a-meeting` — 1 suggest_time, 1 create_event; 3 runs.
- `check-the-day` — 1 list_events, 1 get_event; 4 runs.
- `answer-invitations` — 1 search_events, 1 respond_to_event; 3 runs.
- `move-a-meeting` — 1 update_event; 2 runs.
- `cancel-a-meeting` — 1 delete_event; 1 run.
- `file-a-new-client` — 1 list_folders, 1 create_folder, 1 move_message, 1 list_calendars; 1 run.

## Outside the repo

- **On a local instance there is no broker**: Vaubaan's installed-app Microsoft client (Entra
  application `0f3f084a-…`, a public client without secret) serves `microsoft` unless a configured
  broker does
  ([local-instance-carries-installed-oauth-clients](../../decisions/local-instance-carries-installed-oauth-clients.md)).
  The consent asks `offline_access` and the plugin's scopes, back on
  `http://127.0.0.1:<port>/oauth/loopback`; each refresh returns a new refresh token, which the
  instance seals in place of the former one (it would stop working otherwise). Disconnecting erases
  the instance's copy only, as with the broker.
- The instance is enrolled with a broker whose `providers` include `microsoft`
  (`oauth_brokers.<name>`, [configuration](../configuration.md)); without one, Outlook is listed as
  not configured.
- The broker operator registers one Entra app (any organizational directory and personal accounts,
  platform Web, redirect `https://<public host>/oauth/callback/microsoft`, delegated `User.Read`,
  `Mail.ReadWrite`, `Mail.Send`, `Calendars.ReadWrite`), with publisher verification
  ([broker contract](../oauth-broker-contract.md), "Outside the repo").
- A tenant whose consent policy blocks user consent needs an administrator's consent once.
- Service facts read through Context7 (`/microsoftgraph/microsoft-graph-docs-contrib`, 2026-11-05):
  concepts `auth-v2-user`, `permissions-reference`, `outlook-immutable-id`,
  `outlook-create-send-messages`, `search-query-parameter`, `query-parameters`,
  `filter-query-parameter`, `outlook-get-free-busy-schedule`; v1.0 reference `user-get`,
  `user-list-messages`, `message-get`, `user-post-messages`, `message-createreply`,
  `message-createreplyall`, `message-send`, `user-sendmail`, `message-update`, `message-move`,
  `user-list-mailfolders`, `mailfolder` (well-known names), `user-post-mailfolders`,
  `mailfolder-post-childfolders`, `attachment-get`, `message-list-attachments`,
  `user-list-calendars`, `calendar-get`, `calendar-list-calendarview`, `event-get`,
  `user-post-events`, `event-update`, `event-delete`, `event-cancel`, `event-accept`,
  `event-tentativelyaccept`, `calendar-getschedule`, `datetimetimezone`.

## Debug

- "Microsoft did not grant every access asked for (missing: …)" at discovery → the person, or the
  tenant's policy, granted fewer permissions; reconnect, or ask an administrator to consent.
- "Microsoft refused to read this account (User.Read)" → an administrator must consent, or the
  tenant blocks the app.
- A call fails with HTTP 403 `ErrorAccessDenied` → not an expired token: a permission or a mailbox
  policy; the account stays active.
- `InefficientFilter` from Graph → the `$filter` no longer starts with `receivedDateTime`
  (`filterOf` in `mail.ts`).
- A search returns fewer messages than `top` → the full-text page was narrowed to the other terms
  (`note` in the answer); ask with a larger `top`.
