---
title: Gateway decision model — plugins, resource types, actions, parts, the decision
status: draft
---

# Gateway — decision model

> **Status:** draft: states the target
> ([the-ideal-model-is-the-reference-target](../decisions/the-ideal-model-is-the-reference-target.md)).
> One question: _which parts does a call have, and does the mission allow each of them?_ Who sorts,
> who reaches a mission and who answers is [vaubaan-gateway](./vaubaan-gateway.md). Section numbers
> are cited by code: keep them. The file keeps its name for the links that cite it.

## Vocabulary

Unnumbered: the sections below keep the numbers the code cites. The twelve words (user, plugin,
resource type, action, account, resource, label, rule, right, mission, token, request) and the plain
words (part, limit, period, ask, counter, bell, template) are defined in
[vaubaan-gateway](./vaubaan-gateway.md) §0; the words of the model as built and what they became are
there too, and in §13.

- **Account** — one service connected with a key; its resources form a tree from root
  ([vaubaan-gateway](./vaubaan-gateway.md) §0).
- **Resource** — a node of an account's tree, of one resource type (§2).
- **Label** — a set of resources of one type, carrying rights (§4.7).
- **Rule** — one line of a type's ordered list: what it matches goes to its label (§4.7).
- **Mission** — a set of labels from mixed accounts, with its own counters (§5).
- **Plugin** — describes one service: its tree, its actions, how a call splits into parts (§2, §7).
- **Service** — the third-party product a plugin describes.
- **Event** — one thing that happened to a mission: a call, allowed or refused, or an act on it.
- **Root** — the resource type that is the account itself: one resource per account (§2).
- **Rule field** — what a rule may test on a resource of a type, declared by the plugin: the name,
  typed fields, a field of the parent (§2.3).
- **Default rules** — the rules and labels a plugin ships, written at connection (§2.3).
- **Facts** — the five facts of an action (reversibility, blast, data, cost, visibility), each on a
  closed scale; the plugin author's method to sort an action into a row, never a score (§4.2).
- **Row** — one of four classes, from Harmless to Cannot be repaired, read from the facts by a
  decision tree; what a template writes and the lists of the interface are ordered by (§4.6).
- **Reason** — the branch of that tree which put an action in its row (§4.6).
- **Use case** — a classic task a plugin documents, run against its **demo data**, with the calls
  each run makes; where default limits come from (§4.6).
- **Rate ceiling** — how fast any account may call one action of a plugin, declared by the plugin to
  protect the service's API; never set by a user (§4bis).
- **Secret** — a named value a code host hands to the CI runs that may read it, a repository's or an
  organization's; written, never read back: a person or an agent sees its name, never its value
  (§7.2bis).
- **Variable** — a named value in clear that the same runs read, a repository's or an
  organization's; read and written like any setting (§7.2bis).

## 0. The idea — sorted resources, allowed actions

A plugin describes its service once: a tree of resource types, the actions on each type, and how a
call splits into parts. The users of an account sort its resources into labels and give each label
its rights. A mission picks labels.

- **Default deny.** A part passes only if its resource is in a label of the mission whose rights
  hold its action. A new resource is Unsorted, which carries no rights.
- **Plugins describe, the gateway decides.** A plugin knows its service and nothing about users,
  labels, missions or tokens (invariant 10).
- **Always an enumeration.** Rights are explicit actions on explicit labels. No wildcard, no
  "everything" sentinel, at any level.

## 1. The decision

- **Plugin** (per service): the tree of resource types (§2), the actions (§4), and
  `parts(call)`, the list of (resource, action) pairs a call touches (§3, §7).
- **Label rights** (per label of an account): `action → (limit, period, ask)`; the keys are the
  actions allowed on that label, all of its type. A mission holds labels, never rights.
- **Decision** (per call): (1) parts = the plugin's split; (2) for each part, its label, the one
  label of its type its resource is in now; (3) the four conditions of
  [vaubaan-gateway](./vaubaan-gateway.md) §3.1, in order: the label is not Unsorted and is in the
  mission, its rights hold the action, the mission's counter is under the limit, and the call is
  approved when the right asks; (4) execution with the account's key; (5) one audit record, allowed
  or refused (invariant 9).

