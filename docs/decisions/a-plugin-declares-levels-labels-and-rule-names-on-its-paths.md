---
title: A plugin declares its levels, labels and rule names on the paths it already produces, and environments go
status: proposed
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
- The close-out comes once the catalog plugins are rebuilt on 3.0: the old shape goes, and so do
  the host's `load` rules (a host then holds every build to its own SDK's rules).
- On acceptance this replaces the ADRs connect-driver-and-resource-curation (its default
  environment), resource-set-is-one-environment-with-optional-future-resources and
  preview-branches-are-discovered-resources (the `preview` label becomes a service label).

## Rejected alternatives

### A, B, C · Plugin labels, owner labels beside environments, or no labels

A imposes words where the service has none (staging on Supabase), which the operator refused; B
keeps two notions for one thing and "resource" and "plane" on screen; C cannot say "every
preview, now and later" nor keep two groups apart.

### D, F · A separate display tree, or flat facets

A second tree drifts from the paths the classifier emits and the catalog matches; flat facets
cannot express a level under another, so the picker and the activity path cannot be derived.
