---
title: Porting a plugin to SDK 6
tracks:
  - packages/plugin-sdk/src/resource-types.ts
  - packages/plugin-sdk/src/actions.ts
  - packages/plugin-sdk/src/parts.ts
  - packages/plugin-sdk/src/demo.ts
  - packages/plugin-sdk/src/sdk6-declaration.ts
  - packages/plugin-sdk/src/testing/use-cases.ts
  - packages/plugin-sdk/src/testing/parts-coverage.ts
  - plugins/github/src/
  - plugins/ssh/src/
  - plugins/vaubaan/src/
  - apps/gateway/src/server/migration-0083/
  - plugins/_template/src/
  - packages/plugin-sdk/src/correspondents.ts
  - packages/plugin-sdk/src/testing/field-or-type.ts
last_reviewed: 2026-12-22
---

# Porting a plugin to SDK 6

How to move a 5.x plugin to the SDK 6 contract (ADR
[plugin-sdk-6-declares-resource-types-actions-and-parts](../decisions/plugin-sdk-6-declares-resource-types-actions-and-parts.md)).
The contract is in the ADR and in the types of `packages/plugin-sdk/src/{resource-types,actions,parts,demo}.ts`;
this page holds the order of the work, the choices that are not mechanical, and the traps.

Four plugins are the worked examples, smallest first: `plugins/_template` (an account holding
workspaces, one rule field, two default rules), `plugins/vaubaan` (everything on the root, one
host action), `plugins/ssh` (a root with no action, every part on the host), `plugins/github`
(the reference: a repository holding its branches, creations, a rule field read at discovery).

## Order of the work

1. **The tree** — `src/resource-types.ts`. One root, the account itself; its id is free
   (`repository`, `login`, `account`), the host finds it with `rootTypeOf`. One type per thing
   a person would sort by hand. An old `level` usually becomes a type; an old qualifying label
   (`qualified_by`, an environment) becomes a **rule field** of the type, never a type of its
   own unless the service names it as a thing.
2. **The actions** — `src/actions.yaml`, by hand: the same ids as the 5.x catalog, each on the
   type its level maps to, with its five facts. The plugins of this repository were started by
   `vaubaan-plugin port-actions`, which went at step 17b with their porting tables. The default
   limits are set from the use cases (step 5).
3. **The parts** — `src/parts.ts`: `parts(tool, args, resources, account?)` and `toolActions`.
   Read the arguments with the plugin's existing reader (the one `execute` sends from), never a
   second parser. Wire both into `definePlugin`, plus `hostActions` for an action no tool
   carries.
4. **The samples** — `src/examples.ts` stays the samples' home. `definePlugin` splits every sample
   that is not `expectDenied` and fails on a part outside the declaration;
   `assertPartsCoverage` fails until every action of every tool is reached by a sample of that tool.
5. **Demo data and use cases** — `src/demo.ts`, default export `definePluginDemo({...})`.
   Invented names (no real person, company or customer data), the service's words, a busy day an
   agent really has (a coding agent reads a dozen files around a bug: write the dozen calls).
   `assertUseCases(plugin, demo)` replays them and returns the volumes per action. A discovery
   fact the plugin reads to choose an action (a calendar's internal domains) goes in the demo
   resource's `metadata`, which `demoResources` hands to `parts` as discovery would. An
   account setting or form field the split reads goes in the demo's `account`
   (`{ fields, settings }`), handed to `parts` on every call; a sample gives its own with its
   `fields` and `settings`.
   Then set each reached action's `default_limit` to its `suggestedLimit` (see _Default limits_).
6. **The test** — `tests/unit/sdk6.test.ts`: coverage, each reached action's default limit equal
   to its `suggestedLimit`, one value per resource of
   each field (`assertFieldsDescribeResources`: a field the calls give one resource two values
   of, like a Vercel project's `environment`, names a child and should be a type, spec §2.3),
   and the few splits a reviewer will ask about (see `plugins/github/tests/unit/sdk6.test.ts`), and
   `assertDeclinesTellNothing` (see _What a refusal of parts() says_).
7. **Discovery** — list the root first, then give each resource its `type`, `parent` and the
   `fields` the rules read (see _The root_).
8. **The version** — the plugin's major goes up (`package.json` and `definePlugin`'s `version`),
   as at the SDK 3, 4 and 5 switches.

**The 5.x members are gone in 6.0.0.** `ServicePlugin` has no `classify`, `catalog`, `paths`,
`dataModel` nor `resourceCreatingTools`, and `Resource` no `env`; `resourceTypes`, `actions`,
`toolActions` and `parts` are required (`SDK 6: declare …` at `definePlugin`). A gateway refuses
a build that declares no resource types as built before labels (cause `before-labels`, replaced
from the catalog at the start, [plugin-loading](plugin-loading.md)), and an archive without
`actions.yaml`. Before that, step 17a removed the 5.x decision path (a plugin without `parts`
had every call declined with one fixed reason, and is now refused at `definePlugin`). Step 17b removed the plugins'
`porting/` folders, `vaubaan-plugin port-actions` and the kit's porting checks
(`assertPortingTable`, `assertZoneLabels`, `assertQualifiers`): the tables live on only in
migration 0083's frozen inputs (`apps/gateway/migrations/inputs/0083/inputs.json`), and the
sections below that describe them (_Correspondents_, _Rights of merged ids_, _Qualified rights_,
_Stored types_) say what that copy holds. Each plugin's own files for the 5.x members
(its `risk-catalog.yaml`, its classifier) are read by no member of the contract and leave with
its port. The gateway's catalog bridge (`accounts/actions-catalog.ts`, a
`RiskCatalog` built from the SDK 6 actions for the rights, trust levels and `/reference`) stays:
it is internal, outside the published contract, built from SDK 6 data only (Refacto,
2026-12-22). Every plugin of the repository was ported before the switch to 6.0.0, so no list
keeps an unported plugin out of the build.

