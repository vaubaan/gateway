---
title: Vaubaan Gateway (v5) — on-prem MCP gateway with budgeted missions
status: draft
---

# Vaubaan Gateway — spec

> **Status:** draft v5 (founding ADR
> [pivot-v4-to-v5-on-prem-mission-tokens](../decisions/pivot-v4-to-v5-on-prem-mission-tokens.md)).
> _Which_ risk a call touches is [gateway-risk-model](./gateway-risk-model.md); this spec says _who_
> may accept _which_ risk, _how many times_, _how fast_, _under whose eyes_, on which instance.
>
> **History:** 2026-10-31 — the trust level (Careful, Trusting, Autonomous) and the tier got their
> English names before publication, a breaking rename in the alpha window (owner decision,
> recorded in the History of
> [macro-actions-and-trust-levels-prefill-the-policy](../decisions/macro-actions-and-trust-levels-prefill-the-policy.md)).
>
> 2026-11-13 — the tier became the row of a decision tree over five facts, and the severity word
> left the product: a permission is shown with its row and the reason of the row
> ([gateway-risk-model](./gateway-risk-model.md) §4.6, same ADR, amendment 2026-11-13).
>
> 2026-11-14 — confirmations only before an irreversible act (owner decision): creating and
> editing a mission ask nothing (§4.2, §7.4); a plugin may hide at discovery what the credential
> can only read (§0 Resource).
>
> 2026-11-22 — a mission may carry several accounts of one service; a call runs with the account
> holding the resource it names, or the one the agent names with `vaubaan_account` (§3.1, §4.1; ADR
> [one-place-to-authorize-services-token-first](../decisions/one-place-to-authorize-services-token-first.md),
> amendment 2026-11-22).
>
> 2026-11-22 — the vision speaks to one person first, then the team, with the promise, its three
> pillars and the moments that decide adoption, from the product research (owner decisions of
> 2026-11-19 and 2026-11-20; §1).
>
> 2026-12-07 — levels, labels and rules replace environments, the default environment and resource
> sets (§0; ADR
> [a-plugin-declares-levels-labels-and-rule-names-on-its-paths](../decisions/a-plugin-declares-levels-labels-and-rule-names-on-its-paths.md),
> proposed).

## 0. Vocabulary

**One word per thing** (ADR one-word-per-thing-account-service-plugin). Three words are the same
in the interface, the code, the store and the protocol:

- **account** — your account at a service, plugged once into the instance (the full form "your
  account at a service" in definitions only; never "service account", which names a robot
  identity on cloud platforms). The instance's own password accounts are **sign-in accounts**.
- **service** — the third-party product a plugin connects to (a code host, a mailbox…); a sign-in provider stays
  explicit (IdP).
- **plugin** — only the code package: installed, pinned, built with the SDK, with its reference
  page. The **catalog** is the public list every published plugin comes from; an instance has none
  of them until it installs one; a plugin is shown with its **signer**, what its verified signature says
  of who built it: signed by Vaubaan, by a signer the instance trusts, or not signed (§5).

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

**Identities**

- **User** — a human authenticated by a sign-in provider, identified by (issuer, subject), displayed
  by email. **Identities never merge by email**: one person through two sign-in providers is two users.
- **Group** — a named set of users, from sign-in provider claims or else a local table kept by the operator;
  names are unique across both sources, and a group is never deleted. A group from Microsoft
  Entra ID shows the name its directory gives, read at a member's sign-in. Can own an account and
  be the target of a share; never creates a mission.
- **Principal** — a user or a group, where a rule applies to both.
- **Vaubaan account** — a user's own account of the `vaubaan` plugin, the gateway's management
  tools as a service: created in one click, holding no secret, owned by that user alone and never
  shared. A mission on it lets an agent prepare missions in the creator's name (§4.1 bis). It
  replaced the delegations of the retired management door (ADR
  platform-management-is-a-plugin-on-the-execution-door).

**Accounts and authority**

- **Service** — a cloud service supported by a plugin, described by its risk catalog.
- **Account** — your account at a service, plugged into the instance by a user: with a
  key the user made at the service and pasted (a token or an app password, often of one shared
  machine user: the
  instance decides who does what, the audit says who did), or, where the service offers no such
  key, through its own authorization flow. Each plugin declares one way. Holds the long-lived
  credentials, encrypted at rest. Its owner is a principal: its creator, who may transfer it to
  a group they belong to.
