---
title: Vaubaan Gateway (v5) — on-prem MCP gateway with budgeted missions
status: draft
---

# Vaubaan Gateway — spec

> **Status:** draft. States the target model
> ([the-ideal-model-is-the-reference-target](../decisions/the-ideal-model-is-the-reference-target.md),
> illustrated in [the ideal model](../research/2026-12-16-ideal-model.html)): twelve words, one
> decision, ten invariants, five confirmed assumptions. What a plugin declares and how a call is
> decided is [gateway-risk-model](./gateway-risk-model.md); this spec says who sorts, who reaches a
> mission, who answers, on which instance. Until the code reaches the target, the ADRs of the model
> as built stay in force for the code.

## 0. Vocabulary

**One word per thing** (ADR one-word-per-thing-account-service-plugin). Three words are the same
in the interface, the code, the store and the protocol:

- **account** — your account at a service, plugged once into the instance (the full form "your
  account at a service" in definitions only; never "service account", which names a robot
  identity on cloud platforms). The instance's own password accounts are **sign-in accounts**.
- **service** — the third-party product a plugin connects to (a code host, a mailbox…); a sign-in provider stays
  explicit (IdP).
- **plugin** — only the code package (below). The **catalog** is the public list every published
  plugin comes from; an instance has none of them until it installs one; a plugin is shown with its
  **signer**, what its verified signature says of who built it: signed by Vaubaan, by a signer the
  instance trusts, or not signed (§5).

**Deployment**

- **Instance** — one deployment, owned and operated by one company on its own network. A single
  trust domain: no tenant, org or project.
- **Operator** — who installs, configures and maintains the instance: during setup the holder of the
  bootstrap token (the setup link), afterwards the administrators. Access to the configuration, not
  to others' missions.
- **Administrator** — a user the store names as such: a person, an address awaiting its first
  sign-in through a sign-in provider, or a group of a named sign-in provider (every member it claims). Named
  by the setup, by another administrator, once by the configuration's **admin rule** while the store
  names nobody, or by the master key's holder through recovery. A later change of the rule names
  nobody by itself: it is shown, and an administrator applies it or not.
- **Sign-in provider (IdP)** — where the instance delegates human identification: the company
  directory (OpenID Connect), a public service where people hold their own accounts (OpenID Connect,
  GitHub), or the instance's **sign-in accounts**. Several at once, each with an id, a name and its
  own admission rule.
- **Sign-in account** — an email and a password kept by the instance, for a company without a
  directory. A sign-in provider kind of its own (at most one), always invited-only: an account exists only
  for an invited address or an administrator, created through a single-use link, or by the setup for
  the first administrator. The instance stores no other password.
- **Second factor** — a one-time code from an authenticator app (recovery codes shown once), asked
  at the end of every sign-in through any sign-in provider, enrolled at the first. An administrator
  may waive it for a sign-in provider whose directory enforces its own (outright, or only when it says
  it asked one), never for an administrator.