## The root

- Discovery lists the root resource: its type is the root type, its ref the id the service gives
  the account (a workspace gid, a Google address, a repository's `owner/repo`), or
  `ACCOUNT_ROOT_REF` (`'account'`) when the service gives none (a key that spans several
  organizations). A ref is unique within its account only.
- Every other resource carries `parent`, the ref of its parent: the root or a type in between.
  The host stores it.
- Every resource names its `type`, one the plugin declares, even on a plugin with one type: the
  gateway leaves out, with a warning, a resource discovery or a creating call's answer lists
  without one (it reads `type`, never the 5.x `level`). `assertPartsCoverage` names, in the kit,
  each sample resource without a declared type; never at load, where a host refuses nothing new.
  A creating tool's `created.test.ts` asserts the type of what `createdResources` reads (the
  samples carry no answer).
- `parts` takes the root's ref from its `resources` with `rootResourceOf(resources, types)`,
  never from a constant of the module or a metadata, and answers `{ declined: ROOT_UNKNOWN }`
  when it is missing. A plugin never reads data from its root's ref unless discovery lists the
  root with the id the service gives it; a constant ref (`ACCOUNT_ROOT_REF`) carries nothing to
  read (railway, cloudflare-dns and fly keep theirs until 5.x is removed). A form field (github's `repository`) may check that a call targets the
  account; the part still names the root resource's ref.
- `parts` never takes a resource the call does not name: no "the one resource" default (one
  host, one workspace). A call that leaves it out is declined (see _What a refusal of parts()
  says_). The root is not such a default: it is the account, read by `rootResourceOf`.
- The demo data lists the root first and gives every other resource its `parent`.
- `execute` gets the account's root in `ctx.root` (`rootResourceOf` over what discovery
  listed; `null` when it is missing or ambiguous), whether or not the mission picks the root
  label (Refacto, 2026-12-21). It is there to read only: `execute` may read its ref or its
  metadata to resolve where a call goes (a calendar home, a mailbox), never act on it. What
  the mission reaches stays `ctx.resources`; the root carries no right there, its actions were
  decided by `parts`, so a call that acts on the root is refused before `execute` unless the
  mission picks the root label. A plugin that reads a call again in `execute` reads it against
  `resourcesWithRoot(ctx)`: `ctx.resources` plus the root when the mission leaves it out
  (Google Calendar's `primary`, Outlook's `default` and its mailbox). The field is required: a test builds its context with the kit's
  `executeContextOf(plugin, { … })`, which reads the root among the resources it
  is given as the host does, and the identifiers kit adds it to its `context` option itself.

## What a refusal of parts() says

`parts` receives every resource the account lists, the mission's and the others (the host needs
them all to place a part, risk model §3.1). So what it answers must not depend on the others
(Refacto, 2026-12-20, after lot 8d found Upstash naming databases outside the mission):

- **A refusal names no resource and counts none.** No "Projects of this mission: web (prj_1),
  …", no "the mission touches 3 projects", no "2 zones are named example.com". It repeats only
  what the agent gave and points to the plugin's list tool, which answers within the mission:
  `<arg>: argument missing; name one with <arg>. <list tool> lists the ones you can name.` and
  `<arg>: '<value given>' is not a known <type>; name one with <arg>. <list tool> lists …`.
- **A value that names no resource of the account is declined with `unknownResource(type, value)`**
  (P852, option B, the owner, 2026-12-21). The gateway answers it as it answers a resource the
  account lists outside the mission: `label-not-in-mission`, a hint that names neither the type
  nor the ref, and neither the ref nor the label in the refusal, so the agent cannot tell a
  resource that exists elsewhere from one that exists nowhere. Write nothing in the decline the
  gateway could pass on: it does not reach the agent. Any other decline (an argument missing, a
  malformed value, a guard) keeps its own text and never names a resource. The kit requires the
  helper wherever a decline says a value is not a known resource.
