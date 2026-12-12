---
title: A plugin declares its levels, labels and rule names on the paths it already produces, and environments go
status: accepted
date: 2026-12-07
author: Renaud Pelissier
---

# A plugin declares its levels, labels and rule names on the paths it already produces, and environments go

## Context

The console speaks of planes, resources and environments that no service uses, and imposes
words (prod, staging, protected, working) on services that have none. Each plugin already
produces a path for every call (`vercel.project[web].env[preview]`) from its data model, and the
screens need one shape for 28 plugins, not one set of screens each. The operator settled the
model on mockups (P401): the service's words only where they really exist, the user's own labels
everywhere, and "Never in the same mission" rules built on them.

## Decision

SDK 3.0 replaces `resourceNoun`, `envOf` and the environment fields with one declaration on the
data model's paths: `levels` (each with the service's word), `grant` (the levels a mission
ticks), `serviceLabels` (words that exist at the service with an effect), `userLabels` (on which
level, by pattern or by hand), `ruleCanName` and `suggest`. The gateway derives every screen from
it, and checks the exclusion rules at mission save and at call time, where a label granted "now
and later" is resolved against the call's path.

## Consequences

- No plugin ships screen code for its tree; a new screen need is a new field of the declaration,
  validated at build against the data model.
- A risk catalog qualifies a risk only by a service label, since it cannot know a user's words;
  a mission qualifies by any label of the account, setting a trust level per label.
- The GitHub path gains a branch level, and the grant points at it: a mission holds branches,
  no longer the whole repository. Where calls that name no branch (issues, pull requests,
  workflows, releases) sit on that path is settled with the CI/CD coverage of the GitHub plugin.
- Nothing is labelled or ruled in advance; a plugin's `suggest` is shown, never applied.
- Every catalog plugin is rebuilt on 3.0 and a pre-labels build is replaced at start, so a host
  holds every build it loads to its own SDK's rules: one rule set, no tolerant `load` mode.
- Environments, the default environment and resource sets are gone (migration 0048): a mission's
  holding keeps a label now and later, resolved at each call, or items named one by one; a
  Supabase preview branch carries the service label `preview` given by discovery.

## Rejected alternatives

### A, B, C · Plugin labels, owner labels beside environments, or no labels

A imposes words where the service has none (staging on Supabase), which the operator refused; B
keeps two notions for one thing and "resource" and "plane" on screen; C cannot say "every
preview, now and later" nor keep two groups apart.

### D, F · A separate display tree, or flat facets

A second tree drifts from the paths the classifier emits and the catalog matches; flat facets
cannot express a level under another, so the picker and the activity path cannot be derived.

### Replaced decisions

- Resource sets partitioning a mission's account, each with its own policy and budget: kept as
  holdings, a set's environment and `future` flag becoming a label held now and later.
- A resource set as one environment whose future resources are written into its list: a label is
  resolved at call time instead, nothing is written into a mission when an item appears.
- A preview branch as a resource labelled with the environment `preview`: `preview` is now a
  Supabase service label given by discovery.
- An account's default environment labelling its unlabelled resources: an item without a label
  of its own has none.

## Amendment 2026-12-08: a build made before labels is replaced, never run as it is

A build whose catalog qualifies a risk by a word that is not one of its service labels
(`strayQualifiers`) was made before labels: the missions migration 0048 rewrote name risks it
does not have (`stripe[test]…` on a Stripe 0.6.0 that declares test and live as user labels).
`definePlugin` refuses such a catalog, and so does the registry. At a start, the host treats
such a build as one it outgrew (`OutgrownRefusal`, cause `before-labels`): an installed version
is replaced by the catalog version this release knows, audited as the start; when the catalog
cannot give it, and for a pin, the start goes on without it and its accounts are not served,
with the sentence ("built before labels"). Dropping the stray qualifiers at load was rejected:
it also dropped their `vector_overrides`, so a production risk fell back to a milder vector,
and Stripe's migrated `[test]`/`[live]` lines then matched nothing.

## Amendment 2026-12-08: SDK 3.1, a card section, the account's top level, the call's path

