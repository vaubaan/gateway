---
title: Vaubaan Gateway spec §4 — Format / Layout
status: draft
---

# Vaubaan Gateway spec — §4 Format / Layout

Part of the [Vaubaan Gateway spec](vaubaan-gateway.md); section numbers are the ones the code and the docs cite ("spec §4").

## 4. Format / Layout

> States the target model ([the-ideal-model-is-the-reference-target](../decisions/the-ideal-model-is-the-reference-target.md)):
> twelve words, four refusals, one request tool, any user of an account answers.

### 4.1 Execution surface

The execution MCP endpoint (`Authorization: Bearer <token>`) and, for a service whose
agents speak git, the git remote of §4.1 ter: same token, admission, decision and audit.

- **Discovery** (`tools/list`): the tools of the mission's services, a lost account's excepted,
  listed once per service whatever the number of its accounts in the mission (with several, each
  tool takes one more optional argument, `vaubaan_account`, listing them; a creating tool, one whose
  parts name what it creates, takes `vaubaan_confirm_create`),
  filtered per service, not per tool: a listed tool may still be refused `action-not-granted`
  (§11.2). A tool none of the mission's accounts of its service can run is left out: the way the
  account was connected cannot run it (a key scoped to one project and the tools the service only
  serves to a wider key), the account reaches the resource hosting the gateway and the tool cannot be
  bound to one resource, or the account was connected a way its plugin no longer offers.