- **A name resolves among the mission's resources first** (SDK 6.1, P923, threat model A51). A
  value looked up by ref may find any resource the account lists; a value looked up by name goes
  through `resourceByName(candidates, account, matches, { type, argument, value })`, which reads
  the refs `account.reached` names first. One there: that resource. Several there: the helper's
  denial names their refs, the mission's alone, and asks for one by its ref. None there: the one
  resource outside the mission that bears the name, whose part the gateway refuses word for word
  as a value no resource bears while its reach request names it to the person; none or several
  outside: `undefined`, which the plugin declines with `unknownResource`. A value that is neither
  a ref nor found goes to `unknownResource` too when `givenName(value)` reads it (printable, at
  most `GIVEN_NAME_MAX` = 256 characters), and stays a malformed-argument denial otherwise, so
  malformed never tells a name outside the mission from a value nowhere. `execute` calls the same
  resolver without `account`: its resources are the mission's. The kit's
  `assertNamesStayInMission` adds resources outside the mission beside each sample's: twins of
  its resources (the split or refusal must not change), and one then two bearers of a value it
  declines as unknown (two: the same refusal; one: the same refusal, or a split onto that
  resource alone).
- **A refusal states no fact of a resource either, not only no name** (Refacto, 2026-12-21, after
  lot 8c found Meta Ads giving an ad account's ceiling). A resource the agent names may be outside
  the mission: no ceiling, currency or setting of it, nor whether one is set, goes into a refusal.
  The agent's own value may be repeated. Cases a fact would tell apart share one text: Meta Ads
  answers an amount above the ceiling, an empty ceiling and an unknown currency with the same
  sentence (`plugins/meta-ads/src/call.ts`, `withinCeiling`).
- **A resource the call leaves out is never deduced.** Not the account's only project, host or
  zone: that one may be outside the mission, and the refusal that follows would name a ref the
  agent never gave. One criterion decides whether an argument may be left out:
  1. the resource is the account's **root type** (github-projects' project, a company file one
     key opens): the part targets the root, and the call needs no argument;
  2. otherwise (a type below the root, of which an account could hold several: an ssh host, a
     Vercel project), the argument is **required**, and a call without it is declined as
     missing, even when the account holds one.

  In both cases the root's ref never comes from a search for "the only resource of this type"
  in the account's list: it comes from the root itself, a constant (Context7's `index`,
  `ACCOUNT_ROOT_REF`) or the account's declared root (`rootResourceOf(resources, types)`, which
  answers nothing when two resources carry the root type: never the first). A
  child named by the call (an environment) may give its parent.

- **From the root, yes; from the list, no** (Refacto, 2026-12-21). What the rule forbids is a
  resource deduced from the account's list. A resource drawn from the account's declared root
  is allowed: a child the root has exactly one of by construction (Outlook's mailbox, `/me`)
  follows from a fact discovery writes on the root (its address, `metadata.account_email`),
  never from "the only mailbox" of the list; a root discovered before it carried the fact
  declines as argument missing, naming nothing. A service's alias the agent gives (Google
  Calendar's `primary`, Outlook's `default`) resolves the same way, from the root (the root's
  address, a `default_calendar` the root carries), never by searching the other resources'
  facts, and a refusal never says what the alias stands for. Left out, the argument stays
  required: an alias is a word the agent writes, never an implicit default (handbooks
  google-calendar and outlook).

