---
title: Gateway risk model — plugins, slices, catalogs, the decision
status: stable
---

# Gateway — risk model

> **Status:** stable. One question: _which risks does a call touch, and does the mission accept
> them?_ Who may accept a risk, how many times, how fast and under whose eyes is
> [vaubaan-gateway](./vaubaan-gateway.md). Decision:
> [pivot-to-risk-based-model](../decisions/pivot-to-risk-based-model.md). Section numbers are cited
> by code: keep them.
>
> **History:** 2026-12-13 (accepted) — the rights move from the mission to the
> account's labels: rules sort resources into disjoint labels, each label carries its actions,
> gates, quotas and periods, "no label" grants nothing, and a mission only picks accounts and
> labels (§1, §4.4, §4.6, §4.7, §5, §9;
> [each-label-carries-its-rights-a-mission-picks-labels](../decisions/each-label-carries-its-rights-a-mission-picks-labels.md)).
>
> 2026-10-31 — the trust level (Careful, Trusting, Autonomous) and the tier of §4.6 got
> their English names before publication, a breaking rename in the alpha window (owner decision,
> recorded in the History of
> [macro-actions-and-trust-levels-prefill-the-policy](../decisions/macro-actions-and-trust-levels-prefill-the-policy.md));
> what each trust level writes did not change.
>
> 2026-12-08 — Gmail: a mission gets the whole mailbox, and its permissions on what mail says to
> whom are written with the owner's labels of the correspondents (§4.4, §6, §7.5): the one,
> declared exception to "only a service label qualifies a risk" (owner decision, recorded in the
> amendment "Gmail's correspondents qualify its permissions" of
> [a-plugin-declares-levels-labels-and-rule-names-on-its-paths](../decisions/a-plugin-declares-levels-labels-and-rule-names-on-its-paths.md)).
>
> 2026-12-08 — an organization's secrets and variables, and which repositories read them, are
> served by a plugin of their own whose account is one organization (§7.2bis; amendment of
> [github-projects-is-its-own-plugin](../decisions/github-projects-is-its-own-plugin.md)).
>
> 2026-12-08 — a GitHub account is one repository and a mission holds its branches (§7.4); the
> open point on GitHub calls that name no branch is closed there (owner decision, recorded in the
> amendment of
> [a-plugin-declares-levels-labels-and-rule-names-on-its-paths](../decisions/a-plugin-declares-levels-labels-and-rule-names-on-its-paths.md)).
>
> 2026-11-20 — row 2 is named "Worth a look" (was "Repairable, worth a look"), owner decision;
> its number, branches and gates did not change.
>
> 2026-11-13 — the gate of a permission comes from an explicit decision tree over five facts (§4.6);
> the `persistence` axis left the catalogs (§4.2) and the severity word (low, medium, high,
> critical) left the product: a permission is printed with its row and the reason that put it there
> (owner decision, recorded in the amendment of
> [macro-actions-and-trust-levels-prefill-the-policy](../decisions/macro-actions-and-trust-levels-prefill-the-policy.md)).

## Vocabulary

Unnumbered: the sections below keep the numbers the code cites. Mission, mission policy, RiskId,
macro-action, trust level, level, grant, label (service and user), rule and resource are defined in
[vaubaan-gateway](./vaubaan-gateway.md) §0.

- **Risk** — a consequence a human may accept for a service, named by a risk entry; accepted, never
  granted (§0).
- **Risk catalog** — "the catalog" in this spec; per service, static and versioned, reviewed like code: the risk entries, one
  fallback entry and the macro-actions (§4).
- **Risk entry** — one business intent of a service that fits in a sentence: its `RiskId`, the
  slice patterns it matches, its vector and where it is acceptable (§4.1).
- **Plane** — one domain of a service's data model (a repository, a database, a mailbox), declaring
  its entities and how they nest (§2).
- **Virtual leaf** — a slice segment naming an act rather than an entity (`merge-into`) (§2.1).
- **Slice** — a path over the data model plus an action, read or write: emitted by the plugin,
  matched by the catalog, recorded by the audit, never written by a person (§3).
- **Classifier** — the plugin's function `(tool, arguments, resources) → slices` (§1, §7).
- **Vector** — the five facts of a risk (reversibility, blast, data, cost, visibility), each on a
  closed scale; the catalog author's method to sort a risk into a row, never a score (§4.2).
- **Vector override** — the axes of an entry's vector that differ under one service label
  ([per-label vector](./risk-entry-per-env-vector.md)).
- **Fallback entry** — the one entry of a catalog that takes the writes nothing else matched; its
  presence in the audit means an entry is missing (§4.3).
- **Label-scoped entry** — an entry listing the service labels where it is acceptable, offered,
  accepted and compared qualified (`hosting[prod].deploy`), or qualified by the owner's labels of a
  level that qualifies permissions (`mail[partners].send-to`); otherwise an **account-scoped**
  entry (§4.4).
- **Qualifying level** — a level whose items are named by a call and never listed (Gmail's
  correspondents), where the owner's labels qualify permissions; declared by the plugin (§2.3,
  §4.4).
- **Row** — one of four classes, from Harmless to Cannot be repaired, read from the vector by a
  decision tree; pre-fills a gate and orders the lists of the interface (§4.6).