Steps 1 to 3 read the call, the plugin's declaration, the account's rules and labels, the mission
and its counters only.

## 2. The resource tree

Before anything else, a plugin draws the shape of its service: a tree of resource types from
**root**, the account itself
([a-plugin-declares-its-resource-tree-from-root](../decisions/a-plugin-declares-its-resource-tree-from-root.md)).
Resources are its nodes; every action is pinned to one type; labels and rules work one type at a
time. Each service's tree is in its handbook ([services](../handbook/services/README.md)).

### 2.1 What a plugin says about each type

1. **Its name and its parent**, in the service's word: folder under drive, file under folder.
2. **The fields rules can test** (§2.3).
3. **How to find its resources**: the plugin lists them with the account's key, or, for a type whose
   resources are named by calls and never listed, how a call names one.
4. **Its actions**, each belonging to exactly one type (§4).

Three rules of the tree:

- **One root.** Each account has one root resource: the account itself. Its kind is the plugin's
  word for the root, its name what the service calls it.
- **One type, one parent.** Every resource has one type and, except the root, one parent.
- **Creation lives on the parent.** Creating a branch is a repository action; creating a record is a
  zone action. The new thing does not exist yet, so it cannot be judged.
- **The source of a copy is read.** A creation that copies an existing resource (a branch from
  another) reads it: the call is a part with the read action on that source too, the one the call
  names or the one the service would pick by default, never left to the service at the time of the
  call.

When one-versus-many changes what an act does, the plugin declares two actions (delete one object,
delete in bulk on its parent), never a count inside a part.

### 2.2 Examples

- **GitHub** — a key reaches one repository, so the repository is the root (read, change settings,
  create a branch), and the branch is under it (read, write, merge).
- **Google Drive** — drive is the root (search, create a top folder); folder under it (list, create a
  file); file under folder (read, write, share, delete).
- **Cloudflare DNS** — account is the root (list zones); zone under it (read settings, purge cache,
  create a record); record under zone (read, edit, delete).

### 2.3 Rule fields and default rules