- **Open sign-in provider** — one where anyone can hold an account: it admits only through allowed
  email domains or the invitation list. A tenant sign-in provider (the company's directory) may admit
  everyone its directory authenticates.
- **Invitation** — an email an administrator allowed to sign in, instance-wide, through any
  sign-in provider that verified it. Administrators need none.

**The model: twelve words.** User, plugin, resource type, action, account, resource, label, rule,
right, mission, token, request. Nothing else decides a call. Each is defined below; their attributes
are the only ones the model has.

- **User** — a person, authenticated by a sign-in provider, identified by (issuer, subject),
  displayed by email. **Identities never merge by email**: one person through two sign-in
  providers is two users. One level: a user is a user of accounts, and that is all; no owner,
  creator, member or validator. **Every user of an account manages it** (assumption A1): reconnects
  it, deletes it, adds and removes its users, writes its rules, labels and rights, and answers its
  requests. A user **reaches a mission** when they are a user of every account its labels come from;
  access is derived at each check, never stored. Only people are users (A2: no groups).
- **Plugin** — the code package describing one service: its tree of resource types from root, the
  actions on each type, and how a call splits into parts. It knows nothing of users, labels,
  missions or tokens (invariant 10). Installed, pinned, built with the SDK, with its reference page;
  shown with its **signer** (§5).
- **Resource type** — a kind of resource in a plugin's tree, named with the service's word
  (repository, branch, project, zone, mailbox). One type is the **root**, the account itself; every
  other has one parent type. A type says which **rule fields** its rules may test and how its
  resources are listed. No generic word stands in for the service's on screen.
- **Action** — something a call can do, declared by the plugin on exactly one resource type (write
  on a branch; create a branch on a repository). Creating a resource is an action of its parent: the
  new thing does not exist yet, so it cannot be judged. Rights, parts and requests all name an
  action.
- **Account** — one service, connected with a **key**: a key the user made at the service and
  pasted (a token or an app password, often of one shared machine user: the instance decides who
  does what, the audit says who did), or, where the service offers no such key, its own
  authorization flow; each plugin declares one way. Its **kind** is the plugin's word for the root
  ("repository" on GitHub, "team" on a hosting platform), its **name** what the service calls it
  when the key is checked. It holds its key, encrypted at rest, its users and their bells. The
  service only ever sees the key (invariant 8). Where a key comes from is outside the model (A4).
- **Resource** — a node of an account's tree, of one resource type: the root resource is the
  account itself; a repository's branches, a zone's records are resources under it. Discovered by
  the plugin with the account's key when the account is connected, on demand, right after a call
  that created one (the plugin declares which calls create; the refresh never delays the answer),
  right after a call that listed resources the account may not know yet, and **on its own**: every
  account in use is refreshed once an hour (`accounts.refresh_interval`, §4.3), and again when a
  page shows it and its last refresh is older than 15 minutes. The same refresh asks the service
  again what the key may do and until when; a refresh that changed nothing leaves no trace. A user
  may rename or hide a resource; a refresh keeps names, labels and hidden marks, and marks stale
  what discovery no longer returns. A plugin may discover a resource hidden when the key most
  likely cannot act on it; once a user hides or shows it, the user's choice stays.
- **Label** — a set of an account's resources of **one type** (invariant 2), sorted there by rules,
  carrying **rights**. The labels of a type split its resources with no overlap: every resource is
  in exactly one label of its type (invariant 1). A label belongs to its account: shop's Protected
  and blog's Protected are two labels.
  - **Unsorted** — the built-in label of every type: every resource no rule matches, a new one
    included, lands there. It carries no rights (invariant 3); a call on it is refused and asks to
    sort the resource.
  - The root type has one resource, the account itself, which its **default label** holds
    ("Whole repository"); it is a label like any other, with no rights until a user gives some.
- **Rule** — one line of a type's ordered list on an account: the resources of that type it matches
  go to its label; the first rule that matches wins, as in a firewall. It is boolean: one operator,
  AND or OR, over its conditions, each a **rule field** and a glob on it (`*` standing for any run of
  characters) that `!` may negate (`name` `feat/*` AND `!feat/legacy`); no parentheses, a harder case
  being two ordered rules. A resource placed by hand is an exact-name rule. A rule that catches
  nothing because earlier rules take all it matches is flagged as shadowed. The editor reads the
  result back before saving.
- **Rule field** — what a rule condition tests, declared by the plugin on a resource type: always
  the name, in the service's word, plus typed fields the plugin reads (a repository's visibility, a
  branch's protection, a database platform's project kind, a payment platform's mode, a hosting
  platform's environment), and fields of the resource's parent ("repository is shop and name is
  main"). What the service itself marks (a hosting platform's production, a correspondent's
  domain) is a rule field, never a label.
- **Right** — what a label allows for one action: a **limit per period** (how many calls of that
  action, always a number) and **ask** (yes: each call is approved by a user of the account before
  it runs; no: it runs within the limit). A label's rights are an explicit list: an action not in
  it is not allowed there.
- **Mission** — a set of labels from one or more accounts, of one or more services: a long-lived
  role («Maintain production», «Build new features outside finance»). It carries no rights (invariant
  4): it reads its labels' rights and keeps its own **counters**, one per label, action and period,
  so a limit is an allowance per mission. It has no expiry: it lasts until revoked. Its name is at
  most 120 characters. Who made it is kept for the audit and gives no right.
- **Token** — a name and a mission, with an optional expiry: what an agent presents. Who calls with
  it is not an identity. A token belongs to its mission and outlives its maker (A3): any user who
  reaches the mission makes, renames, replaces and revokes its tokens. A name is 1 to 60 letters,
  digits, spaces, dots, dashes or underscores (never an `@`). All the tokens of a mission draw on the
  same counters. A call may carry a free-form **agent label**, copied into the audit, with no effect
  on the decision.
- **Request** — raised by one refused call, answered by any user of the account the failed part
  touches (invariant 7), or for "reach this resource" of the service's accounts in the mission; one
  answer settles it. Its **sort** follows from the failed condition
  (§3.4): reach this resource, add this label (an account's root), grant this action, reset the
  counter, approve this call. It is open, granted, refused or expired.

**Plain words of the model**, with their everyday meaning:

- **Part** — one (resource, action) pair of a call, as the plugin splits it; derived, not declared.
  Merging a pull request has two parts: write on the base branch, read on the repository. Each part
  is judged on its own.
- **Limit**, **period**, **counter** — a right's number of calls per period; the period after which
  a mission's counter of that label and action restarts from zero; the mission's own count.
- **Ask** — a right's yes or no: whether each call waits for a user's approval.
- **Bell** — per user and per account: whether that account's requests ring that user. An account
  always keeps at least one user and one lit bell (invariant 5, §2.3).
- **Template** — Careful, Trusting or Autonomous: a shortcut that writes a label's rights from each
  action's row; never stored (gateway-risk-model §4.6).
- **Default rules** — the rules and labels a plugin ships, written at connection and edited like any
  other.
- **Rate ceiling** — how fast a plugin lets any account call one of its actions, to protect the
  service's API; declared by the plugin, never set by a user, outside the model like the key source
  (§3.2).

**Running the instance stays outside the model** (A5). Administrators, sign-in providers,
invitations, plugins' installation and the activity export are not roles of the model: users,
accounts, labels, missions and requests know nothing of them.

**Around the model**

- **Vaubaan account** — a user's own account of the `vaubaan` plugin, the gateway's management tools
  as a service: created in one click, holding no key, whose one user is that person; adding a user is
  not offered on it. A mission on it lets an agent prepare missions in that person's name (§4.1 bis).
- **Mission log** — the living history of a mission, created on the first call with one of its
  tokens: every event, and the counters. At most one per mission; spans periods. Not a **web
  session**, nor the MCP transport's session of an agent's connection
  ([the-missions-session-becomes-the-mission-log](../decisions/the-missions-session-becomes-the-mission-log.md)).
- **Web session** — a person's signed-in visit to the interface, opened by a sign-in and ended by
  sign-out or expiry (§6); "session" alone in §6 means this.
- **Event** — an allowed call, a refused call, or an act on the mission. Call events are also audit
  entries.
- **Approval** — the grant of an "approve this call" request, bound to the mission, the tool and the
  exact fingerprint of the arguments, covering every part of that call; single-use, short-lived. It
  never changes a label.
- **Working hours** — the days and hours a person usually answers, in their time zone: Monday to
  Friday, 9:00 to 18:00 until they change them. They only shape what an agent is told of how long
  an answer usually takes (§4.1); nothing is held or refused because of them.
- **Notification** — a short message the instance sends a person outside the interface, saying that
  something waits for them or stopped without them; a ringing bell is one. It names, never decides:
  a yes is given in the interface only.
- **Channel** — where a person receives notifications: a **device** (a copy of the interface
  installed on their phone or computer, subscribed from that device), a **messaging address** (the
  incoming address of a company messaging service, or a **generic address** of the person's own
  tool, pasted by the person) or their **mail**.
- **Gateway** — the instance's MCP endpoint: asks the plugin for the parts, decides, mints an
  ephemeral upstream credential, forwards, audits.
- **Audit** — one immutable entry per call, allowed or refused (invariant 9), and per
  administrative act (§8).
- **Plugin report** — an anonymous, opt-in report of a tool's outcome to the community collector
  (§9).
- **Archive** — the one file a plugin version ships as: the built plugin, its declaration, the
  digests of its files and its signature; what an administrator uploads or installs (§4.2, §5).
- **Catalog** — the public list every published plugin comes from: one reviewed declaration per
  plugin (its source and exact revision), rebuilt from source and signed by Vaubaan (§5).
- **Signer** — who signed an archive: the catalog (shown "signed by Vaubaan"), or a key the
  instance's administrators named as trusted, such as a company's own key for its private plugins
  (§5).

### Words of the model as built

A word below appears in a page only to say what it became. ADRs and handbooks of the model as built
still use them for the code until it moves.

| Word as built                    | What it became                                                           |
| -------------------------------- | ------------------------------------------------------------------------ |
| Owner                            | user (of the account)                                                    |
| Validator                        | user of the account; who is rung is that user's bell                     |
| Share                            | add a user to an account                                                 |
| Group                            | gone from the model: unfolded into its people; administrator groups stay |
| Mission member                   | user who reaches the mission, by being a user of all its accounts        |
| Mission token                    | token                                                                    |
| Member token                     | token (a name and a mission)                                             |
| Named token                      | token (a name and a mission)                                             |
| Level                            | resource type                                                            |
| Grant                            | resource type                                                            |
| Top level                        | the account's kind and name                                              |
| Open, account scope              | the root type: one resource, a default label                             |
| Service label                    | a rule field                                                             |
| Qualifying label                 | a rule field                                                             |
| User label                       | label                                                                    |
| Unlabelled item                  | a resource in Unsorted                                                   |
| No label                         | Unsorted                                                                 |
| Preset                           | the plugin's default rules                                               |
| Risk                             | action                                                                   |
| RiskId                           | action id                                                                |
| Macro-action                     | action                                                                   |
| Slice                            | part                                                                     |
| Rights                           | a label's rights: per action, a limit per period and ask                 |
| Gate                             | ask                                                                      |
| Quota                            | limit per period                                                         |
| Budget                           | limit per period                                                         |
| Rate limit                       | the plugin's rate ceiling, outside the model                             |
| Trust level                      | template, never stored                                                   |
| Trust-raise proposal             | gone                                                                     |
| Claim                            | request "reset the counter"                                              |
| Approval request                 | request "approve this call"                                              |
| Permission request               | request "reach this resource" or "grant this action"                     |
| Placement                        | request "reach this resource"                                            |
| Account request, rule proposal   | gone: adding a label brings its account                                  |
| Mission expiry                   | gone: a mission lasts until revoked                                      |
| Unowned account                  | account without user                                                     |
| Orphaned mission                 | gone: a mission serves through the labels it still holds                 |
| OAuth client source (four kinds) | key source, outside the model (A4)                                       |

## 0 bis. Interface words

The interface, the spec, the SDK and the user docs say the twelve words. Tool names, refusal codes,
API fields and configuration keys spell them too. Where the interface speaks its own words:

| The interface says                               | The protocol and this spec say                                                     |
| ------------------------------------------------ | ---------------------------------------------------------------------------------- |
| "Users" of an account, "Add a user"              | the account's users                                                                |
| runs freely / asks first                         | ask: no / yes                                                                      |
| token (of a mission); key (of an account)        | token; the account's key                                                           |
| Replace token                                    | rotate                                                                             |
| Waiting for you                                  | the open requests of the accounts I am a user of                                   |
| Vaubaan account                                  | the account of the `vaubaan` plugin, a host account                                |
| Activity                                         | audit; the mission log                                                             |
| administrator                                    | operator                                                                           |
| OAuth client; Reference                          | the OAuth client the instance registers at a service; the reference of each plugin |
| stopped; without user; needs reconnecting        | `revoked`; `without-user`; `expired` (of an account)                               |
| setup kit                                        | bootstrap kit                                                                      |
| the service's word (repository, branch, project) | resource; its resource type                                                        |
| mission, label, rule, action, Unsorted           | the same                                                                           |

Page paths follow the interface's words (`/accounts`, `/waiting`, `/activity`, `/reference`,
`/settings`); protocol paths do not move (the MCP door, the git remote, the request URL a refusal
carries, a callback registered at a service).

## Sections

One file per section; the numbers are the ones the code and the docs cite (`spec §4.3 bis`).

- [§1 Vision](vaubaan-gateway-01-vision.md)
- [§2 Domain](vaubaan-gateway-02-domain.md)
- [§3 Authority — the chain](vaubaan-gateway-03-authority.md)
- [§4 Format / Layout](vaubaan-gateway-04-surfaces.md)
- [§5 Composition](vaubaan-gateway-05-composition.md)
- [§6 Security](vaubaan-gateway-06-security.md)
- [§7 Workflows](vaubaan-gateway-07-workflows.md)
- [§8 Audit](vaubaan-gateway-08-audit.md)
- [§9 Community telemetry](vaubaan-gateway-09-community-telemetry.md)
- [§10 Tests](vaubaan-gateway-10-tests.md)
- [§11 v1 decisions & open questions](vaubaan-gateway-11-decisions-and-open-questions.md)