- **Reason** — the branch of that tree which put a permission in its row (§4.6).
- **Base budget** — the quota and rate limit an entry carries in its macro-action, multiplied by
  the trust level (§4.6).
- **Trust-raise proposal** — the offer to raise a macro-action's trust level by one, after 10
  approvals with no refusal (§4.7).
- **Secret** — a named value a code host hands to the CI runs that may read it, a repository's
  or an organization's; written, never read back: a person or an agent sees its name, never its
  value (§7.2bis).
- **Variable** — a named value in clear that the same runs read, a repository's or an
  organization's; read and written like any setting (§7.2bis).

The environment carrier and the resource set are gone (ADR
[a-plugin-declares-levels-labels-and-rule-names-on-its-paths](../decisions/a-plugin-declares-levels-labels-and-rule-names-on-its-paths.md),
proposed). A plugin declares its levels and its service labels on the paths it already produces
(§2.3); the account's rules sort its resources into disjoint labels, each carrying its rights; a
mission picks labels (§4.7); a call is placed in the one label its resource is in when the call is
made, and a call naming resources of several labels needs each to accept its action; a risk catalog qualifies a risk only by a service label, or by the owner's labels of a level
its plugin declares as qualifying permissions (§4.4).

## 0. The idea — accepted risks, not granted capabilities

The delegating human states **which consequences they accept**, from a short list of named risks per
service, written by the plugin author and reviewed like code.

- **Default deny.** A call is allowed only if every risk it touches is accepted. A call that touches
  nothing the catalog knows is refused.
- **Plugins classify, the gateway decides.** A plugin knows its service and nothing about missions,
  accepted risks or budgets.
- **Always an enumeration.** Accepted risks are explicit identifiers. No wildcard, no "everything"
  sentinel, at any level.

## 1. Three pillars and one decision

- **Plugin** (per service): a data model (§2) and a classifier,
  `(tool, arguments, resources) → slices`.
- **Catalog** (per service, static, versioned): risk entries, one fallback, macro-actions (§4).
- **Label rights** (per label of an account): `RiskId → (gate, quota, period, rate limit)`; the
  keys are the risks accepted on that label. A mission holds labels, never rights of its own.
- **Decision** (per call): (1) slices = classify; (2) the label = the one label of the account
  the call's resource is in, which the mission must hold; (3) risks touched = the entries those
  slices match, each qualified by the service label of its slice; (4) risks touched ⊆ the label's
  accepted risks, else `risk-not-accepted`; then the mission's counters, the label's gate,
  execution; (5) one audit entry, allowed or refused.

Steps 1 to 4 are **stateless**: they read the call, the catalog, the account's labels and the
mission only.

## 2. The data model, per plane

Each **plane** of a service (a repository, a database, a mailbox) declares its entities and how
they nest; slice paths name them. Each service's model is in its handbook
([services](../handbook/services/README.md)).

### 2.1 Entities, containment, cardinality

- Each entity has a **name** (as in slices), a **parent** in the same plane or none (another plane's
  parent stops the plugin from loading), documentary **cardinalities** (`one`, `bounded`,
  `unbounded`).
- Cardinality is not a field of a slice: when one-versus-many changes the risk, the plugin emits a
  literal marker matched by distinct entries (`object[one]`, `object[bulk]`).
- A plugin may emit **virtual leaves** naming an act rather than an entity
  (`branch[main].merge-into`).

### 2.2 Example — GitHub, plane `repo`

`repo` contains `branch` (with `file`, `commit`), `tag`, `release`, `pull_request`, `issue`,
`workflow`, `branch-protection`, `collaborator`, `secret`, `repo-settings`.

### 2.3 Levels and labels on the paths