- A type's **rule fields** are always the name, in the service's word (name, path, domain…), plus
  the typed fields the plugin reads from discovery or from the call (a repository's visibility, a
  branch's protection, a database platform's project kind, a payment platform's mode, a hosting
  platform's environment), plus fields of the parent type ("repository is shop and name is main").
  What the service itself marks — a hosting platform's production, a correspondent's domain — is a
  rule field, never a label and never a qualifier of an action.
- Where one resource holds parts that do not carry the same stakes (production beside staging in
  one project), the plugin makes the smaller one a type of its own, so that each lands in its own
  label and a rule on its field puts production apart.
- A plugin ships **default rules** for its common cases, written with its fields (GitHub: `main` or
  `release/*` → Protected, `feature-*` → Work); they are written when an account is connected, start
  with no rights, and are edited like any other; nothing links the account to them afterwards.
- Every screen of an account and a mission is derived from this declaration, checked when the
  plugin is built.

## 3. Parts

**A part is one resource and one action.** The plugin splits a call into its parts, the gateway
judges each, the audit records them. A user never writes one.

### 3.1 How a call is split

- A part names a resource of the account (by its reference in the service: `acme/web:main`) and an
  action declared on that resource's type.
- A call touching two things has two parts, and each is judged on its own.
- A part may name a resource the account does not know yet (a branch made since the last
  discovery, a correspondent): the gateway places it by the rules on the fields the call gives, and
  one no rule matches is Unsorted.
- A call that may touch resources the plugin cannot name (a wildcard, a set it cannot enumerate) is
  split **failing closed**: a part on every resource it could touch, or a part of the matching action
  on their parent.

### 3.2 Example

Ada's agent merges pull request 42 of `shop` into `main`: two parts, (`shop`, read) on the repository
and (`shop:main`, write) on the branch. The first lands in Whole repository, the second in
Protected.

### 3.3 Several parts on one label

Parts of one call on the same label and action count once against that label's limit for that
action, and are approved together (one request).

## 4. The actions

One action is something a call can do on one resource type, in the service's words, fine enough
that two acts of different consequences (a push and a force push, a draft and a send) are two
actions.

### 4.1 An action

- `id` — `<service>.<name>`; `label` shown to a person; `reason` — what makes it matter.
- `type` — the one resource type it acts on.
- `facts` (§4.2).
- `deprecated` and `replaced_by` (§4.5); a default limit (§4.6) and a rate ceiling (§4bis).

### 4.2 The five facts

Five axes, each a closed scale from mildest to hardest:

- `reversibility`: `reversible` · `costly` · `irreversible`
- `blast`: `single` · `env` · `account` · `bulk`
- `data`: `metadata` · `data` · `secret` · `pii`
- `cost`: `free` · `moderate` · `unbounded`
- `visibility`: `internal` · `team` · `public`

The facts are the **plugin author's method** for sorting an action into a **row** (§4.6), which a
template writes rights from, the interface orders lists by, and the headroom of a default limit
follows. They are never summed nor scored; no decision on a call reads them. A plugin declaring any
other axis does not load.

### 4.3 No catch-all

Every part names a declared action. There is no fallback action and no "Anything else": a call the
plugin cannot split into declared parts is refused by the plugin itself, as a gap of the plugin.

### 4.4 No qualification

An action is never qualified by a word of the service or of the users: a production deploy and a
preview deploy are one action, on two resources that land in two labels, whose rights differ. A
service's marks are rule fields (§2.3).

### 4.5 Versioning and deprecation

- A plugin's declaration changes by a reviewed change, with its version raised.
- **Adding** an action: it is in no right until a user grants it on a label; calls with a part of
  that action are refused `action-not-granted`.
- **Renaming or removing** an action id is forbidden. An action that must go is `deprecated`: it
  still splits, so labels allowing it keep working; a template skips it.

### 4.6 Rows, templates and default limits

What a user picks to fill a label's rights at once
([ADR](../decisions/macro-actions-and-trust-levels-prefill-the-policy.md), its template part).

- **Row**, read from the facts by a decision tree whose branches are read in order; the first that
  answers decides:

  | Row | Name                   | Reached when                                                                                   |
  | --- | ---------------------- | ---------------------------------------------------------------------------------------------- |
  | 4   | Cannot be repaired     | `reversibility: irreversible`                                                                  |
  | 3   | Repairable, at a price | `reversibility: costly`, or `cost: unbounded`                                                  |
  | 2   | Worth a look           | `data: secret` or `pii`, `blast: account` or `bulk`, `cost: moderate`, or `visibility: public` |
  | 1   | Harmless               | none of the above                                                                              |

  The **reason** of an action is the one branch that decided, in tree order: `irreversible`,
  `costly-to-undo`, `unbounded-cost`, `secret-data`, `personal-data`, `whole-account`, `in-bulk`,
  `moderate-cost`, `public`; none in row 1. The interface prints the row's name and, in quiet type,
  the reason; it orders lists by row, the hardest to repair first. No severity word exists.

- **Templates**, picked for a label or for one action on it, write rights from the row:

  | Row | Careful     | Trusting | Autonomous |
  | --- | ----------- | -------- | ---------- |
  | 1   | ask: no     | ask: no  | ask: no    |
  | 2   | ask: yes    | ask: no  | ask: no    |
  | 3   | ask: yes    | ask: yes | ask: no    |
  | 4   | not granted | ask: yes | ask: yes   |

  and set the limit to the action's default limit ×1, ×3, ×10, sized for a daily period. The result
  is the label's explicit rights, shown before they are saved and editable one by one. A template is
  never stored and nothing proposes to raise one.

- **An action a person answers for each time** may be declared **always asked** by its plugin
  (a write on a protected branch): every template writes it as Careful does, asked, at the default
  limit ×1, whatever its row. A user may still change the line by hand.

- **Default limits come from use cases.** A plugin documents a few classic use cases, run against
  its demo data, with the calls each run makes per action. An action's default limit is the volume
  of a busy, ordinary day of those use cases plus headroom, the headroom shrinking as the row rises:
  about twice the day for a harmless read, tight for an act that cannot be repaired. The plugin's
  documentation carries its tree, its demo data, its use cases with their volumes, and the limits
  derived from them. Until a plugin has replayed its use cases, its default limits stay the ones it
  ships today.
- A resource type may carry a **narrative**: two to four sentences in the service's words, at most
  600 characters, saying what an agent does there and why its actions are cut the way they are. It
  is shown on the plugin's public page and in the reference, reviewed like the rest of the
  declaration, and never read by the decision.

### 4.7 The account's labels, and what a mission holds

**Labels** ([ADR](../decisions/each-label-carries-its-rights-a-mission-picks-labels.md)).

- An account's users sort its resources, type by type, into **labels of one type** by an **ordered
  list of rules** per type: the first rule that matches a resource puts it in its label, later rules
  being ignored for it. A rule catches only resources of its label's type, whatever its conditions.
  Each resource shows the rule that caught it; a rule shadowed by earlier ones is flagged.
- **Unsorted**, built in on every type, holds every resource no rule matches and carries no rights.
  A rule may send what it matches to Unsorted, keeping it out of the later rules.
- **The root's default label** holds the account itself; it is a label like any other, with no
  rights until a user gives some, shown under the plugin's root word ("Whole repository",
  "team"). A root with no action reads "nothing reaches the ⟨root word⟩".