- **Owner** — a principal who holds an account: the user who connected it, a group they
  transferred it to (every member of which is then an owner), or a target it is shared with. Any
  owner labels its resources, writes its rules and its labels' rights, names its validators and
  shares it; only the connecting owner (or its group) reconnects, transfers or deletes it.
- **Validator** — an owner who answers the requests touching an account: by default every owner,
  or the subset the owners name (the payment expert for the Stripe account). One answer settles a
  request (§3.6).
- **Level** — a level of a service's paths, named with the service's word (repository, branch,
  project, zone, mailbox), from the top down, as its plugin declares them. No generic word stands
  in for the service's on screen: neither "plane" nor "resource". An account's **top level** is what
  one account is at the service, above its levels (a hosting platform's team, a code host's
  repository), named by the service when its key is checked.
- **Grant** — the level whose resources an account's labels sort (a GitHub account's branches, a
  hosting platform's projects), declared by the plugin, and named in the service's word on the
  labels page ("Sort the branches into labels").
- **Resource** — one item an account reaches at one of its levels (a repository, a branch, a
  project…), shown with the service's word.
  Discovered by the plugin when the account is connected, on demand, right after a gateway call that created one
  (the plugin declares which calls create; the refresh never delays the answer), right after a call
  that listed resources the account may not know yet (a project's preview branches; the plugin
  declares which calls reveal, and such a call adds nothing to the mission by itself), and **on its own**:
  every account in use is refreshed once an hour (`accounts.refresh_interval`, §4.3), and again when
  a page shows it and its last refresh is older than 15 minutes. The same refresh asks the service
  again what the key may do and until when. Nobody needs to press "Refresh"; it stays, small, for
  right after a key's scope was changed at the service. A refresh that changed nothing leaves no
  trace in the record. The owner may
  rename or hide a resource; a refresh keeps names, labels and hidden marks, and marks stale what
  discovery no longer returns. A plugin may discover a resource hidden when the credential most
  likely cannot act on it (a public repository outside a token's grant); once the owner hides or
  shows it, the owner's choice stays. "Every resource known" excludes hidden and stale ones; selecting a
  stale one is refused at issuance.
- **Label** — a set of an account's resources at its grant, sorted there by rules, that carries
  its **rights**: per action, accepted or not, a gate, a quota with its period and a rate limit.
  Labels are disjoint: no resource is in two. A mission picks labels and reads their rights; a
  call is decided on the one label its resource is in when the call is made, and a call naming
  resources of several labels by each of them (the strictest gate applies, every quota counts)
  ([gateway-risk-model](./gateway-risk-model.md) §4.7). Two labels are built in:
  - **"No label"** — every resource no rule reaches. It grants nothing, not even a read.
  - **"Account"** — what targets no single labelled resource: creating one, account-wide calls,
    lists spanning several labels; on GitHub, the repository-wide calls. Closed by
    default.
  - **"Open"** — the tools the plugin's catalog marks as touching no data of the
    account (documentation, regions, "who am I"; never free/busy or anything revealing account
    data). Picked like any label, ticked by default and untickable; held only beside another
    label of the account.
- **Rule** — one entry of an account's ordered list that puts the resources it matches in one label;
  the first rule that matches a resource decides, as in a firewall. It is boolean: one operator,
  AND or OR, over its conditions, each a **rule field** and a glob on it (`*` standing for any run
  of characters) that `!` may negate (`name` `feat/*` AND `!feat/legacy`); no parentheses, a harder case
  being two ordered rules. A resource given by hand is an exact-name rule. A rule that catches
  nothing because earlier rules take all it matches is flagged as shadowed. Each rule says what becomes of a
  resource it matches later: `auto`, `never` (it stays in "no label") or `approval` (a validator is
  asked). The editor reads the result back before saving.
- **Service label** — a word that exists at the service with an effect there: production, preview
  and development on a hosting platform that deploys to them; preview on a database platform's
  preview branch; test and live at a payment service, read from the key's mode. Its plugin declares it with its
  effect, and reads it from the call's path or gives it at discovery; the owners cannot change it.
  It is not one of the disjoint labels: it qualifies an action inside a label's rights
  (`hosting[prod].deploy`); only a service label qualifies a risk of a risk catalog, but at a level
  its plugin declares as qualifying permissions ([gateway-risk-model](./gateway-risk-model.md) §4.4).
- **User label** — a label the owners name and sort resources into by their rules, as opposed to a
  service label, which the service gives.
- **Unlabelled item** — a resource of an account in "no label": no rule reaches it, and it grants
  nothing.
- **Qualifying label** — at a level whose items a call names and that is never listed (Gmail's
  correspondents), a label the owners give by pattern or to identifiers they write; an address may
  carry several. A label's rights name them ("Draft to internal and partners"), and anyone no such
  label is given to is "not labelled" ([gateway-risk-model](./gateway-risk-model.md) §7.5).
- **Rule field** — what a rule condition tests, declared by the plugin: always the resource's name,
  in the service's word (name, path, domain…), plus typed fields the plugin knows (a database
  platform's project type, main or preview; a payment platform's mode, test or live; the level of
  a two-level grant; a hosting platform's environment). The rule editor offers only these fields.
- **Preset** — a named, ordered set of rules and labels a plugin offers for a common case, written with the plugin's rule fields (GitHub:
  `main` or `release/*` → prod, everything else → dev; Stripe: live and test), shown at connect
  for an owner to pick or ignore. Picking it writes ordinary rules and labels, edited freely
  afterwards; its labels start closed, with no rights. Nothing is labelled in advance.