On the paths its classifier already emits, a plugin declares its **levels**, each with the
service's word; its **grant**, the levels a mission ticks; its **service labels**, each on one level,
with its effect at the service, read from the call's path (a hosting platform's `env[prod]`) or given
by its discovery (a database platform's preview branch); the levels where the owner gives **user labels**, by pattern
or by hand; its **rule fields**, what a rule condition may test: always the name field, in the
service's word (name, path, domain…), plus typed fields read from discovery or the path (a
database platform's project type, a payment platform's mode, the level of a two-level grant, a
hosting platform's environment); and its **rule presets**, named ordered rule sets for its
common cases written with those fields, offered
when an account is connected and applied only when an owner picks one (§4.7). Its grant is the
level whose items carry different stakes: where one project holds environments that do not risk
the same (production beside staging), the plugin grants the environment, not the project, so
each environment lands in its own label and a rule on the environment field puts production
apart. A level of
user labels may be declared as **qualifying permissions** when its items are named by a call and
never listed (Gmail's correspondents): it is never granted nor named by a rule, its pattern is
matched on the identifier, and its labels qualify the permissions the plugin marks (§4.4). Every screen
of an account and a mission is derived from this declaration, checked against the data model when
the plugin is built. Each service handbook gives it. Resolution at call time: §6.

## 3. Slices

**A slice is a path over the data model plus an action, read or write.** The plugin emits them, the
catalog matches them, the audit records them. A mission creator never writes one.

### 3.1 Grammar

```
slice    ::= service '.' segment ('.' segment)* '.' action
segment  ::= name | '[' inner ']' | '*' | '**'
inner    ::= '*' | '**' | item (',' item)*
name     ::= [a-zA-Z0-9_/-]+              an entity or a virtual leaf
item     ::= [a-zA-Z0-9_./~*-]+           an identifier; '*' inside it is a glob
action   ::= 'R' | 'W'
```

- An identifier follows its name in brackets, no dot: `branch[main]`.
- `[*]` is exactly one identifier; `[**]` or bare `**` is any number of segments, none included.
- `*` inside an identifier globs one or more identifier characters (`[feature/*]`); a list may mix
  exact ids and globs (`[main,master,release-*]`).
- No regular expressions, predicates or operators. Service and action are never wildcards.

### 3.2 Examples

Emitted: `github.repo[acme/api].branch[main].merge-into.W`. Catalog patterns:
`github.repo[**].branch[main,master,release-*].W`, `github.**.W`.

### 3.3 Matching

- Segment by segment: a name matches the same name only; `[*]` one identifier, never a name; `[**]`
  zero or more segments; a glob what it accepts; a list when one item does.
- The decision uses **intersects** (at least one slice accepted by both), since a plugin may emit a
  wildcard slice for a set it cannot enumerate. Two globs that cannot be compared exactly are held
  to intersect: one risk too many, never one too few.

## 4. The risk catalog

The dictionary of what a human may accept for one service. One entry is one business intent that
fits in a sentence; fine-grained intents, never one broad risk covering everything.

### 4.1 An entry

- `id` — the `RiskId`, `<service>.<name>`; `label` shown to the human; `reason` — why it is a risk.
- `matches` — one slice pattern or a list; the entry is touched when any intersects a slice.
- `vector` (§4.2) and `vector_overrides` per service label
  ([per-label vector](./risk-entry-per-env-vector.md)).
- `acceptable_in_envs` — the service labels where it is acceptable; its presence makes the entry
  label-scoped (§4.4).
- `fallback` (§4.3); `deprecated` and `replaced_by` (§4.5); `caps`, `infra_limits` (§4bis).
- Entries may overlap on purpose: a slice touching a broad read risk and a narrower sensitive one
  needs both accepted.

### 4.2 The vector

Five axes, the facts of a risk, each a closed scale from mildest to hardest:

- `reversibility`: `reversible` · `costly` · `irreversible`
- `blast`: `single` · `env` · `account` · `bulk`
- `data`: `metadata` · `data` · `secret` · `pii`
- `cost`: `free` · `moderate` · `unbounded`
- `visibility`: `internal` · `team` · `public`

The vector is the **catalog author's method** for sorting a risk into a **row** (§4.6), which only
pre-fills a gate in the creation form and orders the lists of the interface. It is never summed and
never scored; no runtime decision is derived from it. A catalog declaring any other axis does not
load (`persistence`, retired on 2026-11-13, included).

### 4.3 The fallback entry

- Every catalog declares **exactly one** fallback, `<service>.uncategorized-…`, matching
  `<service>.**.W`, flagged `fallback: true`; zero or two and the catalog does not load.
- **It counts only when nothing else matched**, slice by slice: named entries match → only they are
  touched; else a write → the fallback; else a read → refused as a catalog gap.
- **No catalog macro-action includes it**; a creator may accept it by hand, or tick the
  gateway's own "Anything else" macro-action. Its presence in the audit means an
  entry is missing. Decision:
  [fallback-risk-only-when-uncategorized](../decisions/fallback-risk-only-when-uncategorized.md).

### 4.4 Qualification by service label

- A catalog qualifies a risk **only by a service label** of its plugin: it cannot know a user's
  words. A label's rights accept a qualified risk per service label ("deploy runs freely on
  preview, asks first on prod" inside one label holding a project), and the label itself
  says which resources: a user label never qualifies a risk.
- **One declared exception: a qualifying level.** Where the items of a level are named by a call
  and never listed, so no label can hold them, a plugin may declare that level's user labels
  as **qualifying permissions** (§2.3), and mark the entries they qualify (`qualified_by:
<level>`). Such an entry is accepted on a label once per qualifying label the owners gave on the
  account (`gmail[partners].send-to`) and once for what no label is given to
  (`gmail[unlabelled].send-to`, "anyone not labelled"); its macro-action is offered once per
  qualifying label ("Send to partners"), each with its trust level. Qualifying labels may overlap
  (an address may carry several); they are not the disjoint labels of §4.7. Gmail's correspondents
  are the only such level (§7.5).
- An entry with `acceptable_in_envs` or `qualified_by` is **label-scoped**; with neither,
  **account-scoped** and never qualified.
- The catalog stores the unqualified id (`hosting.deploy`); a label-scoped entry is offered, accepted
  and compared qualified, one id per listed service label (`hosting[preview].deploy`).
- A service label is a lowercase slug.
- An entry listing `[preview, development]` has no `[prod]` form: no label can accept it for
  production, and a call touching it there is refused (§8).

### 4.5 Versioning and deprecation

- The catalog changes by pull request, with a `catalog_version` raised on every reviewed change.
- **Adding** an entry: calls it matches are refused for existing missions until the
  creator accepts it. A new risk is never accepted by default.
- **Renaming or removing** an id is forbidden. An entry that must go is `deprecated`: it still
  matches, so missions holding it keep working; "select all" skips it; a macro-action listing it is
  refused.

### 4.6 Macro-actions and trust levels

What an owner ticks on a label, in the connector's words
([ADR](../decisions/macro-actions-and-trust-levels-prefill-the-policy.md)):

- A catalog declares **3 to 6 macro-actions** (`id`, `label`, `description`, `entries`); every entry
  that is neither the fallback nor deprecated belongs to **exactly one**, listed unqualified with its
  **base budget** (quota, rate limit; no gate). The gateway adds `anything-else`, holding the
  fallback. A catalog breaking this does not load.
- A macro-action may carry a **`narrative`**: two to four sentences in the connector's words, at
  most 600 characters, saying what an agent does under this verb and why its permissions are cut
  the way they are ("two acts are kept apart because they destroy work"). It is shown on the
  plugin's public page and in the reference, reviewed like the rest of the catalog, and never read
  by the runtime. Shipped catalogs fill it (structural test).
- **Row**, read from the vector under the service label of the line by a decision tree whose branches are
  read in order; the first that answers decides:

  | Row | Name                   | Reached when                                                                                   |
  | --- | ---------------------- | ---------------------------------------------------------------------------------------------- |
  | 4   | Cannot be repaired     | `reversibility: irreversible`                                                                  |
  | 3   | Repairable, at a price | `reversibility: costly`, or `cost: unbounded`                                                  |
  | 2   | Worth a look           | `data: secret` or `pii`, `blast: account` or `bulk`, `cost: moderate`, or `visibility: public` |
  | 1   | Harmless               | none of the above                                                                              |

  The **reason** of a permission is the one branch that decided, in tree order: `irreversible`,
  `costly-to-undo`, `unbounded-cost`, `secret-data`, `personal-data`, `whole-account`, `in-bulk`,
  `moderate-cost`, `public`; none in row 1. The interface prints the row's name and, in quiet type,
  the reason; it orders lists by row, the hardest to repair first, then catalog order. The word
  _tier_ is not printed, and no severity word exists.

- **Trust level**, one per ticked macro-action on a label, `careful` by default:

  | Row | Careful      | Trusting | Autonomous |
  | --- | ------------ | -------- | ---------- |
  | 1   | auto         | auto     | auto       |
  | 2   | approval     | auto     | auto       |
  | 3   | approval     | approval | auto       |
  | 4   | not accepted | approval | approval   |

- The trust level multiplies the base budget ×1, ×3, ×10, sized for a daily period; the rate stays
  under the entry's per-minute ceiling (§4bis).
- A catalog ships no presets: a `presets` key does not load.
- The result is the label's explicit lines (§5), shown before they are saved and editable one by
  one; the label keeps the trust level per macro-action only to redraw the form. A mission has no
  trust level.

### 4.7 The account's labels, and what a mission holds

**Labels** ([ADR](../decisions/each-label-carries-its-rights-a-mission-picks-labels.md)).

- An account's owners sort its resources, at the level of its plugin's grant, into **disjoint
  labels** by an **ordered list of rules**: the first rule that matches a resource puts it
  in its label, later rules being ignored for it. A rule is boolean: one operator, AND or OR, over
  its conditions, each one of the plugin's **rule fields** and a glob on it, that `!` may negate
  (`name` `feat/*` AND `!feat/legacy`; `type` `preview` catches every preview branch whatever its
  name); no
  parentheses, a harder case being two ordered rules. A resource given by hand is an exact-name
  rule. Each resource shows the
  rule that caught it; a rule shadowed by earlier ones is flagged.
- **"No label"** holds every resource no rule reaches, and grants nothing, not even a read.
- **Presets.** A plugin may declare rule presets (a code host: `main` OR `release/*` → prod, then `*`
  → dev; a hosting platform by environment; payments live and test; others by name prefix). An owner
  picks one when connecting, sees its rules, labels and what each would catch, and edits them
  freely; nothing links the account to the preset afterwards. A preset writes rules and labels,
  never rights: its labels start closed.
- **The resource tree** ([a-plugin-declares-its-resource-tree-from-root](../decisions/a-plugin-declares-its-resource-tree-from-root.md)). Each plugin declares its tree as vocabulary: **root**, the
  account itself, under the service's word ("account", "whole repository", "team"), then the
  named levels of its paths, the grant among them. Nothing nested is stored.
- **Root**, the one built-in label, closed by default, holds the calls that name no item at a
  grant level: creating one, account-wide calls, the lists the gateway answers ("the mission's
  projects"), and the tools touching no account data (the service's documentation, its regions).
  It is shown under the plugin's root word. On a GitHub account, one repository, labels sort
  branches and the repository-wide calls (§7.4) are in root, "whole repository".
- **Each action group sits at one level.** The plugin's catalog declares, for each macro-action,
  `root` or one of its grant levels, and its own examples prove it: classified and placed by the
  gateway's reading of a call, every permission lands at its group's level, or the plugin is
  refused when it is built. A label's card offers the groups of its level only; a root with none
  reads "nothing reaches the ⟨root word⟩". The catch-all "Anything else" shows on the levels its
  plugin names.
- **Two-level grants.** Where the grant holds two levels (a sending domain and a contact list, a
  secret and a variable), discovery gives each resource its level and a rule may test the
  built-in `level` field beside the name. A label holds resources of one level only, set when it
  is made and required on such an account; a rule catches only resources of its label's level,
  whatever its conditions, and a preset names the level of each label it writes. A typed field is
  always read where the plugin declares it, never guessed.
- **Single-resource accounts.** A plugin may declare that an account holds a single resource (a
  mailbox, the person's own account on the gateway): its tools never name it, and a call naming
  no resource goes to that resource's label; root shows only its "nothing reaches" line there,
  and a mission cannot pick it. This holds
  while the account holds exactly one resource that is not the instance's own: one that gains a
  second, or whose one resource hosts the instance, follows the general rule (root), read
  at each call and each page, with nothing written.
- **Records outside every level.** A record the service keeps for the whole account, outside any
  granted level (a contact base shared by every list), stays in root: reading, editing or
  deleting it is a root call. Placing it in or out of a granted resource (adding a contact to
  a list) names that resource and follows its label.
- **Future resources.** Each rule says what becomes of a resource it matches once it is saved:
  `auto`, `never` (it stays in "no label") or `approval` (it stays there until a validator places
  it, [vaubaan-gateway](./vaubaan-gateway.md) §3.4). Discovery and the gateway's own creating
  calls ([created-resources-join-the-mission](../decisions/created-resources-join-the-mission.md))
  apply the rules; a created resource is placed as soon as its creating call returns, and one no
  rule matches stays in "no label", its refusals naming it.
- **A resource is created where the rules place it.** When a creating call carries the new
  resource's name, the gateway runs it through the rules before the call is sent. In a label the
  mission holds, the call goes ahead and the resource is born there. In a label the mission does
  not hold, or in "no label", no validator is involved: the call is answered with a warning that
  the mission will lose reach of the resource once created, and resending the same call with an
  explicit confirmation flag creates it. The resource then lives where the rules put it; to keep
  working on it the agent asks for that label or proposes a rule change including the name, which
  the warning reminds it of and which stays optional. The creating action is still decided on the
  rights and quota of the label it falls under (root for a creation naming no resource):
  the confirmation acknowledges the loss of reach and grants nothing. There is no sandbox or welcome label. A name the service picks is
  placed by the rules after the call.
- **Placed at call time.** A call is placed in the label its resource is in when the call is made;
  a resource relabelled since is judged on its new label. Nothing is written into a mission when a
  resource appears or moves.
- **A label edited in place.** An owner changes a rule's condition, its operator, a `!`, its
  future option or the order of the rules, or renames a label, without deleting anything: the
  label keeps its identity, so every mission picking it still picks it, under its new name if
  renamed, and nothing warns that missions break. Before saving, the screen shows which
  resources move into and out of each label and which missions that reaches; the change applies
  from the next call (placed at call time, below). Only deleting a label takes it out of
  missions.
- **A label deleted** is taken out of the missions holding it, after an owner confirmed with the
  list of those missions in front of them; its resources fall into "no label" unless another
  label's rules catch them. Each mission changed gets a version, an edit by the owner who deleted
  the label. A qualifying label a label's rights name (§7.5) is still refused deletion.

**What a mission holds.** Per account, the labels it picked, root included when picked, and
nothing else: no named item, no rights, no trust level.

- **The account of a call** comes before its label, when the mission carries several accounts of
  the call's service: the account the agent names (`vaubaan_account`), else the one holding the
  resources the call names (same reading). An account that no longer serves the mission gives
  way to a serving one holding the same resource. A call naming neither, or resources of two
  accounts (or of an account other than the one named), is refused `account-ambiguous` before any
  risk is evaluated: one call runs with one credential, and the gateway never picks one for the agent.
- **The label of a call.** The label holding every item its slices name (the reading of §6, step
  2); a call naming no item at a grant level is a root call. Each level decides what happens at its
  level: each part of a call is judged by the labels that hold what that part names (a pull
  request's own part by root, its head and base by their branch labels), and a part naming items
  of several labels by each of them. Every label reached must accept what the call does there,
  the strictest gate among them applies, and each label's quota counts the call for its own part.
  A part that cannot be placed sends the whole call to every label the mission holds on the
  account, each accepting all of it. A call whose label
  the mission did not pick, or "no label", is refused `resource-not-in-mission` before any risk is
  evaluated.
- Service label resolution (§6) reads the resources of the whole account.

**Trust-raise proposals.** After 10 approvals granted on one macro-action of one label, with no
refusal since its trust level last changed, the label's page offers its owners to raise that trust
level by one; "Raise" opens the label's edit at the new level with its preview, "Not now" hides
the offer until 10 more approvals. Nothing is ever raised automatically; a macro-action at
Autonomous is never offered a raise. The threshold is an instance setting.

## 4bis. Scope caps — designed, not enforced in v5.0

- Speed and volume are bounded by the mission, per accepted risk (quota and rate limit,
  [vaubaan-gateway](./vaubaan-gateway.md) §3.2): the model's one speed mechanism.
- One catalog limit applies: the per-minute ceiling of `infra_limits`; no mission is issued with a
  rate limit above it.
- Nothing else: `caps` and the other `infra_limits` keys narrow nothing, so shipped catalogs may not
  declare them. Decision:
  [scope-caps-amplification-axis](../decisions/scope-caps-amplification-axis.md).

## 5. What a mission carries

Its accounts (one service each) and, per account, the labels it picked (§4.7). No slice, pattern,
risk, gate, quota, macro-action or trust level. The labels, their rules and their rights are the
account's owners', outside the mission: each label's rights are one explicit line per accepted
risk, label-scoped risks qualified.

## 6. Service label resolution

Each slice gets at most one service label, in this order:

1. **Read from the call's path** where the plugin reads that label there (an `env[prod]` segment),
   whatever the resource's labels. A wildcard, a list or a word that is no service label there
   reads none. At a qualifying level (§4.4), the label the slice names there, when it is one of
   the account's labels of that level or `unlabelled`; anything else reads none. The plugin's
   classifier reads which labels an identifier carries from the owner's labels the host hands it
   at the call (by pattern or by hand), one slice per distinct label: a call to recipients of two
   labels touches the permission of each.
2. **Otherwise the service label discovery gave the resources the slice names** (every identifier or
   list value equal to a resource's ref the mission reaches; labels that disagree give none); naming
   none, the label of the mission's only resource of that service; with several, none. Resources of
   one call carrying several service labels resolve to none.
3. **Otherwise none.**

**A resource without a service label is never a safe default**: a label-scoped risk touched with no
service label, or one the entry does not list, is refused; only account-scoped risks pass there.
A user label never enters this resolution, but at a qualifying level.

## 7. The plugin — classification

- From the tool, the arguments and the mission's resources on the account, a plugin returns the
  slices touched or a refusal of its own (unknown or retired tool, arguments no slice can be built
  from).
- Classification is pure: no network, no credential, no state. It never sees the accepted risks.
- **A classification error is a security hole**: classifiers are unit-tested tool by tool, and a
  classifier that cannot read what a call will do **fails closed**, emitting every slice the call
  could touch.

### 7.1 Several slices per call

A call returns every slice it touches (a pull request and both branches); the risks touched are
their union, all required.

### 7.2 Tools deliberately left out

1. **Free-form SQL is read-only, guaranteed by the service**, not proven by the classifier; writes
   go through dedicated tools, migrations are read statement by statement and fail closed. **Reading
   schemas the service manages** (auth users, secret vault, storage internals) is a risk of its own in
   no read preset, decided by what the SQL names; a query the classifier cannot read with confidence
   touches it too.

### 7.2bis Acting on CI

Starting a workflow (`workflow_dispatch`), re-running a run or its failed jobs, and cancelling a
run are exposed, each a risk of its own. They run with the repository's secrets and can deploy, so
each is read **Repairable, at a price** at least (`reversibility: costly`, `data: secret`,
`blast: account`): a mission asks first under Careful and Trusting and runs them freely only under
Autonomous. They belong to a verb of their own, **Run CI**, never to Propose or Ship. Each must hit
a branch the mission holds (§7.4): the ref given, or the default branch when omitted, for a start;
the run's branch for a re-run or a cancel. Approving or rejecting a run waiting on an
environment's review is a risk of its own in the same verb, **Repairable, at a price**: it acts on
the run's branch, like a re-run, one environment at a time, named in what the call touches so the
activity says which; it goes ahead only when the service says the key's owner may review that
environment (one of its reviewers), and is refused otherwise, naming it. Creating deployments or
their statuses is not exposed: a deploy is a workflow started. A file write on a workflow definition
stays a named risk under Administer.

What a run produced, its **artifacts**, is read like the files of its branch: listing a run's
artifacts and reading one (its files, the text of a file within a size the tool states; a binary or
larger file is named, not returned) are reads under Read, on the run's branch, which the mission
must hold. Deleting an artifact is a risk of its own in Run CI, never in Read. GitHub keeps no copy, but a
re-run makes the artifacts again and GitHub expires them anyway, so it reads **Repairable, at a
price**, like the other Run CI acts. A run id or an artifact id names no branch: the caller declares
the run's branch, the call is decided on it, and the plugin checks it against the run before
anything is returned or deleted (§7.3).

The repository's **secrets and variables** are what every run reads. Listing the secrets' names
(the service returns no value) and reading the variables are reads under Read. Setting a secret,
deleting one, writing a variable and deleting one are each a risk of their own under Administer,
never in Run CI: they change what every workflow runs with, on every branch, and the service keeps
no former value, so each reads **Repairable, at a price** (`reversibility: costly`): put back from
its source, or from a reading made before. A secret's value is sealed with the repository's public
key before it leaves the gateway, and is in no answer, refusal, activity entry, log or request a
person reads; the argument fingerprint keeps it bound to an approval like any argument (threat
model A9). An environment's secrets and variables are not exposed: reaching them takes a token
permission that also changes the environment's protection rules.

An **organization's** secrets and variables are served by a plugin of their own, whose account is
one organization
([ADR](../decisions/github-projects-is-its-own-plugin.md#amendment-2026-12-08-an-organizations-actions-secrets-and-variables)).
The account holds them **by name**, never a value; a mission ticks names or the owner's labels (by
name pattern or by hand), and one created since the last discovery is held when a label the
mission holds matches its name. Listing the names and what reads them, and reading the variables,
are reads. Setting a secret, deleting one, writing a variable and deleting one are each a risk of
their own, **Repairable, at a price**, for the reason above; the value is sealed with the
organization's public key, the same way. **Which repositories read** a secret or a variable, its
**reach**, is an act of its own, never a qualifier of the write: naming the repositories a secret
reaches, and widening it to every repository or every private one of the organization (those to
come included), are two risks, both **Repairable, at a price** (a repository that read a secret
cannot un-read it: the repair is a new value at its source); a variable's reach is one risk,
**Worth a look**. A secret created with no reach given reaches no repository, and asks for no reach risk since
nothing is widened; a repository is
named `owner/name` and must belong to the organization, checked before anything is sent. The key
is a fine-grained token over the organization: Secrets and Variables in read and write, and the
repositories' metadata in read, to turn a name into what the service expects; nothing else. An
owner of the organization may have to approve it before it works.

### 7.3 A resource placed by a filter

When the call itself does not say where an object lives (an id that names no parent), the plugin proves,
before anything leaves, that the object is under the resource the call was classified on, and
refuses the call otherwise. **One exception, accepted by the owner on
2026-12-03:** Notion signed in as a person, where a resource is a teamspace or Private and the
service gives nothing to prove a page's teamspace. There the call goes ahead only when the
service's own answers place its pages in the mission's resources; that filter can be wrong for a
while after a page moves (threat model A49,
[ADR](../decisions/notion-resource-is-a-teamspace-filtered-not-proven.md)). Another plugin admits a
filter only by an ADR of its own.

### 7.4 GitHub — one repository per account, a mission by branch

A GitHub account is **one repository**; its rules sort its **branches** into labels, and a mission
holds labels of it (settled, P586). A
branch is known by its repository and its name together (`acme/web:main`): two repositories each
have a `main`. An account that names no single repository (connected before accounts named one) is
**not served**: discovery and every call are refused with a sentence asking its owner to reconnect
it, never silently.

- **A call that names a branch, or defaults to one, is decided on that branch's label**, which the
  mission must hold: a write,
  a read of files or commits on it, a merge into it, its protection, a release cut from it. An
  omitted branch is the repository's **default branch**: a merge with no base, a release with no
  target, a file read with no ref. A revision is a branch name or a full commit id (a commit is
  repository-wide); any other spelling (a tag, a short id, `HEAD~2`) is refused for want of a
  branch to check.
- **A call that covers the whole repository is a root call**, decided on the rights of the
  account's root label, "whole repository", closed until an owner opens it; a call that also names
  branches (opening a pull request names its base and head) needs each label it
  touches to accept its action as well, the strictest gate applying (§4.7). Repository-wide are:
  issues, pull requests (a pull request's base is where a change is proposed, it writes nothing
  there), workflows and their runs (not their artifacts: §7.2bis), deployments, their statuses and
  the environments, the secrets' names and the variables, read or written, releases listed or
  deleted, tags, branches listed, the start
  point a new branch is copied from, a fetch. A branch or ref given as a filter of such a listing
  narrows what is read; it is not checked as a held branch. Each stays gated by its own risk and trust level.
- **A tag names a commit, never a branch**: pushing a tag over git is repository-wide, gated by the
  risk of writing a tag (the plugin has no other tool that creates a bare tag); a release, which
  creates its tag, is decided on root alone, like the tag. Known limit: a tag pushed on a commit only an unheld branch carries publishes that commit
  under the tag.
- **An existing release follows the rule of the release it was**: editing it, publishing it,
  uploading a file to it or deleting one of its files declares where it was cut, as the service
  answers it; the release is decided on root, "whole repository", alone: no branch label is
  consulted and the branch it was cut from need not be held. Reading a release,
  by its tag or the latest, is repository-wide like listing them. Each act is a risk of its own
  in the verb that creates and deletes releases, **Repairable, at a price**: publishing a draft
  is kept apart from editing one, because it makes the release public, notifies, and runs what
  listens to a release published, like creating a published release; deleting a file is
  repaired by uploading it again from its build, under the same name and address.
- **A branch made since the last discovery** is placed by the account's rules (§4.7), following
  the matching rule's choice for future resources; the call goes ahead when the mission holds the
  label it lands in. Never on the account of the repository that hosts the gateway.
- **Branch protection is a preset**, a rule naming the branches GitHub protects at the time the
  owner picks it; GitHub's protection is never read as a rule.

### 7.5 Gmail — the whole mailbox, permissions per correspondent label

A Gmail account is **one mailbox**, and a mission gets it **whole**: there is nothing to tick and no
rule to keep two things apart. What mail says to whom is priced by **who**:

- **The owner labels the correspondents**, by address pattern (`*@myorg.com, *@myorg.fr`) or by
  hand (`ceo@partner.example`); an address may carry several labels. Anyone no label is given to is
  **not labelled**. Two correspondents are built in and outside labels: the mailbox itself
  (`self`, a draft or a mail to oneself) and automated senders (`no-reply@…`).
- **Reading a thread, drafting and sending are accepted per label** (`gmail[internal].read-from`,
  `gmail[partners].draft-to`, `gmail[unlabelled].send-to`). A search whose sender the call cannot
  pin to one label reads as from anyone not labelled.
- **Several recipients**: one slice per distinct label among them; each must be accepted, the
  strictest gate applies, each label's quota is charged.
- **A label a running mission's permissions name keeps its name**: renaming or deleting it is
  refused until those missions change; its pattern and list may change, and apply from the next
  call.
- Sensitive Gmail labels (a person's own Gmail labels, outside this model) and bulk reads keep their
  own permissions.

## 8. The decision

| Situation                                                                | Outcome                                                 |
| ------------------------------------------------------------------------ | ------------------------------------------------------- |
| The plugin refused the call                                              | Refused, with the plugin's reason                       |
| The plugin returned no slice                                             | Refused: classification gap                             |
| A label-scoped risk touched outside its labels, or with no service label | Refused: no label can accept that risk there            |
| The slices touch no entry at all                                         | Refused: catalog gap                                    |
| A touched risk is not accepted by the call's label                       | Refused: `risk-not-accepted`, listing the missing risks |
| Every touched risk is accepted                                           | Allowed; budget, rate limit and gate follow             |

- **All or nothing**; no partial execution, no step-up, a call never modifies the mission.
- **A risk is never dropped to make a call pass**: a label-scoped risk touched where it is not
  acceptable stays in the set, so a broader risk on the same slice cannot carry the call.
- **One code**: every refusal of this step is `risk-not-accepted` (empty missing list for a gap;
  acceptable service labels in the hint for a label cause). Only the plugin's own refusal
  carries no code.
- **Fail closed**: a decision stage that throws is an audited refusal whose reason names the stage
  and the error class, never the message. An executed identifier containing `*` other than exactly
  `*` is denied.

## 9. Checking a label's rights, and a mission, before they are saved

**A label's rights**, checked when an owner saves them: each line may be **unknown** (not an
explicit id of the catalog), **duplicate**, **unresolvable** (a service label the label's resources
cannot carry, on a service that does not read it from the call's path), **quota missing** or
**invalid** (not positive whole numbers, gate outside the closed set, period out of range, rate
above the catalog ceiling). Any finding blocks the save, reported with its risks. Overlapping rules
are not a finding: their order decides (§4.7); a shadowed rule is flagged, not refused.

- A macro-action at a trust level is expanded into lines first, then checked like any line.

**A mission**, checked at draft and at issuance: each account must be one its creator owns, each
label one of that account's ("no label" is never offered), and the draft carries no rights,
gate, quota or trust level: a draft that does is refused.

## 10. After the risk decision — budget and gate

The label's quota, rate limit and gate per accepted risk follow an allowed decision, counted on
the mission's own counters ([vaubaan-gateway](./vaubaan-gateway.md) §3.2–§3.5); they never change
which risks a call touches.

## 11. Refusals go up to a human

The executing agent cannot widen its mission nor a label; `risk-not-accepted` may become a request
for that one call, answered by a validator of the account
([vaubaan-gateway](./vaubaan-gateway.md) §3.3 bis, §3.6).

## 12. Audit

Fields of this model on every call entry ([vaubaan-gateway](./vaubaan-gateway.md) §8): tool and
arguments hash (never the arguments); **slices executed** (empty when refused before
classification); **risks touched**, qualified; **accepted risks snapshot**, so the decision can be
replayed, and **the label** the call was placed in; decision with code and hint, or reason. No field for scope caps.

## 13. Reading older documents

In decisions written before v5: binding → resource; project policy → share restriction, gone since 2026-12-07 (a share gives the whole account); root or
project-scoped token → mission; child token, delegation chain, denied risks, escalation channel →
none; mint → issue; gates `allow` / `confirm` / `deny` → accepted or not, then `auto` / `approval`.
In documents written before 2026-11-13: tier → row (same numbers, now read by the tree of §4.6);
severity, severity level, low / medium / high / critical, "the most severe" → the row and its
reason, "the hardest to repair"; the six axes, `persistence` → the five facts of §4.2.
In documents written before the labels (2026-12-07): environment → service label where the service
has the word, else user label; default environment → none; env-scoped → label-scoped; environment
carrier → the level a service label sits on (§2.3); resource set → a label or list of named items a
mission holds (§4.7); future resources → a label held "now and later".
In documents written before the label rights (2026-12-13, draft): mission policy, accepted risks
of a mission → the rights of a label; trust level of a mission → of a label; the creator answers →
a validator of the account answers; unlabelled items → "no label", which grants nothing; rule
("never in the same mission") → removed, a rule now sorts resources into a label; named items →
none, a resource is reached through its label.

## 14. Pitfalls and guards

- **A branch or path name chosen by the agent**: a naming pattern bounds the entity, not the act; a
  file under `feature/*` never touches protection.
- Every other guard is a rule above: the fallback (§4.3), bulk markers (§2.1), resources without a
  service label (§6), left-out tools (§7.2), declared limits (§4bis).

## 15. What is checked mechanically

- **At catalog load** any finding stops the gateway, with its location: malformed fields; an id not
  `<service>.<name>`, duplicated or with a wildcard; a pattern that does not parse or names another
  service; a vector axis missing or out of scale; an invalid service label; a fallback breaking
  §4.3; a `presets` key; no macro-action, or macro-actions breaking §4.6 (a `narrative` that is not
  a string of at most 600 characters included).
- **In each plugin's tests**: every tool has a sample call yielding slices its own catalog matches;
  samples landing on the fallback are reported as a missing entry.
- **Across shipped plugins**: no catalog declares a limit the gateway does not enforce (§4bis).

## 16. Open points

- **Stateless scope caps**: whether narrowed or original arguments are fingerprinted, and how a
  capped call is refused when the plugin cannot narrow it.
- **A finer `tools/list`**: the risks of a tool depend on its arguments, so discovery cannot filter
  per tool.
- **Identifier characters**: a plugin may put in an identifier a character §3.1 does not accept (an
  email address); the slice matches and is audited but cannot be read back. The two should be one
  set.