- **The kit checks it.** `assertDeclinesTellNothing(plugin)` in `tests/unit/sdk6.test.ts` runs
  every sample, `expectDenied` ones included, and each again with an argument that names one of
  its resources left out. Beside the sample's resources it adds decoys, clones of them with a
  unique ref and name (and the facts naming a resource made unique), one per type below the root:
  a refusal must read the same with them, never name one, and on an account of the root and the
  decoys alone a call that leaves its resource out must neither land on a decoy nor name it.
  Then it gives every fact of the sample's resources (fields and metadata, the named resource's
  included) another value of the same kind: a refusal must read the same, and carry none of
  them. A check that changes no fact proves nothing, so a plugin none of whose declined samples
  carries a fact fails, unless it passes `{ noFacts: '<reason>' }`: its resources hold no fact
  a refusal could tell (GitHub Projects' one project), said in the reason. Give the declined samples the
  facts the real resources carry (a Vercel project's production branch, an Axonaut company's
  currency) before reaching for the exemption.

- **A call 5.x let through and the split declines is said where it is read**: in the tool's
  description (what is declined and what to do instead), in the CHANGELOG entry of the plugin's
  new major, and with a test of the exact refusal. GitHub 8.0.0 declines a pull request from a
  fork's branch (`owner:branch` names no branch of the repository, `create_pull_request`); 7.x
  opened it.

## Default limits

Risk model §4.6, the rule for every port: an action's default limit is the busy day of its use
cases times the headroom of its row (×2, ×1.5, ×1.25, ×1 for rows 1 to 4), rounded up to a round
number (1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, …). The kit computes
it: `defaultLimitFrom(busyDay, row)`, and each `ActionVolume` carries its `row` and
`suggestedLimit`. An action no use case reaches keeps the limit it was ported with (its 5.x quota per day). The rule
is only as good as the use cases: a busy day too small gives limits an agent hits by noon.

## Correspondents

The people a call names (a mail's recipients and sender, an event's guests, a send's
recipients) are resources of a type built by `correspondentType({ parent })`: named by calls,
never listed, its name the address, `domain` a rule field, no default rule. It carries
`correspondent: true`, the mark the account page's Correspondents section reads, one part of
the section per marked type (Outlook: the people of the mailbox, the attendees of the
calendars). A plugin has at most one such type under a given parent, never its root
(`resourceTypeIssues`). Users sort them by
rules on `domain` or on the address; an address no rule matches is Unsorted and carries no
rights. When lists of the parent decide who it may reach and the parent is not the root (a
sending domain, one of several mailboxes), make the type `underParent` and pass the parent's
ref to `correspondentParts`: the same address under two parents is two resources, and a rule
names the parent. `correspondentParts(type, action, values)` gives one part per distinct address with
its domain, and declines a call with a value that is no address. A call that cannot name its
people has a part of its own action on the parent instead (`read-any-sender` on the mailbox).
The host counts a call once per label and action, never once per address (spec §10), and sets
no cap on parts per call (P786): a batch send also has a part of a bulk action on the parent
(§2.1).

No correspondent is built in (P783, spec §7.5). The account's own address is caught by a
default rule whose value is the account's: `{ label: 'self', operator: 'and', when: [{ field:
'name', from: { metadata: 'account_email' } }] }` on the correspondent or attendee type, with
discovery putting `account_email` in the parent's metadata. Without that value the rule is not
written and the mailbox itself stays Unsorted. Parts name oneself by the address, like anyone;
no resource is called `self`. `automated` is gone: its 5.x risks `tombe`.

A 5.x zone list (internal domains, allowlist, the account's own address) becomes a label of
that type (`internal`, `allowlist`, `self`: label names follow a user label's grammar,
lowercase): the plugin wrote
`porting/zone-labels.yaml` beside its porting table, now the `zones` of its entry in migration
0083's frozen inputs (per label, the type, where the list is (`metadata`
of the parent resource or an account `setting`), its key (a string is a list of one entry:
`account_email` gives `self` its one rule `name is <address>`, from the `*-zone-self` ids), the rule field each entry fills, and
the action of the type the rights go to, the 5.x zone risks whose rights it takes). One entry
per list and per action; entries naming the same label add up. The former ids go to that
action directly; the porting table says what becomes of the old right on the label that held
it (the mailbox's, the sending domain's): `tombe`, or an action of the parent type.
Until step 17b, `assertZoneLabels(dir, plugin)` checked it against the types, the actions, the
porting table and the 5.x catalog. An external zone has no label:
its risks `tombe` in the porting table, and so does a zone whose members no list names (5.x
`automated`): mapping it into another label would hand that label rights it never held.

SDK 6 has no `paths` (6.0.0): a ported plugin's correspondents are a resource type, never `account_labels`, and the host
reads no account label for its accounts. On an SDK 6 account the Correspondents section goes
through the sorting (`correspondents-sorted.ts`, step 9 of lot 7): its labels are the sorting
labels at the marked type, `named_by` is the missions that pick each one, and a label a mission
picks is renamed freely (it keeps its id and its picks) but not deleted from the section
(`LabelHeldError`; the Labels page can confirm). The 5.x path (`named_by` from the lines'
qualified ids `gmail[<label>].*`, `refuseWhileNamed`) serves only 5.x accounts and leaves with
5.x. Tests: `correspondents-sorted-route.test.ts` on a test plugin and Resend;
`correspondents-route.test.ts` keeps the 5.x cases until Gmail's port.

The sorting reads an SDK 6 plugin's labels from its types alone (`labelPathsOf`, lot 7 W3 (c)):
nothing of its `paths`. A type's `example` is the pattern the label editor shows; a port copies
the 5.x `userLabels` example word for word onto the type that took that level (after a rename),
and invents none where `paths` had none. The 5.x `ruleFields` are not carried: the sorting reads
the types' `fields`, so Railway's `environment` becomes free text (5.x closed it to
`production`/`staging`); Gmail's labels hold its correspondents, so its name field reads
`address`. Both are pinned in `level-scope.test.ts` (`DIFFERENCES`), awaiting the owner.

## Choices that are not mechanical

- **One action, whatever the name.** A 5.x risk that told resources apart by name patterns
  (`feature-branch-write` vs `merge-protected`) merges into one action; the default rules sort
  the names into labels instead. The merge goes in the porting table.
- **A creation lives on the parent.** A call that makes a resource has its part on the parent
  (`branch-create` on the repository) and returns `creates: { type, parent, name }`, read from the
  same arguments. Its tool goes in `creatingTools`, which replaces `resourceCreatingTools` (gone
  from the contract in 6.0.0), with `createdResources` reading what the
  answer made. A `creates` from a tool not listed is a plugin error: `definePlugin` refuses the
  sample, the host answers `call-declined`. `creates` names what the call names; when the
  service picks the name (a Fly app id), leave `creates` out and keep the tool in
  `creatingTools` for `createdResources`. The host warns before a `creates` whose name lands
  outside the mission (`creation-outside-mission`); `tools/list` offers `vaubaan_confirm_create`
  on every creating tool.
- **No catch-all.** The fallback risk is dropped. A call the plugin cannot split returns
  `{ declined }`; a call it reads but splits into nothing makes the host answer `call-declined`.
- **Fail closed on the parent.** A call that may touch resources the plugin cannot name (a
  thread whose sender is unknown before it is read, a search with no single `from:`) has a part
  of an action of its own on their parent (`gmail.read-any-sender` on the mailbox), never a part
  on an invented resource (spec §3.1).
- **No "any".** A 5.x slice wrote an identifier it could not carry as `*`. A part carries the
  name as the service spells it; the host compares it exactly.
- **The rate.** `rate_ceiling` is the service's speed, never a user's right (D2); it answers
  `rate-limited`. The default limit is what a busy day of the use cases stays under.
- **Default rules** name only declared fields and closed values; `definePlugin` fails otherwise.
  Default labels start with no rights.

## Rights of merged ids

Decided (P780, option C): the SDK 6 contract has no field for old ids. Each ported plugin
delivered its **porting table**, `porting/action-ids.yaml` beside `src/` until step 17b, now
frozen in migration 0083's inputs (`formerIds`, `mostPermissive`, `grantWith`); no archive
carried it, no gateway reads it.

- It lists every SDK 5 risk id that is no SDK 6 action id any more, with the action that takes
  its place, or `tombe` when its rights drop (the fallback `<service>.uncategorized-write`, a risk
  with no successor). An id kept as is is not listed: keep ids wherever the action is the same.
- It lists base ids only. A qualified id a store holds (`stripe[live].charge-create`) takes the
  action of its base id (`stripe.charge-create`), but only on the label its qualifier names in
  its qualifiers (`porting/qualifiers.yaml` until step 17b, _Qualified rights_ below); the qualifier is never part of an
  action id.
- Until step 17b, `assertPortingTable(new URL('../../', import.meta.url), plugin)` in the plugin's sdk6 test failed
  on a key that is still an action, a value that is neither an action nor `tombe`, an id of
  another service, and, while the plugin carries its 5.x catalog, an old risk id neither kept
  nor listed.

Once lot 8 is done, lot 7 writes **one SQL migration** of the release (numbered in the commit that creates it, after 0082, the reach sort) that
assembles every plugin's table. The switch to 6.0.0 (`SDK_VERSION` and `SDK_CONTRACT_SINCE` at
6.0.0: `sdkBuildRange` gives `^6` alone and the loader refuses every 5.x build, which the start
replaces from the catalog or sets aside; the 5.x code itself goes at step 17) waits for these
conditions, both met on 2026-12-21:

- every plugin of the repository declares SDK 6 and passes its porting table;
- the Correspondents section on the sorting for SDK 6 accounts (Correspondents above), done
  with step 9 of lot 7.

The migration:

- each right on an old id moves to its new id; a right on a `tombe` id drops;
- a right held through the 5.x `unlabelled` label drops: Unsorted carries no rights;
- when one label ends with several rights on the same new id, it keeps the strictest: `ask`
  when any of them asked, the smallest limit, and no right when one of the old ids held none
  (merging never widens);
- each zone label (`zones` in the frozen inputs) is created on every account with one rule per entry
  of its list (a string is a list of one entry; two entries naming one label add up) and the
  rights of its former zone risks, the strictest when several meet;
- a zone list is read on each parent resource of the label's type; the label is written only
  when the account has one parent or all its parents carry the same list, otherwise its rights
  drop and the dry-run report names the account. A mission picks it only when each label of the
  parent type it picks with a right held one of the zone's rights. Both rules hold while the
  placement reads no rule on a parent (risk model §16); relax them the day it does (Refacto,
  2026-12-22);
- a label the migration writes under a name the account already has stops the migration, the
  report naming the account and the name, nothing else (Refacto, 2026-12-22);
- an entry on a public webmail domain (`gmail.com`, `outlook.com`…: the list of migration
  `0051_gmail_correspondent_labels`) never becomes a whole-domain rule (`domain` is
  `gmail.com`): the dry-run report names the account for sorting by hand (operator decision
  P787); an address on such a domain stays an address rule;
- a mission gets such a label only when that opens nothing the 5.x refused it (a mission that
  held the internal zone on one mailbox and the allowlist on another); otherwise the label is
  left out and the dry-run report names the mission, for a person to complete;
- each 5.x correspondent label (`account_labels` of a qualifying level, with its patterns and
  its hand-written addresses) becomes a sorting label of the correspondent type, with one rule
  per pattern or address, and takes the rights its qualified ids held (`gmail[<label>].send-to`
  to `gmail.send-to` on that label); a mission whose lines named it picks it. It never widens:
  a pattern the gateway reads more broadly than the plugin did (a 5.x pattern on an address
  part the rule field does not have) is not converted and the dry-run report names it; a label
  no mission line named carries no rights; a right a mission held only on `unlabelled` drops
  (Unsorted carries none). This closes the two `named_by` gaps above for migrated data: the
  missions that named a label now pick it;
- service labels become resource fields (`fields_json`) of the type the plugin declares (stripe:
  `mode` from the label `live` or `test`; supabase: `type` is `preview` in the label `preview`,
  `main` otherwise, what its 5.x `ruleFields` read, so no project changes label), and
  `account_labels`/`account_label_items` rows of SDK 6 plugins are deleted once converted;
- a right a 5.x label holds outside its level drops, since an SDK 6 label offers the actions of
  its type only (risk model §4.7). Most never let a call pass (an action its level does not
  decide, written by "open this label" before it was bounded, or by the labels migration;
  `out-of-level-rights.test.ts` proved it on R2, and went with the 5.x path at step 17a). One kind
  did: an action whose SDK 6 type is below the 5.x grant level that decided it — Vercel's
  `deploy` and `env-var-write`, decided on the project in 5.x, on the environment now (first dry
  run, 2026-12-22). They drop too: Renaud accepted the loss (P916), the owners give them again
  on an environment label, as R3's release notes say (gateway-release-and-migration, "R3: what
  owners give again after the update"). The dry-run report counts both per plugin, and those
  that served per mission and account;
- a qualified right held on a narrower label than the root drops too (_Qualified rights_), but
  for one case that widens nothing; the dry-run report counts them per plugin, and those that
  served per mission and account;
- an id a plugin dropped from its 5.x record before alpha.54 while stored rights still held it
  (`notion.block-delete`, `block-update`, `content-append`, `entry-update`, `root-trash`, dropped by
  Notion 0.3.0; `vercel.toolbar-write`, by Vercel 5.0.0) is in the frozen table as tombe: no tool
  reached it since, so a rename would widen. The first dry run stopped on them as unknown ids; the
  57 release tags' records hold no other (2026-12-22);
- each stored type moves to its SDK 6 type (_Stored types_ below) before any right is read;
- it stops on an id no table and no action knows, on a stored type no table and no type knows,
  and on a right it cannot place in one of the cases above (never in silence), and ships its
  dry-run report.

Its tests include: a correspondent label converted gives no mission a right on an address the
5.x refused it (same label, same addresses, same actions; a pattern not convertible stays out),
and a label no line named gets no right.

Two exceptions to "the strictest", each only for the actions a table names, never the default (a third, GitHub's, follows the table below).
Both are safe for one reason: a call is allowed only when each of its parts is, so an action
every call reaches beside a partner never decides alone; the partner's right, kept strictest,
does. Until step 17b, `assertPortingTable(dir, plugin, demo)` failed on any sample or use-case call that
reaches such an action without one of its partners: a call with no named recipient (a
campaign to a segment) needs its own action, strictest. Since the tables went (step 17b), the
guardian of 0083's merges is the gateway's `migration-0083/merged-pairs.test.ts`: it reads the
pairs from the frozen copy (`migrations/inputs/0083/inputs.json`) and fails, naming the plugin
and the action, on any sample of a plugin of the repository that reaches one without a partner.

- `most_permissive: { brevo.send-from: [brevo.send-to] }`: several old zone rights merging on
  one sending domain's label give `send-from` their most permissive, since denying it would
  stop every send while `send-to` keeps each zone's own ask and limit.
- `grant_with: { brevo.campaign-from: [brevo.campaign-draft, brevo.campaign-send] }`: an action
  no old id reaches is given, at the most permissive of those rights, to the labels of its type
  a mission held beside one of them; only domains the mission already held open, narrower than
  5.x. Only for an action with no old id.

Lot 7's tables, as the pattern:

| Plugin  | Old id                        | New id                |
| ------- | ----------------------------- | --------------------- |
| github  | `github.feature-branch-write` | `github.branch-write` |
| github  | `github.merge-protected`      | `github.branch-write` |
| github  | `github.uncategorized-write`  | tombe                 |
| ssh     | `ssh.uncategorized-write`     | tombe                 |
| vaubaan | `vaubaan.uncategorized-write` | tombe                 |

The GitHub pair is the third exception to "the strictest" (P934, Refacto 2026-12-23, for R3):
a label holding `github.feature-branch-write` keeps `github.branch-write` with its values, even
without `github.merge-protected`, when nothing it holds can be a protected branch. "Protected" is
the union of the names 5.x's classifier protected in silence (`main`, `master`, `prod`,
`production`, `release-` plus a character: `risk-catalog.yaml:211-222` at 093ec8128), `release/`
plus a character (the SDK 6 default rule) and a branch GitHub protects. 0083 reads it on the
label's own rules (since 0078, its hand-placed items are rules too), on the safe side:

- a `name` condition, not negated, rules out a protected branch when none of its globs could
  match a protected name (case aside) nor a listed branch whose `protection` is `protected`;
  `protection = unprotected` rules out GitHub protection; any other condition rules out
  nothing, and the order of rules is not read;
- an `and` rule is safe when its conditions rule out both; an `or` rule when each of them does;
  a label is safe when it has rules and each is safe. Otherwise it gets no branch-write (fate
  `protected-content`), and the dry-run report names it by id with the rule at fault, and each
  mission that picks it;
- a label holding both ids gets `branch-write`, the strictest; one holding only `merge-protected`
  gets none. A label given `branch-write` whose rules may take a name outside the 5.x feature
  names (`feature/*`, `feat/*`, `fix/*`, `chore/*`, `bug/*`, `docs/*`, `refactor/*`), which 5.x
  put under `github.uncategorized-write`, is named in the report too;
- a 5.x store holds no branch's GitHub protection (5.x discovery wrote only `repository` and
  `default`), so a `feat/x` protected at GitHub after the migration is written by a Work label
  until the target, the proposed intent "Keep protected branches behind their own action".

Tests: `tests/integration/store/rights-to-sdk6-migration.test.ts` ("github branch-write") and
`migration-0083-dry-run-report.test.ts`.

`github.branch-create` is new: no old id reaches it, so no right moves to it. The template has
no table: no gateway holds rights on it, and a plugin `init` makes has no old ids.

## Qualified rights

A 5.x service label qualified risks: `vercel[prod].deploy` held a right on production deploys
only, `stripe[live].charge-create` on live charges only. Stores hold such ids. Their qualifier
becomes a type or a rule field (_Order of the work_, step 1), and the porting table maps the
base id only, so each plugin whose 5.x catalog qualifies a risk (`acceptable_in_envs`: today
`stripe` with `test`, `live` and `vercel` with `prod`, `preview`, `development`) delivered
`porting/qualifiers.yaml` beside the table (Refacto, 2026-12-20), frozen in migration 0083's
inputs since step 17b. No archive carried it, no gateway reads it; the one migration of the
release does.

```yaml
service: vercel
qualifiers:
  - qualifier: prod # the word between brackets in a 5.x id: vercel[prod].deploy
    label: production # the label the migration writes on each account
    type: environment # the type of the resources the label holds
    name: production # its one rule: name is production
  - qualifier: preview
    label: preview
    type: environment
    name: preview
  - qualifier: development
    label: development
    type: environment
    name: development
```

A qualifier that becomes a rule field gives `field` and `value` in place of `name`: for
`stripe`, `{ qualifier: live, label: live, type: <the type its port reads the mode on>,
field: mode, value: live }`, the field declared on that type. Each entry gives one rule,
`<name|field> is <value>`, exact (no `*`).

- **The 5.x record left the contract.** 6.0.0 reads no catalog: a plugin's
  `src/risk-catalog.yaml`, with its `acceptable_in_envs` and `vector_overrides`, is no member of
  `ServicePlugin`, and the record of the qualifiers stores held is migration 0083's frozen inputs.
  Remove the YAML with the rest of the plugin's 5.x files.
- **No silent fallback.** Until step 17b, `assertQualifiers(new URL('../../', import.meta.url), plugin)` in the
  plugin's sdk6 test read `src/risk-catalog.yaml`, not the built catalog, and failed on a
  qualifier of it (or of `paths.serviceLabels`, before it goes) with no entry, on an entry for a
  word the catalog does not qualify, on a type the plugin does not declare, on a field the type
  does not declare, and on an entry giving both or neither of `name` and `field`/`value`. A
  plugin that qualifies nothing has no file.
- **The migration** (lot 7, after lot 8): a right on `<service>[<q>].<id>` goes to the porting
  table's action for `<service>.<id>` (or drops on `tombe`) on the label of `<q>`'s entry, written
  on the account with its rule, the strictest when several meet; never on the label that held it
  in 5.x, which would open every environment of a project. That label is given to a mission only
  when it opens nothing the 5.x refused: a 5.x line held on the root (the whole account) gives it;
  a line held on a narrower label (`web-*` projects) does not, since the qualifier label covers
  the other projects' environments too and a rule on a parent's name is not read yet (risk model
  §16): the right drops and the dry-run report names the mission. On a label of the qualifier's
  own type whose every rule fixes the qualifier's value (an `and` rule with `<field> = <value>`,
  or a rule of that one condition: Stripe's preset `live-and-test`), every resource it holds is
  the qualifier's, so the right is the action on that same label (`stripe[live].refund-create` →
  `stripe.refund-create` on `live`); with no rule, an `or` beside it, a negated or another value,
  it drops (Refacto, 2026-12-22). When the account already has a label of the entry's name
  (P915, option A, Renaud 2026-12-22), the migration writes none: that label takes the root's
  qualified rights only when it is at the entry's type, every rule of it fixes the value, and no
  rule of another label of that type that could take the value comes before its first one (a rule
  that never can: an `and` with `<field> = <other value>`, or an `or` of only such equalities, each
  glob of letters, digits, `.`, `_`, `-` alone, since the engine splits a glob on commas, trims it
  and matches case aside; a pattern, a negation or a rule without the field blocks: Refacto,
  2026-12-23, after a dry run stopped on Stripe accounts with `test` rules before `live`); then a
  right goes there unless the label holds the action already (it keeps its own) or a mission picks
  it without the root (it would widen). A mission picking the root alone is given that label
  (option S1, Renaud 2026-12-23, `m83_s1`) when every right the label keeps is matched by a root
  qualified right of the same action going there, gate no more open, quota no larger, period no
  shorter: it keeps through the label what the root gave it on the qualifier's resources, counted
  per mission in the dry run; otherwise it loses those rights, counted by id. The pick is written
  after the rights, so `grant_with` never reads it (no plugin with a qualifier has one).
  Any other label of that name stops the migration (`no_label_name_taken`, option (a), Refacto):
  the owner renames it before the update, as the dry run's stop line says. A stored qualified id whose
  qualifier has no entry is never converted through its base id: the right drops and the report
  names it.

## Stored types

Stores hold the 5.x level of each label (`labels.level`) and resource (`account_resources.level`).
Most ports kept the level's id as the type's (`branch`, `project`, `mailbox`…). Three renamed it,
and each wrote `porting/types.yaml` beside its table (no archive carried it, no gateway reads it;
the migration reads its frozen copy under `apps/gateway/migrations/inputs/0083/`, with each
plugin's SDK 6 types and root, so step 17b removed `porting/` without touching the migration):

```yaml
service: resend
former_levels:
  domain: sending-domain # a 5.x level, and the SDK 6 type that takes its place
```

- **A rename** (`resend`, `brevo`: `domain` → `sending-domain`; `axonaut`: `account` →
  `company-file`): the migration rewrites the level
  of the labels and resources stored at it, counted per plugin on a line of the dry-run report.
  It is what a rediscovery would write; it widens nothing, the right still comes from the label
  holding the resource. Brevo's rows stored by 1.x are among them (Refacto, option c).
- **A plugin of one type** (`axonaut`, `mux`, `context7`, `github-projects`, `vaubaan`): its one
  type is its root, yet its labels hold that type (`labelPathsOf`, `labelledRootTypeOf` gives
  none) and the engine judges a part on the rights of the label holding its resource. The stored
  level stays the type's id, never `root`, so migration 0073's constraint does not touch it; a
  right on a user label for an action of that type is effective, kept as it is, never counted
  out of level (Refacto, 2026-12-22).
- **A level that became the root of a plugin of several types**: `gmail` alone (5.x granted the
  mailbox, SDK 6 makes it the root). The labels migration wrote one user label per Gmail account
  at `mailbox`, holding its rights (`migrate-labels/plan.ts` on v2.0.0-alpha.54). The migration
  first turns its 5.x correspondents into correspondent labels (_The migration_), then folds the
  mailbox labels into the root, on the **effective** rights (Refacto, 2026-12-22):
  - a right outside the level its label decided in 5.x drops first; the 5.x root decided no
    Gmail action (every macro-action sat at the mailbox), so the root label's rights all drop;
  - an action stays on the folded root only when every mission picking a mailbox label with
    rights held it on each such label it picks, at the strictest of those rights; no such
    mission: the intersection of the labels with rights. A mission keeps exactly what it had
    when it picked the one mailbox label; it never gains an action or a looser right;
  - what the fold takes away goes on the report line "rights reduced by the fold", per plugin;
  - a mission that picked only labels without effective rights there (root alone) does not pick
    the folded root: it held nothing decided and holds nothing decided, still on the account
    (it may ask to reach a resource); the report names it by id;
  - an account with no root label gets one, from the same intersection;
  - an account storing more than one resource at `mailbox` stops the migration (the report
    names the account by its id).

  For any other plugin, a user label stored at the root type of a plugin of several types stops
  the migration (`no_user_label_at_root_type`), the account named by its id: no version wrote
  one.

- A stored level that is neither an SDK 6 type of its plugin nor in its table stops the
  migration: nothing is guessed.
- **A resource stored without a type** (migration 0063: a 5.x discovery that gave no level; the
  GitHub plugin never gave one). The placement reads the type discovery gave and nothing from the
  plugin's `paths`, so such a row is in no label. 0083 writes its type only where it follows for
  certain (Refacto, 2026-12-22): a plugin of one type; GitHub by the ref's exact form, the only
  two its discovery wrote at any tag (owner and repository names hold neither `/` nor `:`):
  `owner/repo` a repository, `owner/repo:branch` a branch. Any other row (Vercel's: a project
  or an environment, nothing says which) stays without a type, refused until its next discovery
  (the automatic refresh, `accounts.refresh_interval`, one hour by default), never widened. The
  dry run counts both per plugin.
- **A rule field read from the metadata** (`paths.ruleFields` with `from: { metadata }`: Railway's
  `environment`, alone): 0083 writes it into the resource's fields where the metadata holds it as
  text and discovery gave none; elsewhere the rule on it stays undecidable until discovery.

## Traps

- A `replaced_by` that names a dropped or merged id fails `loadActionsYaml`; remove or repoint it.
- `assertUseCases` wants the plugin typed as a splitting plugin: pass it as
  `Parameters<typeof assertUseCases>[0]` only when its type does not already fit.
- `definePlugin` accepts all four of `resourceTypes`, `actions`, `toolActions`, `parts`, or none:
  wire them together.
- A use case's call must pass the plugin's own reader: a required argument missing in the demo
  is reported as `declined by the plugin`.
- Prettier rewraps a long `facts:` line in `actions.yaml`; run it before the check.

## Procedures

- `npx vitest run plugins/<id>/tests/unit/sdk6.test.ts` while porting; `check:changed` before
  each commit.

## Release

No plugin ported to SDK 6 is pinned in the catalog before the release that carries the switch to
6.0.0, R3 (lots 7 to 9 and the catalog the same day: plan T114/P743), not even with a `^5`
peer dependency: a gateway on R2 or earlier would decide it on the 5.x path, without the
qualifiers the port moved to types (Refacto, 2026-12-20). `release:check-pins` loads every pin
with the release's SDK. A lot 8 conversation publishes nothing.