- **Share** — an owner gives a target (user or group) the whole account, all or nothing: the
  target becomes an owner (above). A share carries no list; it is made or revoked.
- **RiskId** — identifier of an entry in a service's risk catalog (`github.merge-protected`);
  [gateway-risk-model](./gateway-risk-model.md) §4.

**Missions**

- **Mission** — a long-lived role («Maintain production», «Build new features outside finance») for which a user issues tokens. Carries one or more accounts the
  user owns and, within each, the labels it picked (all by default), recorded as a list; an
  optional expiry. It sets no risk, gate or quota: it reads its labels' rights and keeps its own
  counters against their quotas. A mission does not expire unless its creator sets an expiry, for a
  truly one-off role. Its
  name is at most 120 characters.
- **Mission member** — a user the creator gave access to the mission, to work on it under their own
  name, as it is: reads it, manages their own token, may leave; cannot change it, answer its
  requests or add members. The creator is a member by construction and cannot leave: they revoke.
- **Mission token** — the Bearer an executor presents. A mission has one or more; each identifies
  one mission and one holder, as a member token or a named token, each with an optional expiry of
  its own; each is replaced or revoked without changing the mission. All draw on the same mission
  counters. A
  call may carry a free-form **agent label**, copied into the audit, with no effect on
  authorization.
- **Member token** — a mission token a member generates for themselves; the creator never sees it,
  and it stops when the member is removed or deactivated.
- **Named token** — a mission token the creator makes for something without an account (a CI
  runner), named in 1 to 60 letters, digits, spaces, dots, dashes or underscores (never an `@`).
- **Rights** — what a label allows, the table `RiskId → (gate, quota, period, rate limit)`: which
  actions, how many per period, how fast, and whether a validator approves each. Any owner edits
  them; the change applies from the next call to every mission holding the label.
- **Budget** — what a label's rights allow of one accepted risk: a quota and a rate limit, counted
  per mission.
- **Quota** — how many actions of one risk a mission may run per period of the label; when it is
  spent, that mission's calls are refused until the next period or a granted claim.
- **Rate limit** — how many actions of one risk a mission may run in a short sliding window,
  bounded by the risk catalog's per-minute ceiling.
- **Macro-action** — what an agent may do on one account, in the connector's own words ("Read",
  "Change", "Administer"): a group of `RiskId`s of one risk catalog, each with a base budget
  ([gateway-risk-model](./gateway-risk-model.md) §4.6). Every account also offers "Anything else"
  (the fallback). An owner ticks macro-actions on a label and sets each to a **trust level**,
  which pre-fills the gate and budget of each of its risks from the risk's row; only the explicit
  lines it wrote are the label's rights.
- **Trust level** — how far the owners trust any agent with one ticked macro-action on one label:
  **Careful** (the default), **Trusting** or **Autonomous**. It pre-fills the gate of each of its
  risks from the risk's row and multiplies their base budget ×1, ×3, ×10
  ([gateway-risk-model](./gateway-risk-model.md) §4.6). It grants nothing; the label keeps it
  only to redraw the form. Only a macro-action has a trust level: a plugin has a **signer**.
- **Gate** — `auto` (passes within the quota, the default) or `approval` (each call approved by a
  validator of the account before it runs). Set on the label only.
- **Period** — the interval, set on a label with each quota, after which a mission's count of that
  risk restarts from zero.
- **Mission log** — the living history of a mission, created on the first call with one of its
  tokens: every event, and the remaining budget. At most one per mission; spans periods. Not a
  **web session**, nor the MCP transport's session of an agent's connection
  ([the-missions-session-becomes-the-mission-log](../decisions/the-missions-session-becomes-the-mission-log.md)).