- **A label offers the actions of its type only.** A right on another type's action is refused at
  save.
- **Single-resource accounts.** Where the root is the only type (a mailbox, the person's own
  account on the gateway), every action is a root action and the default label holds everything.
- **Records outside every type.** A record the service keeps for the whole account (a contact base
  shared by every list) is acted on through root actions. Placing it in or out of a resource (adding
  a contact to a list) is an action of that resource.
- **New resources.** Discovery and the gateway's own creating calls apply the rules
  ([created-resources-join-the-mission](../decisions/created-resources-join-the-mission.md)): a
  created resource is placed as soon as its creating call returns, and one no rule matches is
  Unsorted.
- **A resource is created where the rules place it.** The creating action is decided on the
  parent's label. When the call carries the new resource's name, the gateway runs it through the
  rules before the call is sent: in a label the mission holds, the call goes ahead; in a label it
  does not hold, or Unsorted, the call is answered with a warning that the mission will lose reach of
  the resource once created, and resending it with an explicit confirmation flag creates it. The
  confirmation grants nothing. A name the service picks is placed by the rules after the call.
- **Placed at call time.** A part is judged on the label its resource is in when the call is made.
- **A label edited in place.** A user changes a rule's condition, its operator, a `!` or the order
  of the rules, or renames a label, without deleting anything: the label keeps its identity, so
  every mission holding it still holds it. Before saving, the screen shows which resources move into
  and out of each label and which missions that reaches; the change applies from the next call.
- **A label deleted** is taken out of the missions holding it, after a user confirmed with the list
  of those missions in front of them; its resources fall to Unsorted unless another rule catches
  them. Each mission changed gets a version, an edit by that user.

**What a mission holds.** A set of labels, from one or more accounts, and nothing else: no
resource, no right, no template. Unsorted is never offered.

- **The account of a call** comes before its labels when the mission holds labels of several
  accounts of the call's service: the account the agent names (`vaubaan_account`), else the one
  whose resources the parts name. A call naming neither, or resources of two accounts (or of an
  account other than the one named), is answered `account-ambiguous` before any part is judged: one
  call runs with one key, and the gateway never picks one for the agent.

## 4bis. Rate ceilings

- Volume is bounded by the label's limit per period, counted per mission (§1): the model's one
  limit.
- Speed is the plugin's: a plugin may declare, per action, a **rate ceiling** protecting the
  service's API, applied to every call of that action on an account whatever the mission. No user
  sets or raises it. A call over it is answered `rate-limited` with `retry_after_seconds`: not one of
  the four refusals, it raises no request, counts nothing against the limit and leaves its audit
  record. A call on a resource the mission does not reach is not judged against it: it reaches no
  service, and the ceiling would tell a listed resource from a value no account lists.
