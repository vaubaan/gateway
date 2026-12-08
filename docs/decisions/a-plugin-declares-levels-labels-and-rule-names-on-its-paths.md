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
- The close-out (L5) comes once the catalog republishes the plugins rebuilt on 3.0: the old shape
  goes, and so do the host's `load` rules (a host then holds every build to its own SDK's rules)
  and `withServiceQualifiersOnly` in `PluginRegistry.prepare` (amendment below).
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

## Amendment 2026-12-08: the host drops a qualifier that is no service label

Until every catalog is rebuilt on labels, the gateway loads a plugin as migration 0048 rewrote
the missions: `PluginRegistry.prepare` runs `withServiceQualifiersOnly`, and a catalog entry whose
`acceptable_in_envs` names a word that is not one of the plugin's service labels loses its
qualifier whole (and its `vector_overrides`), becoming the one unqualified risk
(`fly[staging].deploy` → `fly.deploy`; every Supabase qualifier goes, since its entries name
`staging` and `prod` beside `preview`). `strayQualifiers` names them for a report. Refusing such
a plugin at load was rejected: every catalog not yet rebuilt would stop loading, and the gateway
with it. A rebuilt catalog strays nowhere, and the normalization then changes nothing.