- **Web session** — a person's signed-in visit to the interface, opened by a sign-in and ended by
  sign-out or expiry (§6); "session" alone in §6 means this.
- **Event** — an allowed call, a refused call, or an administrative act on the mission. Call events
  are also audit entries.
- **Request** — a message from the executor to the validators of the account it touches, in their
  inboxes, referenced by a URL in a refusal or returned by a deliberate request. Only a validator
  answers (§3.6). Kinds: claim, approval request, permission request, placement.
- **Claim** — a request raised when a mission's quota is spent: a validator resets or gives back
  part of that mission's count for the current period; the label's quota never changes.
- **Approval request** — a request for one call that touches a risk gated `approval`: a validator
  grants or refuses that precise call, however many gated risks it touches.
- **Permission request** — a request an agent raises after a refusal, citing its reference: for
  one more label or account in the mission (answered yes or no), or for one action its label does
  not accept, for that single call (§3.3 bis).
- **Placement** — a request to put a resource that a rule set to `approval` matched into that
  rule's label.
- **Approval** — the grant of an approval request, or of a permission request for one call, bound
  to the mission, the tool and the exact fingerprint of the arguments, covering every listed risk
  of that call; single-use, short-lived. It never changes a label.
- **Working hours** — the days and hours a person usually answers, in their time zone: Monday to
  Friday, 9:00 to 18:00 until they change them. They only shape what an agent is told of how long
  an answer usually takes (§4.1); nothing is held or refused because of them.
- **Notification** — a short message the instance sends a person outside the interface, saying that
  something waits for them or stopped without them. It names, never decides: a yes is given in the
  interface only.
- **Channel** — where a person receives notifications: a **device** (a copy of the interface
  installed on their phone or computer, subscribed from that device), a **messaging address** (the
  incoming address of a company messaging service, or a **generic address** of the person's own
  tool, pasted by the person) or their **mail**.

**Cross-cutting**

- **Gateway** — the instance's MCP endpoint: classifies, decides, mints an ephemeral upstream
  credential, forwards, audits.
- **Audit** — one immutable entry per MCP call, allowed or refused, and per administrative act (§8).
- **Plugin report** — an anonymous, opt-in report of a tool's outcome to the community collector
  (§9).
- **Archive** — the one file a plugin version ships as: the built plugin, its risk catalog, the
  digests of its files and its signature; what an administrator uploads or installs (§4.2, §5).
- **Catalog** — the public list every published plugin comes from: one reviewed declaration per
  plugin (its source and exact revision), rebuilt from source and signed by Vaubaan (§5). Not to
  be confused with a service's **risk catalog**, the list of its risks
  ([gateway-risk-model](./gateway-risk-model.md)).
- **Signer** — who signed an archive: the catalog (shown "signed by Vaubaan"), or a key the instance's
  administrators named as trusted, such as a company's own key for its private plugins (§5).

## 0 bis. Interface words

For the other words, tool names, refusal codes, `RiskId`s, risk catalogs, API fields and configuration
keys spell the protocol's words, and so does this spec where it states a rule. The interface speaks
its own words; §4.2, §4.4 and §7 use them:

| The interface says                               | The protocol and this spec say                                                     |
| ------------------------------------------------ | ---------------------------------------------------------------------------------- |
| access — "Who has access", "Share"               | share                                                                              |
| "Shared with you"                                | shares received; missions one is a member of                                       |
| permission (its id stays visible, in mono)       | risk, `RiskId`                                                                     |
| limits, per period and per minute                | budget: quota and rate limit                                                       |
| runs freely / ask me first                       | gate `auto` / `approval`                                                           |
| key, your key                                    | mission token, member token                                                        |
| machine key                                      | named token                                                                        |
| Replace key                                      | rotate                                                                             |
| Waiting for you (a yes to give, a limit reached) | request: approval request, claim; the request inbox                                |
| Vaubaan account                                  | the account of the `vaubaan` plugin, a host account                                |
| Activity                                         | audit; the mission log                                                             |
| teammate                                         | mission member                                                                     |
| team                                             | group                                                                              |
| administrator                                    | operator                                                                           |
| OAuth client; Reference                          | the OAuth client the instance registers at a service; the reference of each plugin |
| stopped; without an owner; needs reconnecting    | `revoked`; `orphaned`, `unowned`; `expired` (of an account)                        |
| setup kit                                        | bootstrap kit                                                                      |
| the service's word (repository, branch, project) | resource; the level it sits at                                                     |
| mission, macro-action, label, rule               | the same                                                                           |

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