- Scope caps (narrowing a call's arguments) are not enforced, so shipped plugins declare none
  ([scope-caps-amplification-axis](../decisions/scope-caps-amplification-axis.md)).

## 5. What a mission carries

Its labels (§4.7). No part, action, right, limit, ask or template: the labels, their rules and their
rights are the account's users', outside the mission. Its counters are its own.

## 6. Rule fields at call time

A part's resource is placed by the rules of its type on its fields:

1. **Fields read from the call** where the plugin reads them there (an environment named in the
   call's path), whatever discovery gave.
2. **Otherwise the fields discovery gave** the resource.
3. **A field neither gives is unknown, and a rule it decides is undecidable**: a condition on it is
   neither true nor false, negated or not. An undecidable rule before the rule that would catch the
   resource leaves it in Unsorted (refused like any resource the mission does not reach, nothing
   written) until discovery lists it; listed, its rules place it with no one acting. In doubt, closed: never a
   label the resource may not belong to. A listed resource is read the same way: a field its row
   does not carry and its plugin does not declare is unknown too, and the refusal names the rule
   that cannot decide and the field it tests. A rule may test only a field its resources have
   (one of its type's fields, or its parent); any other is refused where the rule is written,
   the field named, and the label's page flags a stored one.
4. **A resource just created** is recorded at once with what the plugin reads from the answer, and
   where the answer is silent, with the value under which every rule on that field treats it as
   the strictest case (a new branch: `protected`), until the discovery that follows the call reads
   its facts. A refusal on it meanwhile says so ("just created, discovery in progress: retry in a
   few seconds") and raises no request.
5. **The warning before a creation** (`creation-outside-mission`, §4.7) reads the new name by the
   same rules, and stays silent when they are undecidable: it is a hint, it grants and blocks
   nothing, and the record of the new resource is judged strictly from the next call.

## 7. The plugin — splitting a call

- From the tool, the arguments and the account's resources, a plugin returns the call's parts or a
  refusal of its own (unknown or retired tool, arguments no part can be built from).
- Splitting is pure: no network, no credential, no state. It never sees labels, rights or missions.
- **A wrong split is a security hole**: splits are unit-tested tool by tool, and a plugin that
  cannot read what a call will do **fails closed**, returning every part the call could have.

### 7.1 Several parts per call

A call returns every part it has (a pull request and both branches); all are required.

### 7.2 Tools deliberately left out

1. **Free-form SQL that reads is read-only, guaranteed by the service**, not proven by the plugin.
   **Reading schemas the service manages** (auth users, secret vault, storage internals) is an
   action of its own, decided by what the SQL names; a query the plugin cannot read with
   confidence has it too. **Free-form SQL that writes** is a tool of its own, never the reading
   one, and records no migration
   ([ADR](../decisions/free-sql-writes-read-by-the-migration-reader.md)): like a migration, it is
   read statement by statement against an allow-list. Row writes alone take the bulk row write
   alone; every other statement takes the action a migration would give it; SQL the plugin cannot
   read takes every write action at once.

### 7.2bis Acting on CI

Starting a workflow (`workflow_dispatch`), re-running a run or its failed jobs, and cancelling a
run are exposed, each an action of its own. They run with the repository's secrets and can deploy,
so each is read **Repairable, at a price** at least (`reversibility: costly`, `data: secret`,
`blast: account`): Careful and Trusting write them asking first, Autonomous running freely. Each is
an action on a branch the mission must hold (§7.4): the ref given, or the default branch when
omitted, for a start; the run's branch for a re-run or a cancel. Approving or rejecting a run
waiting on an environment's review is an action of its own, **Repairable, at a price**: it acts on
the run's branch, like a re-run, one environment at a time, named in the part so the activity says
which; it goes ahead only when the service says the key's owner may review that environment (one of
its reviewers), and is refused otherwise, naming it. Creating deployments or their statuses is not
exposed: a deploy is a workflow started. A file write on a workflow definition stays an action of
its own.

What a run produced, its **artifacts**, is read like the files of its branch: listing a run's
artifacts and reading one (its files, the text of a file within a size the tool states; a binary or
larger file is named, not returned) are reads on the run's branch, which the mission must hold.
Deleting an artifact is an action of its own. GitHub keeps no copy, but a re-run makes the artifacts
again and GitHub expires them anyway, so it reads **Repairable, at a price**. A run id or an
artifact id names no branch: the caller declares the run's branch, the part names it, and the plugin
checks it against the run before anything is returned or deleted (§7.3).

The repository's **secrets and variables** are what every run reads. Listing the secrets' names
(the service returns no value) and reading the variables are reads on the repository. Setting a
secret, deleting one, writing a variable and deleting one are each an action of its own on the
repository: they change what every workflow runs with, on every branch, and the service keeps no
former value, so each reads **Repairable, at a price** (`reversibility: costly`). A secret's value
is sealed with the repository's public key before it leaves the gateway, and is in no answer,
refusal, activity entry, log or request a person reads; the argument fingerprint keeps it bound to
an approval like any argument (threat model A9). An environment's secrets and variables are not
exposed: reaching them takes a token permission that also changes the environment's protection
rules.

An **organization's** secrets and variables are served by a plugin of their own, whose account is
one organization
([ADR](../decisions/github-projects-is-its-own-plugin.md#amendment-2026-12-08-an-organizations-actions-secrets-and-variables)):
its types are the secret and the variable, known **by name**, never a value, sorted by rules on
their name; one created since the last discovery is placed by the rules. Listing the names and what
reads them, and reading the variables, are reads. Setting a secret, deleting one, writing a variable
and deleting one are each an action of its own, **Repairable, at a price**; the value is sealed with
the organization's public key, the same way. **Which repositories read** a secret or a variable, its
**reach**, is an action of its own: naming the repositories a secret reaches, and widening it to
every repository or every private one of the organization (those to come included), are two
actions, both **Repairable, at a price** (a repository that read a secret cannot un-read it); a
variable's reach is one action, **Worth a look**. A secret created with no reach given reaches no
repository and has no reach part; a repository is named `owner/name` and must belong to the
organization, checked before anything is sent. The key is a fine-grained token over the
organization: Secrets and Variables in read and write, and the repositories' metadata in read;
nothing else. An owner of the organization at the service may have to approve it before it works.

### 7.3 A resource placed by a filter

When the call itself does not say where an object lives (an id that names no parent), the plugin
proves, before anything leaves, that the object is under the resource its part names, and refuses
the call otherwise. **One exception, accepted on 2026-12-03:** Notion signed in as a person, where a
resource is a teamspace or Private and the service gives nothing to prove a page's teamspace. There
the call goes ahead only when the service's own answers place its pages in resources of the
mission's labels; that filter can be wrong for a while after a page moves (threat model A49,
[ADR](../decisions/notion-resource-is-a-teamspace-filtered-not-proven.md)). Another plugin admits a
filter only by an ADR of its own.

### 7.4 GitHub — one repository per account, labels of branches

A GitHub account is **one repository**, the root; its rules sort its **branches** into labels. A
branch is known by its repository and its name together (`acme/web:main`): two repositories each
have a `main`. An account that names no single repository is **not served**: discovery and every
call are refused with a sentence asking a user to reconnect it, never silently.

- **A call that names a branch, or defaults to one, has a part on that branch**: a write, a read of
  files or commits on it, a merge into it, its protection, a release cut from it. An omitted branch
  is the repository's **default branch**: a merge with no base, a release with no target, a file
  read with no ref. A revision is a branch name or a full commit id (a commit is repository-wide);
  any other spelling (a tag, a short id, `HEAD~2`) is refused for want of a branch to check.
- **A call that covers the whole repository has a part on the root**, judged on the label holding
  the repository ("Whole repository"); a call that also names branches (opening a pull request names
  its base and head) has a part on each. Repository-wide are: issues, pull requests (a pull
  request's base is where a change is proposed, it writes nothing there), workflows and their runs
  (not their artifacts: §7.2bis), deployments, their statuses and the environments, the secrets'
  names and the variables, read or written, releases listed or deleted, tags, branches listed, the
  start point a new branch is copied from, creating a branch, a fetch. A branch or ref given as a
  filter of such a listing narrows what is read; it is not a part.
- **A tag names a commit, never a branch**: pushing a tag over git is a root action, writing a tag; a
  release, which creates its tag, is a root action alone. Known limit: a tag pushed on a commit only
  a branch outside the mission carries publishes that commit under the tag.
- **An existing release follows the rule of the release it was**: editing it, publishing it,
  uploading a file to it or deleting one of its files is a root action; the branch it was cut from
  is not a part. Reading a release, by its tag or the latest, is repository-wide like listing them.
  Each act is an action of its own, **Repairable, at a price**: publishing a draft is kept apart from
  editing one, because it makes the release public, notifies, and runs what listens to a release
  published; deleting a file is repaired by uploading it again from its build.
- **A branch made since the last discovery** is placed by the account's rules (§3.1). Never on the
  account of the repository that hosts the gateway.
- **Branch protection is a rule field** of the branch, read from the service; the plugin's default
  rules may test it.
- **A write on a protected branch is an action of its own**, `protected-branch-write`, which the
  write on any other branch (`branch-write`) does not grant: a commit, a file, a merge into it, a
  push or a deletion with git. It is always asked (§4.6). A branch is protected when the service
  says so (its protection rules or rulesets), when it is the repository's default branch, or when
  the account does not list it: never by its name alone. A read of the protection that fails
  fails the discovery, so no branch turns unprotected for it.
- **A branch a push creates counts as protected until discovery lists it** (§6.4): the service
  cannot say whether a protection by pattern will hold it before it exists. The push starts that
  discovery; the first push of an empty repository is such a push. A branch the service already
  holds and the account does not list yet is never taken for a new one: its rules stay
  undecidable until discovery (§6.3).

### 7.5 Gmail — one mailbox, correspondents sorted by rules

A Gmail account is **one mailbox**, the root. What mail says to whom is decided by **who**: the
plugin declares a **correspondent** type under the mailbox, whose resources are named by calls and
never listed.

- **Users sort correspondents by rules** on the address and its domain (`*@myorg.com`), or by hand
  (`ceo@partner.example`); each correspondent lands in exactly one label, and one no rule matches is
  Unsorted. No correspondent is built in: the mailbox's own address is caught by a rule written
  when the account is connected (`name is <the account's address>` → `self`, with no rights,
  like any default label); when the address is unknown the rule is not written and the mailbox
  itself stays Unsorted. Automated senders are correspondents like any other: their address is
  spoofable, so no label is given them by their look.
- **Reading a thread from, drafting to and sending to** are actions on the correspondent; a search
  whose sender the call cannot pin to one correspondent has a part on every label of that type.
- **Several recipients**: one part per recipient; each must pass.
- A person's own Gmail labels and bulk reads are actions on the mailbox.

## 8. The decision

| Situation                                        | Answer                                                 |
| ------------------------------------------------ | ------------------------------------------------------ |
| The plugin refused the call                      | `call-declined`, with the plugin's reason              |
| The plugin returned no part                      | `call-declined`: a gap of the plugin                   |
| Over the plugin's rate ceiling                   | `rate-limited`, with `retry_after_seconds`; no request |
| A part's resource is not reached                 | Refused `label-not-in-mission`: "reach this resource"  |
| The account's root is not in the mission         | Refused `label-not-in-mission`: "add this label"       |
| A part's action is not in its label's rights     | Refused `action-not-granted`: "grant this action"      |
| A part's counter is at its limit                 | Refused `limit-reached`: "reset the counter"           |
| A part's right asks and the call is not approved | Refused `approval-required`: "approve this call"       |
| Every part passes                                | Allowed, counted, executed                             |

- **The four refusals** are named after the condition that failed, with no alias. A resource in a
  label the mission does not hold, in Unsorted, on an account the mission does not hold, or listed
  by no account is one condition, answered alike (spec §3.3 bis). Conditions are
  checked in this order over every part; the first that fails on any part names the refusal, and
  one request lists every part that failed it.
- **All or nothing**: no partial execution, no step-up, a call never modifies the mission.
- **Fail closed**: a decision stage that throws is an audited refusal whose reason names the stage
  and the error class, never the message.

## 9. Checking a label's rights, and a mission, before they are saved

**A label's rights**, checked when a user saves them: each line may be **unknown** (not an action of
the plugin), **of another type** (not an action of the label's type), **duplicate**, or **invalid**
(a limit or a period missing or not a positive whole number, a period out of range). Any finding
blocks the save, reported with its actions. Overlapping rules are not a finding: their order decides
(§4.7); a shadowed rule is flagged, not refused.

**A mission**, checked at creation and at each edit: each label must exist, not be Unsorted, and
belong to an account the user saving it is a user of; the mission carries no right, limit, ask or
template: one that does is refused.

## 10. Counting

An allowed call counts once per label and action its parts touch, on the mission's own counters
([vaubaan-gateway](./vaubaan-gateway.md) §3.2–§3.3); the check and the count are one operation, so
two calls racing for the last count give one allow and one refusal.

## 11. Refusals go up to a human

The agent cannot widen its mission nor a label; each of the four refusals raises at most one
request, answered by a user of the account ([vaubaan-gateway](./vaubaan-gateway.md) §3.3 bis–§3.6).

## 12. Audit

Fields of this model on every call record ([vaubaan-gateway](./vaubaan-gateway.md) §8): tool and
arguments hash (never the arguments); **the parts**, each with its resource, action and the label it
was placed in; **the rights read**, so the decision can be replayed; the decision with its code and
hint, or reason.

## 13. Reading older documents

The words of the model as built and what they became are in [vaubaan-gateway](./vaubaan-gateway.md)
§0 ("Words of the model as built"). For this document in particular: risk entry, `RiskId` and
macro-action → action; risk catalog → the plugin's actions; slice → part; plane, level, grant →
resource type; virtual leaf (`merge-into`) → an action (merge); vector → facts; fallback entry,
"Anything else" → gone (§4.3); label-scoped entry, service label, qualifying level → rule field
(§4.4); trust level → template; base budget → default limit; trust-raise proposal → gone;
`risk-not-accepted` → `action-not-granted`; `resource-not-in-mission`, then `resource-unsorted` →
`label-not-in-mission`; "sort this resource", "add this label" for a resource → "reach this
resource"; `budget-exhausted` → `limit-reached`. In decisions written before v5:
binding → resource; root or project-scoped token → mission; child token, delegation chain → none;
mint → issue; gates `allow` / `confirm` / `deny` → granted or not, then ask no / yes; tier → row;
severity → the row and its reason; environment → a rule field, or a resource type of its own.

## 14. Pitfalls and guards

- **A branch or path name chosen by the agent**: a naming pattern bounds the resource, not the
  action; a file under `feature/*` never touches protection.
- Every other guard is a rule above: no catch-all (§4.3), bulk as an action of its own (§2.1), a field
  not read never matches (§6), left-out tools (§7.2), rate ceilings (§4bis).

## 15. What is checked mechanically

- **When a plugin loads**, any finding stops it, with its location: a tree with no root, two, or a
  type without one parent; an action on no type or on two; an action id not `<service>.<name>`,
  duplicated or with a wildcard; a rule field or a default rule that does not fit its type; a fact
  missing or out of scale; a `narrative` that is not a string of at most 600 characters.
- **In each plugin's tests (the test kit)**: every tool has a sample call split into declared parts;
  the demo data and the use cases are present, each use case replayed on the demo data with its
  calls per action counted.
- **By the catalog's declaration check**: the same demo data and use cases, with their volumes and
  the default limits derived from them. Neither is checked when a gateway loads a plugin.

## 16. Open points

- **A rule on a parent's name** ("repository is shop and name is main"): offered and stored, but the
  placement does not read the parent yet, so such a rule is undecidable (§6) and what reaches it
  stays in Unsorted; the page and the refusal say so. To do: read the parent's name on a part and a
  listed row.

- **A finer `tools/list`**: the parts of a tool depend on its arguments, so discovery cannot filter
  per tool.
- **Identifier characters**: a plugin may put in a resource reference a character the audit cannot
  read back (an email address); the two should be one set.