Three needs of the screens came after 3.0; each is an addition, so 3.1 keeps the 3.0 contract and
a 3.1 gateway runs the published 3.0 builds (`SDK_CONTRACT_SINCE` stays 3.0.0):

- **A section of the plugin on the mission card** (`ServicePlugin.missionCard`): the card already
  reads what the mission holds and may do; a plugin adds only what its service needs beside it
  (GitHub: the git remote of each repository). It returns plain lines and values to copy, never
  markup, computed from the items the card reaches and the addresses only the host knows
  (`gitRemoteOf`); the host draws it only within `MISSION_CARD_LIMITS`. The mission page's "Git"
  block, which restated the rights in git words, goes. Rejected: a declarative field per kind of
  section (one per need, and the git remote's address is the host's); screen code from the
  plugin (the host would run a third party's markup).
- **The account's top level** (`CredentialCheck.top`, `{ word, name }`): named by the key's
  check, at connect and at each refresh, not declared on `paths`, because the same plugin's
  account may be a team or one project (a Vercel token scoped to a team or to a project). A
  check that names none leaves the page on the kind of key.
- **The path of a call** is kept in its audit entry (migration 0049), computed by the host from
  the slices and `paths.levels` when the call is decided, each item with its name then; reading
  it from the slices at display time was rejected: names change, and so may the declaration.

## Amendment 2026-12-08: GitHub granted by branch, SDK 3.2

A GitHub account is one repository and a mission holds its branches (owner decision; rules in
[the risk model §7.4](../spec/gateway-risk-model.md)). Two additions, so 3.2 keeps the 3.0
contract and a 3.2 gateway runs the published 3.x builds:

- **A level qualified by another** (`PathLevel.qualifiedBy`): a branch's name is unique only in
  its repository, so its item ref joins both (`acme/web:main`), and the host matches a call level
  by level on those refs (`itemRefsOfSlice`). Explicit, because several plugins grant a level
  under another with refs already unique (a Fly app under its org); qualifying every nested level
  would have changed their refs. A branch made after the last discovery is reached when a held
  label's pattern matches its name, never on the account that hosts the gateway.
- **A suggested label marked by discovery** (`LabelSuggestion.label.marked`): the owner adds
  `protected`, given by hand to the branches whose metadata says GitHub protects them today, then
  edits it like any label. Reading GitHub's protection as a rule at call time was rejected: the
  owner decides, and protection changes behind the mission.

An account that names no single repository is not served and asks for a reconnect, rather than
granting every repository the key reaches by branch (missions would have changed meaning). A
call naming no branch passes when the mission holds a branch of the repository; one naming or
defaulting to a branch must hit a held one. Rejected: refusing repository-wide calls (issues,
pull requests, CI) unless every branch is held, which no mission scoped to a working branch
could meet. Migration 0050 moves repository holdings and labels to branches.

## Amendment 2026-12-10: a holding may hold the unlabelled items, now and later

Owner decision: a mission must be able to hold an account's unlabelled items, now and later, so
that a GitHub mission reaches every branch by default without a label to make. A holding holds a
label, or the unlabelled items, and items by name. Unlabelled means carrying none of the owner's
user labels at the granted level (service labels aside); an item not known yet is unlabelled when
no pattern label of that level matches it, so it is reached like one a held label's pattern
matches. Generic across plugins; the editor ticks it by default on every service that offers it
(owner decision, same day: the owner sorts items by criticality with labels and rules, so an
account nobody sorted has nothing to protect), on the account's first card in the mission only:
a second card's unlabelled items may take in the first card's, a service label leaving its items
unlabelled; one switch. At every start and reconnect, an
account that names its top loses its items no longer found, and a holding left with only those
holds the unlabelled items instead when one of them was the top or under it (migration 0050's
rule, widened); a repair never gives a mission a top it did not name (owner decision, same day),
so a holding left only with items of another top keeps them, no longer found, for its owner to
decide. Rejected: a default label
over every item (`all-branches`), which puts on the account a label its owner did not make and
that labelling cannot narrow; a holding of the whole account, which ignores labels altogether.

## Amendment 2026-12-08: Gmail's correspondents qualify its permissions, SDK 3.3

A Gmail mission gets the whole mailbox, and its permissions are written with the owner's labels of
the correspondents: "Draft to internal and partners", "Send to anyone not labelled" (owner
decision; rules in [the risk model §4.4, §6 and §7.5](../spec/gateway-risk-model.md)). This is the
one, declared exception to "only a service label qualifies a risk": a correspondent is named by a
call and never listed, so a mission cannot hold it, and "who receives it" is the whole price of a
mail. Three additive fields, so 3.3 keeps the 3.0 contract and a 3.3 gateway runs the published
3.x builds:

- **A level whose labels qualify permissions** (`UserLabelLevel.qualifies`): never granted, never
  named by a rule, its pattern matched on the identifier. The owner gives a label by patterns
  (comma-separated) or by hand to identifiers they write (migration 0051 stores those).
- **A risk qualified by that level** (`RiskEntry.qualified_by`) and **a macro-action offered per
  label** (`MacroAction.per_label`, "Draft to {label}"): the catalog lists no word; the host
  projects it on the account's labels plus `unlabelled` wherever a mission is written, and reads
  the label at the call from the slice's path, checked against the account's labels.
- **The owner's labels handed to the plugin** (`ClassifyAccount.labels`, `ExecuteContext.labels`):
  the classifier decides which labels an address carries (`labelsOfIdentifier`), one slice per
  distinct label, so a call to recipients of two labels needs both permissions.

Rejected: an exclusion rule over a mission's correspondents (model A), which a mission holding the
mailbox could not apply to recipients it does not list; keeping the plugin's built-in zones
(internal, allow-listed, external), which imposed words the owner did not choose. A label the
permissions of a running mission name cannot be renamed or deleted until the mission changes.
Migration 0051 turns the zone lists into the labels `internal` and `partners` and rewrites the
missions' lines on them.

## Amendment 2026-12-12: a deleted label leaves the missions that hold it

Owner decision ("tant pis pour la mission"): deleting a label takes it out of the missions that
hold it, once the owner confirmed with those missions listed. A holding that also named items
keeps them; one that held only the label stays, with its permissions, and reaches nothing on the
account until its mission is edited, rather than going (an account of a mission carries at least
one holding, and its permissions are what the creator would restore). Each mission changed gets a
version written as an `edit` by the person who deleted the label: no new cause, the deletion is
that person's act. A label a running mission's permissions name (Gmail) is still refused: taking
it out would rewrite permissions, not narrow a reach. Rejected: the former refusal ("change the
mission before deleting the label"), which left the owner editing every mission, someone else's
included, before a label could go.

## Amendment 2026-12-12: a pattern leaves names out with `!`

Owner decision (P549): "every branch except main" is a label whose pattern leaves main out,
`*, !main`. An item carries the label when its name matches a glob without `!` and none with it;
a pattern of `!` globs only starts from `*`. The gateway reads it wherever it matches a pattern
itself: the labels an item carries, the editor's read-back, a mission's reach, and a branch made
since the last discovery (`matchesPattern` of `lib/labels`). The shared matcher of
`@vaubaan/shared`, which the SDK hands to a plugin's classifier, is left as it is: at a level
whose labels qualify permissions (Gmail's correspondents) a pattern with `!` is refused, so no SDK
release and no plugin rebuild are needed; offering it there means a new SDK minor and the
plugins rebuilt on it.

A rule compares the labels a mission holds, not the items they reach: over two labels both given
to an item today (`main` by hand and `*`), it refuses a mission naming that item and lets one
holding either label reach it. The rule editor says so before such a rule is written.

Rejected: a rule naming the unlabelled items ("main never with unlabelled branches"), which
needed a new kind of rule and keeps main apart only while no other label exists; an "except" list
by hand on a pattern label, which cannot leave out a branch not made yet; a label meaning "every
item without label L", a second notion beside the unlabelled items; a negation on the rule's
side, which rules over held names cannot read. A pattern with `!` gives every other item a label
of the owner's, so those items leave the unlabelled items a card holds by default: the owner's
choice, read back before saving.