- **Call** (`tools/call`): the account that serves it (the one the agent names with
  `vaubaan_account`, by id or name, taken out of the arguments before any stage, so no plugin sees
  it; else the one whose resources the call's parts name; else the only one of its service). A call
  that names an account and a resource of another is refused. `vaubaan_confirm_create: true`, the
  confirmation of a creation outside the mission, is taken out of the arguments the same way; it
  grants nothing, every condition of the parts being judged and counted as without it. Then the
  plugin's parts, the plugin's
  rate ceiling, the label of each part, the four conditions of §3.1 against the mission's labels and
  counters, upstream credential mint with the account's key, forward, audit. Arguments that are not
  JSON values (a non-finite number…) are refused before any stage, audited, nothing counted. The
  audit copy of a structural refusal reason replaces argument values with `[argument]`.
- **The four refusals**, named after the condition that failed (§3.4, risk model §8), with no
  alias. Each but `label-not-in-mission` lists the parts that failed it (resource, its type in the
  service's word, action, label), raises at most one request and carries its URL and id, with an agent-readable `hint` in the
  error's text as well as in its structured fields (a client may show the agent the text alone):
  - `label-not-in-mission`: the mission does not reach a resource the call names, wherever it is
    or whether it exists (§3.3 bis); the request asks to reach it, and names no resource, label or
    account the agent did not name. A call naming no resource, on an account whose root the
    mission does not hold, asks to add that root.
  - `action-not-granted`: the label's rights do not hold the action; the request asks to grant it.
  - `limit-reached`: the mission's counter for that label and action reached its limit; the label's
    limit for the period, the mission's count, the end of the period; the request asks to reset the
    counter.
  - `approval-required`: a right asks first; the argument fingerprint, the validity delay, and the
    instruction to send the same call again once approved.
- **Other answers**, which raise no request:
  - `rate-limited`: the plugin's rate ceiling for the action was reached; `retry_after_seconds`.
    Nothing counted; one audit record.
  - `creation-outside-mission`: the creating call's parts are granted in their labels, but the
    name it creates lands where the mission will not reach it; answered before the limit and the
    approval, which the call sent again with the flag meets as any other (risk model §4.7): the name, the label of the account
    that will hold it or Unsorted, and the instruction to send the same call again with
    `vaubaan_confirm_create: true` to create it. Nothing counted; one audit record.
  - `account-ambiguous`: several accounts of the call's service could serve it, because the call
    names no resource or names resources of two of them (risk model §4.7): the service, each
    candidate account (id, name) with its resources; the hint says to name a resource, or the
    account with `vaubaan_account`, which a tool that can name no resource (a list, a search, a
    creation) needs.
  - `account-unavailable`: the account is `expired` or `without-user`; its name and what a user or
    an administrator must do.
  - `mission-revoked`: the mission was revoked.
  - `wrong-credential-kind`: the bearer is not a token, naming the door that would accept it.
  - `tool-unavailable`: the account cannot run this tool, whatever the mission allows (the cases
    of Discovery above): the tool, the account (id, name), the reason; the hint names the kind of
    account that runs it, in the plugin's words, or says to reconnect the account. Decided before
    any count.
  - `call-declined`: the plugin declined the call itself or returned no part, the service did not
    fail (an argument it cannot read, a target it could not bind to the mission, a guard that did
    not hold): the tool, the account, the plugin's reason; the hint is the plugin's, else the
    gateway's own (change what the reason names, or stop this action). The count taken stays
    counted.
- **A token that stopped working** is not a structured refusal: `401`, with a reason stated only to
  a caller whose secret was recognised (an unknown bearer gets a bare `401`): `token-rotated`,
  `token-revoked`, `token-expired`. It counts nothing and leaves no call entry.
- **Catalog**: a read endpoint, by token: the full tool surface, what the mission may call, the
  labels it holds with their type and rights, the refs of their resources, the mission's remainder
  per label and action. The agent's only discovery of upstream refs. For each resource type of an
  account, it also gives the rules of that type in the account's order, so the agent knows where
  a resource not listed yet (an address a call will name) is placed (P893): a rule into a label
  the mission holds shows that label's name and its conditions; a rule into any other label, or
  into Unsorted, standing above one of those shows only that a rule stands at its rank, nothing
  of its label or its conditions; one below them is not shown. A label the mission does not hold,
  and Unsorted, are named nowhere in the catalog. A plugin's own description of its zones points
  there for the labels of the people it writes to. The same content is a tool of the door,
  `vaubaan__get_mission_catalog`, for the key of the call, so an agent reads it without taking its
  key out of its configuration: answered by the host, before the registry, outside the four
  conditions (no label, no limit counted, no approval); audited like the other host tools; a
  revoked mission gets `mission-revoked`, as the endpoint does.
- **One request tool**, `vaubaan__request`: given a request of its mission, the agent reads its
  state at once (open, granted, refused, expired, and what to do next; a granted "approve this
  call" says until when the same call may be sent again), adds its reason, or waits for it with a
  delay it chooses, capped by the instance's ceiling: the wait answers as soon as the request is
  answered or expires, else at the delay with the state then, and sends a progress heartbeat to a
  caller that asked for one. It never opens a request, never chooses a sort and counts nothing; a
  request of another mission reads as unknown
  ([bounded-wait-for-a-decision](../decisions/bounded-wait-for-a-decision.md)).
- **Usual answer time**: on an open request — in the refusal and in the request tool's answer — the
  agent is told whether it is now within the working hours of those whose bell it rings, and how
  long they usually take to answer at such times: the median delay from opening to answer of the
  last 20 answers to this mission's requests opened at such times (within working hours, or outside
  them), in minutes. Only a grant or a refusal counts: an expired request, or one a change of the
  mission closed, does not. With fewer than 3 such answers the time is said unknown, never
  estimated. It is within working hours when it is within those of one of the users rung. It is a
  hint: nothing waits, passes or is refused because of it.
- **Streaming**: a call is always answered by one complete result. A plugin may emit parts of a long
  upstream response as progress notifications to a caller that asked. Decision and decrement are
  complete before the first part leaves; a broken stream is an allowed call with an upstream error,
  its count kept.

### 4.1 bis Management surface: the `vaubaan` plugin

The gateway's own management tools are a plugin, `vaubaan`, called on the execution door like any
service's: a tree, actions and a Reference page
([platform-management-is-a-plugin-on-the-execution-door](../decisions/platform-management-is-a-plugin-on-the-execution-door.md)).
A user connects their **Vaubaan account** in one click (a host account: no key, they are its one
user), sorts it into labels like any account (by default one label holding the account, its rights
written by the Careful template), creates a mission on it — the interface offers the **platform
management mission** in the creation form — and hands its token to an agent, which calls the
`vaubaan__*` tools with it. The call passes the door, the four conditions and the audit like any
other; the tools then act **in the name of the Vaubaan account's person**, on the accounts they are
a user of and the missions they reach.

- **Read** (`vaubaan__list_my_accounts`, `vaubaan__get_catalog`, `vaubaan__list_my_missions`): the
  person's accounts, with their labels and each label's rights; each plugin's tree and actions, each
  action's row and its reason, and the templates; the missions they reach, the labels each holds,
  mission log, remainders and which mission prepared each.
- **Preview** (`vaubaan__preview_mission`) a draft: the labels picked; it answers with what each
  label allows and what the mission could call, and creates nothing. A draft carrying rights, a
  limit, an ask or a template is refused.
- **Create** (`vaubaan__issue_mission`) a mission from such a draft. The person is recorded as who
  made it, never the agent; the new mission names the calling one as the mission that prepared it.
  The answer holds a first token, revealed once, and the bootstrap kit.
- **Rename** (`vaubaan__rename_mission`) or **edit** (`vaubaan__edit_mission`) a mission the calling
  mission prepared, as the person's own "Edit mission" does (name, labels): one version in the History, by the
  calling mission, on labels of accounts the person is a user of now and refused whole beyond them;
  `vaubaan__preview_mission` with a `mission_id` previews the edit.
- **Plugins** (`vaubaan__upload_plugin`, `vaubaan__plugin_status`), only when the person is an
  administrator of the instance: upload a plugin archive, which stays inert until an administrator
  activates it in the interface (§4.2, Administration › Plugins); read each plugin's versions,
  signer, pending activation and the updates available.
- **Rotate** (`vaubaan__rotate_mission_token`) a token of, or **revoke** (`vaubaan__revoke_mission`),
  a mission the calling mission prepared. Revoking it stops that mission alone: a mission prepared
  here holds no label of a Vaubaan account, so it prepares none.
- **Only what it prepared**: rename, edit, rotate and revoke refuse any other mission the person
  reaches — their own, a sibling platform mission, another mission's — with
  `mission-not-issued-here`, and write nothing; a user who reaches it changes it in the interface.
  Stopping a mission in the interface offers to stop, with it, the missions it prepared that are
  not revoked yet, saying how many; never from an agent.
- **The self rule**, checked by the host at every call whatever the stored selection says: a mission
  created or edited here never holds a label of a Vaubaan account (`vaubaan-account-not-allowed`);
  the calling mission never renames, edits, rotates nor revokes itself (`self-not-allowed`).
- **Never exposed**: answering a request; editing an account's rules, labels or rights; adding or
  removing a user of an account, or connecting one through a tool (an agent connects one only from
  its shell, §4.1 quater); executing another service's tool; activating, rolling back or removing a
  plugin, or changing the trusted signers.
- The plugin's `execute` is composed by the host from the mission service, never through the SDK;
  a plugin declaring a host account is compiled into the server, never loaded from an archive. The
  host's own tools `vaubaan__request`, `vaubaan__how_to_connect_account` and
  `vaubaan__get_mission_catalog` are answered by exact name before the registry, which refuses a plugin tool of the same name.
- **Connect** an account by its key, from the agent's shell (§4.1 quater): the action
  `vaubaan.account-connect` on the Vaubaan account, which no tool of the plugin reaches. **How to
  connect an account** (`vaubaan__how_to_connect_account`, only a service id) is a tool the gateway
  serves itself, not one of the plugin: for a service connecting by a key, how to connect it; it
  receives no secret and connects nothing.
- The retired management door, `/mcp/manage`, answers 404 with a hint to this plugin.

### 4.1 ter Git remote — the second door of the execution surface

For a service whose plugin declares it, the instance is the agent's git remote:
`https://<instance>/git/<service>/<owner>/<repo>.git`, the path naming the service by its plugin
id; any number of plugins may declare one
([gateway-as-git-remote](../decisions/gateway-as-git-remote.md),
[protocol-doors-belong-to-the-host](../decisions/protocol-doors-belong-to-the-host.md)). A
`<service>` that is not a plugin declaring a git remote is answered not found; a mission without an
account on it is refused. The path names the repository, hence the account: with several accounts
of one service, each repository has its own URL and the same token reaches all of them.

- **Authentication**: the token is the HTTP password, read by a credential helper from the
  kit's variable (§4.4), never in a URL or file. Admission is the execution door's own: same
  verifier, `401` reasons, `wrong-credential-kind`, per-mission surface rate limit (§6), one window for both
  doors.
- **Fetch and clone** are relayed as a stream, never stored. The object transfer is one call (a read
  on the repository for GitHub), counted and audited; listing refs is checked, not counted.
- **Push** is decided ref by ref, every ref of it (branches and tags only): creation, fast-forward,
  rewrite, deletion, tags and CI workflow changes each map to parts with the plugin's actions. The
  whole push is **one call**: one decision, at most one request, one audit entry; one refused ref refuses the
  push. Claimed ref values are checked against the service. What a push brings is what no service
  branch already holds, and every commit is reviewed, not only the net change. **A refused push is
  refused before its content leaves for the service**; a rewrite or deletion moves only if the ref
  still holds the reviewed value.
- Temporary refs used for the review carry no mission identifier, are hidden from relayed listings
  and are deleted on every path; those of a push awaiting approval stay until the request expires. A
  mission holds a bounded number of them and runs a bounded number of pushes at once.
- **Refusals** reach git as words git prints: the reason on the rejected ref, what to do on
  `remote:` lines, the request URL whole. An approved push is replayed by pushing the same commits;
  a changed commit asks again.
- **Fail closed**: an unimplemented capability (atomic pushes, push options, signed pushes), a
  malformed or oversized request, too many refs, a pack above the configured cap, a push the
  service cannot compare in full: refused with a sentence, audited. Git LFS is not served. A
  mission that may not push is not offered push.
- The git tools are not MCP tools: calling them over MCP is a structural rejection, and the git door
  reaches no other tool.

### 4.1 quinquies Upload link — a file larger than a call

For a service whose plugin declares it, an agent sends a file larger than an MCP call (§4.1 bounds
the request body) through a one-time link of the instance:
`PUT https://<instance>/upload/<service>/<secret>`, the path naming the service by its plugin id
([an-upload-link-is-a-door-of-the-host](../decisions/an-upload-link-is-a-door-of-the-host.md),
[protocol-doors-belong-to-the-host](../decisions/protocol-doors-belong-to-the-host.md)).

- **Made by a call**: the plugin's link tool names one object and the file's size; it is decided,
  approved and counted as a write of that object, and answers the `curl` command, valid 15 minutes.
- **No login**: the secret in the path is the only authority; the instance keeps its fingerprint,
  never the secret. The link answers no `GET` and lists nothing.
- **Once**: the first `PUT` claims the link before any byte goes on. A second `PUT`, a late one, an
  unknown secret, a body whose declared length is not the announced size, or a mission or account
  no longer active is refused with nothing sent, in one sentence.
- **Streamed**: the body goes to the service as it arrives, never held whole; its time is bounded
  by the server's (the size an agent can send depends on its bandwidth).
- **Audited**: each upload is one entry of the mission's audit, under the plugin's upload tool,
  with the bytes sent and the service's failure if any; not counted again.
- **A deployment** (owner decision P1058, 2026-12-31): a plugin's link may deploy what it carries
  rather than store it, such as one file deployed as a serverless function of a project. The link tool is then
  decided and approved as the deployment itself, and the `PUT` answers the service's answer with the
  size and SHA-256 the instance received.
- **Never**: a write link signed by the service (§2.4), a link to another object, or a second use.

### 4.1 quater Account import — a key handed in by an agent

`POST /api/accounts/import` connects an account of a service that connects by a key
([agent-connects-an-account-by-its-key](../decisions/agent-connects-an-account-by-its-key.md)).
The agent calls it from its shell (`curl`), the key read from a local file such as a `.env`, so the
key never passes through the model's context.

- **Who**: the Bearer is a token of an active mission holding a label of a Vaubaan account. The
  account is connected with that Vaubaan account's person as its one user.
- **What**: a JSON body naming the service, the form's fields and an optional name. The connect is
  the form's (§7.2): the key checked, the first discovery, the plugin's default rules, encryption,
  the `account-created` entry naming the calling mission; a failure stores nothing. A service that
  signs in by OAuth is refused.
- **Decided as a call**: one call `vaubaan.account-import` on the mission's Vaubaan account, with one
  part, the action `vaubaan.account-connect` (row 2, `secret-data`) on the Vaubaan account, through
  the four conditions and the audit (§4.1). A label whose rights do not hold it is refused
  `action-not-granted`, raising a "grant this action" request; where the right asks, the answer is
  `approval-required` with the request's URL, and the same `curl` connects once the person approved.
  The call's arguments are the service, the name and the alternative: the key is in neither the
  fingerprint, the audit entry nor the request. Its title on the approval screen is "Connect an
  account in my name".
- **Learnt over MCP**: `vaubaan__how_to_connect_account`, a tool the gateway serves itself to a
  mission holding the Vaubaan account, answers for a service the route, the fields it expects and the
  `curl` command reading them from the `.env` with the same token as `/mcp`. It takes only the
  service id; any other argument is refused, never echoed, and only its fingerprint is audited. A
  person reads the capability in the Reference and the documentation; the `curl` recipe stays with
  the tool.
- **Never**: the key in the answer or the logs; reconnecting, revoking an account or changing its
  users; a `vaubaan` tool that connects an account (§4.1 bis).

### 4.2 Human surface

A web interface served by the instance, behind sign-in, in the interface's words (§0). Seven entries
— Now, Waiting for you, Missions, Accounts, Activity, Reference, Settings. A page offers an act only
when the instance would take it, and the instance checks again on arrival. **A confirmation is
asked only before an act that deletes, stops or hands over something for good** (replacing a
token, removing a user from an account, disconnecting an account or an app, deactivating a person,
removing what was set up, finishing the setup); the hardest of them (revoking a mission, leaving an
account, revoking a token) are confirmed by typing a name. Creating, editing and anything that can be switched back act at
once, with a busy button and the outcome on the page that follows; a refusal shows where it
applies. **The instance's name** (§4.3) is shown
above the navigation, in every page title and on the sign-in page, as text; the public URL's host
stands in without one. An (i) beside each page title shows that page's context — what it is
for, in a few sentences — with a link to its documentation under the documentation base (§4.3);
the (i) itself never leaves the page.

- **Now** — the home. _Something waits_: my requests first, then running missions one line each,
  then counts leading elsewhere. _Nothing waits_: one sentence and how many missions run. _First
  run_: what the product is, the steps (an account, a first mission, the kit); an administrator
  first reads what is left to set up. **A yes is never given from the home**: an approval leads to
  its page; a refusal may be given from the row.
- **Waiting for you** — the inbox of the open requests on the accounts I am a user of, whether or
  not my bell rings (§3.6). Each request has its own page at the URL the refusal carries: its sort,
  the mission, the account, the resource and its label (for "reach this resource", as found on my
  own accounts of the service when I open it, §3.4), the action, the call (tool and, for "approve
  this call", the arguments in clear, secret values as a fingerprint), the action's row, the room
  left, the agent's reason when it gave one, and what each answer does. **A yes is given on this page
  only.** Its statement is the plugin's label of the action plus the tool and arguments by name,
  never a sentence composed from arguments. **A resource is named by its name**, as the account
  listed it when the call was decided — on the request's head, its row, the mission's waiting
  rows and each part of what the call touches (the action by its label) —, its identifier beside
  it in small type; with no name known, the identifier, a long opaque one shortened and whole on
  hover. "Reach this resource" offers, for a resource in Unsorted,
  the labels of its type and writes a rule, and for one in a label, says which users would stop
  reaching the mission; "grant this action" sets its limit, period and ask and names the other missions it
  reaches; "add this label" (an account's root) says which users would stop reaching the mission. A request already
  answered by another user shows who answered; anyone who is not a user of that account reads one
  sentence and nothing of it.
- **Missions** — every mission I reach, and below them, greyed out, those holding a label of an
  account I am a user of that I do not reach, each with the accounts I miss; a row says when it waits
  for an answer and names the mission whose agent prepared it ("prepared by mission X"); revoked
  missions are behind a filter. A mission is a **long-lived role** («Maintain production», «Build new
  features outside finance»). **Creating**, on one screen: a name (or a copy of a mission, or a
  pasted agent proposal), then "Add labels" from the accounts I am a user of, grouped by account and
  type, each reading what it holds today and how many of its actions run freely and how many ask
  first; its "Details", read-only, list each right with its limit and ask, and link to the account
  page where they are set; nothing about rights is set here; Unsorted is never offered. **Creating
  asks nothing**: what is sent is the labels, checked again on arrival — a refusal shows beside the
  labels —; then a first token, named and shown once, with the setup kit. **On a mission**, in this
  order: its state and its open requests; its **Tokens** — each name, its expiry if any, what each
  did this period — since a long-lived role's safety lies there; then its labels by account,
  read-only, with the mission's use per label (the right closest to its limit), each right's use on
  hover; then the users who reach it (derived, never edited here); then its activity and History.
  Every act on a token lives in Tokens: **Add a token** (a name, an optional expiry, shown once);
  rename, replace, set an expiry and revoke on the rows. The "···" menu keeps the acts on the
  mission itself (activity, duplicate, revoke), drawn as a button like its neighbours. **Edit
  mission** opens the creation screen prefilled; its bar says what changed, and which users would
  stop reaching the mission; saving applies at once, back on the mission page that says it was
  saved. **History**: the versions of its configuration, newest first — number, author (a user, or a
  mission through its Vaubaan account; a resource created or discovered joins a label by the
  account's rules, never the mission, so it writes no version), date, cause (created, edited, label
  added by an answered request, label deleted by a user, restored from version N) and what moved;
  expanding a version shows what differs from the previous one. Every change of the configuration
  (name, labels) writes one version; a write that moves nothing writes none. Tokens and what was used
  are not part of a version, and the section says so. **Restore this version**, on a past version,
  for any user who reaches the mission: no confirmation (restoring again undoes it), judged as an
  edit by that user now — a label of an account they are not a user of and a label that no longer
  exists are left out and said. It writes a new version ("restored from version N"), never rewrites
  history, keeps the tokens, the mission log and the counters, and says "Restored". **Replace
  token**: the old one stops at once, no grace period.
- **The activity of a mission** — its mission log: what waits, who called this period per token and
  per agent label (self-declared, and the page says so), what each right used, earlier periods'
  counters. Its events and its audit are the Activity's Record filtered on the mission, linked from
  it and from the mission; each row of who called links to the Record filtered on that token, that
  agent label, or the calls without one.
- **Accounts** — the accounts I am a user of, with their state; the services I can connect. **On an
  account**, for its users only: it opens on its kind and name in the service's word ("team acme",
  "repository acme-org/web"), as the service named it when the key was checked, else on the kind of
  key, never on the service's name alone. Then, first and at the centre, **one table per resource
  type**, root first, of its **labels and the rules that fill them**, on the page itself: one row per
  label in the order of the rules that fill it, since the rules are checked top to bottom and none
  carries a number — the label, each rule that fills it read back by what it tests ("name matches
  feat/* and does not match feat/legacy") with a live count of what it catches, a rule shadowed by
  earlier ones warned ("catches nothing: earlier rules take all it matches"), the resources in it
  now, the missions that hold it, and **Unsorted** last; each row opens in place its label's name and
  its rules, each condition picked from the type's rule fields (the name in the service's word, then
  its typed fields and its parent's); under each table, "+ New label and rule", "Reorder rules", and
  the count in **Unsorted**, prominent while it is not zero ("4 branches Unsorted: no agent can touch
  them"). Then **what an agent may do on each label**: a card per label that folds, a row per action
  of its type — a tick, the action, its row, its limit per period and whether it asks first; a
  template (Careful, Trusting, Autonomous) picked on the card or on a row writes the rights, and
  nothing stores which; the card's foot counts the actions allowed. The mission's "Details" reads the
  same rows, read-only. A bar that stays in view while a user edits counts the changes, names the
  active missions they reach, and saves or discards them. Then the **missions holding its labels**,
  each in one line: its name, who made it, and each of this account's labels it holds with what it
  holds ("Protected · 1 branch"), nothing of the mission's other accounts. Then its resources, type
  by type in the service's words, with a Label column; the items no longer found at the service are
  listed after the live ones. Last, **users and key**: the service and the key's facts; the account's
  **users**, each with their bell (lit or muted, one click on one's own), "Add a user" (a person, by
  email) and "Remove"; "Leave"; the last user cannot leave nor be removed, and the last lit bell
  cannot be muted (§2.3), the page saying who to add or light first. A rule is edited in place and a
  label renamed in place, both keeping the missions that hold the label (risk model §4.7); a change to
  a rule, a label or a right says first which resources move and which missions it reaches;
  removing a user says which missions they stop reaching; disconnecting says how many missions lose
  labels. Its resources and its key's rights read "Updated 12 min ago" and refresh themselves (§0
  Resource): a stale account is shown at once with what is known, marked "Refreshing…", then updated
  in place. **Its settings**, when its plugin declares some (a Fly account's images its machines may
  run): what the account allows apart from its key, changed and saved there without the key nor a
  refresh, applied from the next call, each change in the Record; the connect form asks only for the
  key. **The Vaubaan service** is among the services: "Connect" is one click, no field; its account
  page names the missions that hold its labels, offers no "Add a user", and offers **Create the
  platform management mission** — the creation form prefilled with that account's labels (by default
  one label, its rights written by the Careful template), which the person may change before
  creating it.
- **Reference** — for every registered plugin, read-only, for any signed-in user: **the
  plugin's page, exactly the one the public site shows** at `/plugins/<id>` (website spec §2.3,
  sections 1–9: the header, the tree, the actions per type, the map, a few calls, the use cases and
  default limits, the tools, the retired actions, connecting an account), one implementation shared
  by both, drawn for the plugin version this instance runs — bundled or pinned, so a pinned older
  plugin shows its own actions — in the interface's tokens and themes. The site's own parts (health from the
  collector, links, crumbs) are left out; its links to the docs go under `docs.url`. Above the
  page, never inside it, a strip says what only the instance knows: the plugin version it runs and,
  when the operator pinned it rather than the image bundling it, that it is pinned and which
  bundled version it replaces; the community validation of that version; the instance's git
  remote for the service. Every action (`#action-<id>`) and resource type (`#type-<id>`) has an
  anchor, and every action shown elsewhere links there. The list of services shows each with
  its mark and its plugin's one-line description.
- **Activity** — two tabs. **Overview**, its home (`/activity`): one block per mission the reader
  reaches — every mission for an administrator —, over today, 7 or 30 days — calls allowed and
  refused, requests waiting, bytes sent to the services and received from them (counted on every
  forwarded call, MCP and git; older calls carry none); behind each block, the requests per account,
  the use of each action against its label's limit in the label's current period (the right closest
  to its limit), and the tokens with their share of the calls; above them, what stops working within
  7 days — a token's expiry, an account's pasted key ending, an account its service refused — each
  linked to where it is fixed. Every number opens the Record filtered on it. **Record**: the one log
  — every call, allowed or refused, every change a person made, and every event of a mission's life:
  requests and their answers, a request that expired unanswered, counters reset, edits of rules,
  labels, rights and users, tokens, resources a rule placed. Each happening is one line: a request a
  call raised is that refused call's own line ("asked first", "limit reached"). Filtered by period,
  mission, account, tool, decision, person, token, agent label or the calls without one, and kind —
  calls, changes, or a mission's events; each line has a detail at its own address; who reads what:
  §8. Newest first, in pages of 50 reached by Newer and Older, the page in the address; a filter
  applies as soon as it is chosen.
- **Settings** — for everyone: theme; the second factor (enrol, replace, remove after a fresh
  sign-in — never an administrator's); a sign-in account's password; **Notifications** (my devices, messaging
  addresses and mail, §4.2 bis, and my working hours, read in UTC until saved, §4.1). For an administrator, **Administration**:
  - a setup checklist of what the instance still needs, with no step per service;
  - **sign-in providers**: kind, admission rule, the callback to register, whether on, and, after a
    restore on another address, that it was set up for the former one. An administrator adds, edits,
    tests, switches on/off and removes one, its secret never shown back; one set by the
    configuration file is read-only and always on; sign-in accounts are added in one step. A
    sign-in provider added here is **off until a test passed**: the test runs its sign-in in another
    window, signs nobody in and writes no user, session or group, then shows what it returned and the verdict a
    sign-in would get; during setup the setup link's holder may make the tested identity the first
    administrator. Editing a sign-in provider that is on marks its test stale. Switching one off or removing
    it ends its users' web sessions (never the administrator's own) and is refused when it is the last
    way in of every administrator;
  - **people**: deactivate, reactivate, make or unmake administrator; the administrators and who
    named them; when the configuration's rule differs from the applied one, the page offers to apply
    it; **invitations** (with sign-in accounts, inviting sends the account-creation link or shows it
    to copy, and the page can resend it, send a password reset and reset a second factor, each
    audited). Removing an invitation stops the next sign-ins, not an open session;
  - **OAuth brokers**: where an account of a service with no key to paste signs in
    ([ADR](../decisions/oauth-brokers-managed-in-settings-with-two-client-sources.md)). The page
    lists the services shipped plugins sign in through a broker, each with the one source that
    serves it, whether attested, and its plugins; a service no source serves is marked and the page
    offers to add one. A source is an **external broker** (URL, enrolment key, attestation required
    or none, the services it serves; the key is provided by the broker) or **this gateway's own client** at one service (client id and
    secret the administrator created there, the redirect to register shown to copy). An
    administrator adds, tests, edits and removes a source, its secret never shown back; one set by
    the configuration is read-only and always on; one added here is off until a test passed, which
    runs a sign-in in another window and connects nobody. Changing the source of a service leaves
    the accounts connected through the former one working and is confirmed with that consequence;
    a changed public URL marks an own client as to re-register at the service;
  - **plugins**: every plugin the instance knows, with its active version, its **signer**
    (signed by Vaubaan; signed by a signer this instance trusts, named; unsigned, allowed by the
    configuration — a modified or invalid archive never gets this far), where it comes from
    (installed here, compiled into the server for the management plugin and `ssh`, or pinned by
    the operator in the plugins directory), the versions kept, whether
    the configuration enables it, how many accounts it serves, and its community validation. From
    the published versions feed the page says what is behind, what an advisory names with the
    version that fixes it, and offers to install a catalog version in one click. The page opens
    on the plugins the instance runs, each said up to date or carrying its update, and says when
    all are; below them come the versions an administrator can still act on, then how many more
    services the catalog offers, with a link to it. What a start replaced takes one line.
    A plugin the instance does not have yet is installed **when a person first connects its
    service**: the gateway takes the newest version the catalog lists for a plugin SDK it runs
    and no advisory names, never below the version its release knows unless an advisory names
    that one, keeps it only signed by Vaubaan, and loads it at
    once; any signed-in person may, and the installation is audited
    ([ADR](../decisions/plugins-installed-when-first-needed.md)). When the catalog lists no version
    this gateway runs, nothing is downloaded and the person reads which gateway release to update
    to ([ADR](../decisions/plugin-catalog-rebuilt-from-source.md), amendment 2026-12-08); when an
    advisory names every version it lists, nothing is downloaded and the person reads that every
    published version is withdrawn, by that advisory's id; a one-click
    install and an update offer follow the same rule, and a version an advisory names is never
    downloaded nor activated, whoever asks for it by name. Every other version — a newer
    version of a loaded plugin, a private or unsigned one — an administrator **uploads** or
    **installs** from the catalog; it stays **pending**, inert, until an administrator
    **activates** it, shown its signer and digest,
    what it replaces, the permissions it adds or deprecates against the active version, the
    missions using the service and the permissions none of them holds — and for an older version,
    the accounts connected a way it does not offer and the permissions it does not know, which stay
    stored and inert. Activating is confirmed by typing the plugin's id and takes effect at the
    next start, which the page can trigger. The version starts **on trial**: it becomes active
    once loaded and its own examples classified; otherwise the previous version is restored and the
    failure shown here. An administrator also **rolls back** a plugin to the version it ran last, from its row, sets a plugin to
    **follow the image** again, **removes** an installed plugin no account uses, opts a plugin into
    **automatic security patches** (Vaubaan-signed patch versions that fix an advisory, started on
    trial, every administrator notified), and manages the **trusted signers** (adding one is
    confirmed by typing its name and notifies every administrator). The instance keeps, per plugin,
    the active version and the two previous ones — a version the catalog replaced at a start is one
    of them — and removes a version that did not load once the plugin runs one as new. An id the catalog uses is activated only signed
    by Vaubaan
    ([ADR](../decisions/plugins-activated-by-an-administrator-on-trial.md));
  - **accounts without user**: each account no active user is left on (§2.3), with the missions
    holding its labels; the administrator gives it a user, the one act of administration on an
    account;
  - telemetry; the instance's name. Other
    §4.3 keys are shown, not edited; the name and the telemetry opt-in are set here unless the
    configuration sets them (then read-only). Every interface change is audited.

Styling follows [style-guide](./style-guide.md).

### 4.2 bis Notifications

The interface is installable from the browser on a phone or a computer; installed, it is the mobile
client and receives notifications while closed. Notifications are optional and belong to the
person: nothing in a mission depends on one
([notifications-reach-the-persons-own-channels](../decisions/notifications-reach-the-persons-own-channels.md)).

- **What notifies**, each to the one person concerned, at once when the event happens, once.
  _Something waits for you_: a request raised on an account whose bell I lit — the bell rings
  (§3.6); once one user answered, the others' notifications say so. _Something stopped without
  you_: an account I am a user of that needs reconnecting (key rejected or expired), a mission I reach
  revoked by someone else, my bell lit because the only other lit one left; for an administrator, an
  account left without user, a failed backup and a master-key recovery. Nothing is batched, nothing repeated.
  _A request was answered_: a request that rang me granted, refused or expired reaches my generic
  addresses only, so that the tool I work in can take it off its list; my devices, my mail and my
  other addresses stay silent (I answered it myself, or it lapsed).
- **What a notification says.** The instance's name, the kind, the mission's or account's name and,
  for a request, the tool by name; nothing else. Never an argument, a fingerprint, a secret value, a
  resource name or a person's name. Opening it leads to the request page, the mission or the
  account. A generic address also receives what its tool needs to follow a request: an identifier
  of the message, the request's identifier, its kind and its state, never more. **No answer is given
  from a notification**, not even a refusal, and nothing a tool sends back answers a request.
- **Channels are the person's.** In Settings, a person sees their devices and messaging addresses,
  names them and removes any; a device is subscribed only by the person's act on that device, and
  the interface proposes it the first time something waits. A messaging address is a secret of the
  person, sealed, never shown back, checked on entry by a test notification. A generic address
  gets a signing secret of its own, shown once when it is added and sealed like the address: every
  message to it is signed with that secret and dated, so that its tool rejects a forgery or a replay.
  Mail is a channel when the instance delivers mail (§4.3), switched on by the person. An
  administrator sees how many channels a person has, never which.
- **Delivery is best effort.** The instance posts to a channel and moves on: a failure is logged,
  never retried in a loop, never visible to the executor. A device whose push service refuses it
  for good is dropped and the person's Settings say so. The home and the inbox stay the reference: a
  person without a channel misses nothing but the alert.
- **Live when open.** The home and the inbox refresh themselves while the interface is open; that
  is not a notification and needs no channel.

### 4.3 Instance configuration

The operator provides, through environment variables or a mounted file (the file wins), never
committed:

- the **master key** for encryption at rest — provided, or generated at first start on request, then
  handed to the administrator by the setup, who confirms keeping a copy before anything else; never
  generated over a store that holds data
  ([master-key-generated-and-handed-over-by-the-instance](../decisions/master-key-generated-and-handed-over-by-the-instance.md)).
  An administrator can download it again after a fresh sign-in, audited;
- the **public URL** (sign-in and service callbacks, request URLs, the kit), HTTPS, except an
  instance in **local mode**, meant for the computer it runs on, whose public URL may be `http` on a
  loopback host only ([ADR](../decisions/local-mode-for-an-instance-on-this-computer.md));
- the **sign-in providers**: zero or more, each with id, name, kind, issuer, client id and secret,
  claim mapping for OpenID Connect, allowed email domains and whether invited-only. An open
  sign-in provider with neither allowed domains nor invited-only is refused at startup and in the interface;
- optionally, **mail delivery** for account-creation and password reset links and for mail
  notifications (§4.2 bis); without it the links are shown to the administrator to hand over;
- **nothing per channel**: the key pair that signs device notifications is generated at first start
  and sealed under the master key; a messaging address belongs to a person (§4.2 bis);
- **nothing per service**: people connect with a key they make at the service; a service that
  connects only through its own sign-in gets an OAuth client the gateway registers itself (dynamic
  client registration) the first time someone connects, one per instance, secret sealed, registered
  again when rejected or when the public URL changed
  ([oauth-client-registered-by-the-gateway](../decisions/oauth-client-registered-by-the-gateway.md));
  a service that offers neither signs in through a **broker** managed in Settings (§4.2), an
  external one or the gateway's own client at the OAuth provider
  ([ADR](../decisions/oauth-brokers-managed-in-settings-with-two-client-sources.md)); optionally,
  **external brokers** (`oauth_brokers.<name>`: URL, enrolment key, attestation, broker providers) as
  read-only seeds of that page;
- the **bootstrap token**, the setup link's secret, required while no sign-in provider is
  configured; an instance whose store names no administrator, with neither a token nor an admin
  rule, refuses to start — in local mode, made by the instance at each start when not
  given, its setup link printed on the instance's own output until the setup is finished;
- optionally, the **admin rule**: a group of a named sign-in provider and/or a list of emails — a
  seed, applied once at the start where the store names no administrator, never again by itself
  ([administrators-live-in-the-instance](../decisions/administrators-live-in-the-instance.md)). A
  group matches only the members its sign-in provider claims; a group without a sign-in provider is
  refused with several sign-in providers configured;
- optionally, a **scheduled backup** to object storage (frequency, how many to keep); without it the
  instance backs nothing up (§6);
- the **telemetry level** (§9) and the collector URL;
- optionally, the **plugins directory** (`plugins.dir`, the image's `/plugins`) where the
  operator pins plugins, one directory each; **`plugins.enabled`**, the ids the instance
  registers (unset: every plugin it has); **`plugins.allow_unsigned`**, the ids the instance may
  activate without a signature — the only way an unsigned plugin runs, which no interface sets;
  and **`plugins.safe_mode`**, a start ignoring what was installed here (the management plugin,
  `ssh` and the operator's pins only), the way back when the interface cannot be reached. A pinned
  plugin replaces an installed one of the same id. A pinned plugin built for another SDK range, a duplicate, or a service the store holds
  accounts for and no registered plugin serves, stops the start with a message naming it
  ([ADR](../decisions/plugins-bundled-or-pinned-by-the-operator.md));
- the **versions check** (`updates.check`, on by default; `updates.feed_url`): at start and daily,
  the instance reads the published versions feed — a request carrying nothing about the instance —
  and compares locally; the result is shown in Administration › Plugins; nothing is downloaded but
  the catalog archive an administrator chooses to install;
- the **documentation base** (`docs.url`, default `https://vaubaan.com/docs`): where the
  documentation link inside the (i) of every page header points;
- optionally, the instance's **name**: 1 to 64 characters, no control characters, a label never
  markup.
- optionally, **ceilings** on users, connected accounts and active missions, and the **counters
  token** that opens the counters (§4.3 bis).

Optional keys have defaults, among them the audit retention (ninety days), the request expiry (twenty-four hours) and the approval validity (ten minutes),
the git remote's largest push and longest request, and how often the accounts refresh themselves
(`accounts.refresh_interval`, one hour; `0` turns the automatic refresh off, hourly and on open). Anything missing makes startup fail with a
message naming it.

### 4.3 bis Ceilings and counters

An operator may cap how much an instance holds: `limits.users`, `limits.accounts` and
`limits.active_missions`, each a positive whole number. A ceiling that is absent is unlimited, and
that is the default. The same counts serve the ceilings, the administrator's view and the counters
endpoint, so the three never disagree:

| Count           | What it counts                                                                                |
| --------------- | --------------------------------------------------------------------------------------------- |
| users           | people not removed, whether or not they have signed in yet; never an agent or a mission token |
| accounts        | connected accounts not revoked; an expired one or one without user still counts until revoked |
| active missions | missions not revoked                                                                          |

- **Enforced where an item would be added, never by cutting.**
  - A person is refused when they would become a new user: a first sign-in of any kind, an
    invitation sent or accepted, an administrator named who is not yet a user, a removed user
    reactivated.
  - An account is refused when a new one would be created: by any connect flow, before the
    service is reached where the flow allows it, and again when the account is stored. Reconnecting
    an existing account is never refused.
  - A mission is refused when issuing it would add an active one: from the form, a duplicate, an
    agent's `vaubaan__issue_mission`.
- **At or above a ceiling**, the instance keeps working: nothing existing is removed, disabled or
  stopped, and only the additions of that count are refused, until enough items are removed or
  revoked by the people of the instance. A ceiling lowered under the current count is accepted at
  startup.
- **The refusal names the ceiling** and the count ("This gateway holds 3 active missions, its
  ceiling is 3"); for an agent calling `vaubaan__issue_mission` it is a refusal code of its own. The
  administrator sees each count against its ceiling in the settings.

**Counters.** `GET /ops/stats` answers counts only, for the operator's monitoring: users, accounts
(total and by service), active missions, calls of the current day (UTC) allowed and refused, the
store's size on disk, the current key version and how many sealed values each key version still
holds, and the configured ceilings. Never a name, an e-mail, an identifier of an item, a resource or a
configuration value. It is opened by `ops.token`, a secret of at least 32 characters sent as a bearer
token; without that key the endpoint does not exist (404), a wrong or missing token is refused (401)
without saying more, and while the instance is in setup it answers that it is not ready (503).

### 4.4 Bootstrap kit after issuance

After creation the interface shows the token, then numbered snippets to copy and a verification
command, in the interface's words (commands, variable, tool names and codes keep the protocol's):

1. The environment variable carrying the token. Revealed once; the revisited kit shows it masked.
2. The client's MCP configuration (instance URL, authorization header referencing the variable).
3. An instruction block for the agent: the token's name, the mission's labels by account with
   their resource refs (and that later resources the rules place in them are reached), each label's
   rights with their limits and asks, what to do on each of the four refusals and on `rate-limited`
   (hand the request URL to the person, follow it with the request tool, never work around it) and
   when the token itself stops working.
4. When the mission holds repositories served by the git remote: a credential helper reading the
   variable, the recommended rewrite of each service's git URLs to its path on the instance
   (`<instance>/git/<service>/`), and each repository's remote. The mission page shows the same remotes and what git may do.

A generic page served without authentication documents the same for any agent, with no mission's
values.

Before those snippets, the interface offers each agent its own way in
([ADR](../decisions/mission-key-reaches-an-agent-through-its-own-secret-store.md)): one line to
run for Claude Code and one for Codex, which put the token in the agent's own configuration in the
person's home, never in a file of the project, the interface naming that file and saying the token
is revoked from the mission; for Claude Desktop, a file to open and the token to paste once, kept by
the system's secret store. The configuration of step 2 names the variable, never the token: it is
the one a team may commit. The gateway writes into no file of another application.

The door also hands the agent its instructions itself, so that nothing has to be pasted: the MCP
handshake answers with a **short form** of the instruction block (the `instructions` of the
server), and the catalog (§4.1) carries the whole block in `instructions`. The short form says what
a mission is, the accounts its labels come from, how to read a refusal, how to wait for a user's yes, that
a refusal is never worked around, and where the whole text is: the catalog tool
`vaubaan__get_mission_catalog`; the endpoint stays for scripts and the git door. It stays under 3,500 characters
whatever the mission holds (a client may cut a server's instructions at 4,096): accounts that do
not fit are counted and left to the catalog. The pasted block stays for clients that read no
server instructions.
