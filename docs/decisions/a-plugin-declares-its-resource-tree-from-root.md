---
title: A plugin declares its resource tree from a root, and each action group sits at one level of it
status: accepted
date: 2026-12-16
author: Renaud Pelissier
---

# A plugin declares its resource tree from a root, and each action group sits at one level of it

## Context

Nothing in a catalog said which action groups act on the account itself, whose word varies (a
Supabase account, a whole GitHub repository, a Vercel team). Alpha.50 deduced the built-in label's
scope from catalog patterns and got it wrong (Supabase offered "Read data and schema" there, though
every read names a project), beside a second built-in label, "open", for a few data-free tools.

## Decision

Each plugin declares its resource tree as vocabulary: **root**, the account itself, under the
service's display name ("account", "whole repository", "team"), then the named levels its paths
already declare. Each macro-action declares `level: root` or a grant level, proven by the plugin's
own examples. The built-in label is root: it holds the calls naming no item at a grant level,
data-free tools included, and its card shows the root groups; nothing is deduced in the gateway.

## Consequences

- The boundary with M2/M3: the tree is declared vocabulary, never stored. No resource row has a
  parent, and an account still holds one root. An owner's label holds resources of one grant
  level only (M2), and root holds no resources, only calls. A risk belongs to one macro-action,
  so it sits at one level. A risk reached at two levels is split, with `carries_rights_of`
  moving existing rights to the new id; a group split at one level carries them the same way.
- Each level decides what happens at its level: a call reaching several labels is judged
  slice by slice, each slice by the labels that cover it (a pull request's `pull_request.W`
  by root, its branches by their labels); the strictest gate applies and each label's quota
  counts its own slices. Judging every touched risk in every label reached, as before, would
  ask root for `create-pr` and a branch for `pr-write`, which no card offers.
- The SDK owns the routing predicate (which level a slice reaches). The gateway and every
  plugin's level test import it. `definePlugin` runs the proof on the examples: a build, the
  catalog's publish and a host start refuse a risk off its group's level (the plugin test
  also requires every risk reached).
- `builtin-label-scope.ts`, the alpha.50 display override for GitHub and "open"
  (`noAccountDataTools`, `mission_open_left_out`, `mission_held_labels`) are removed; the built-in
  label's key is `root` in code and data.
- A store moves at start and never narrows: "account" is renamed root, "open" folds into it with
  the wider of each right, and split permissions, GitHub's branch protection (now on the branch)
  and calls moved to root keep their rights. Every widening is reported. Each step is idempotent
  and runs from an alpha.47 store as from an alpha.50 one.
- The SDK moves in steps, each with the catalog rebuilt the same day: 5.0 the tree, `level`, the
  check and `carries_rights_of`; 5.x per-level groups on the account page (M0); 6.0
  `singleResource` folded into a root-only tree and `carries_rights_of` dropped. The `labels`
  table is rebuilt earlier, with Unsorted (amendment 2026-12-17).

## Amendment 2026-12-17: every label stores its type, and each type has Unsorted

The ideal model ([the-ideal-model-is-the-reference-target](the-ideal-model-is-the-reference-target.md);
risk model §4.7) keeps each label to one resource type, and gives each type a built-in label,
Unsorted, holding what no rule places, with no rights, never offered to a mission. A label's type is
stored, never implied: root holds `root`, an owner's label one level of the grant. The release
before writes the type of every label at its start (handbook
[labels-migration](../handbook/labels-migration.md), "One resource type per label"); the next one
rebuilds `labels` (root stored as `root`, no more "open", a type required, an Unsorted row per type)
and stops while a label has none, rather than guessing it. This happens before SDK 6.0, whose
contract does not depend on it.

## Rejected alternatives

### The gateway deduces the built-in label's scope (alpha.50)

Catalog patterns are written for matching, not for levels: `project[**]` means "any one project",
which the deduction read as "every project at once". Only the plugin knows its tools.

### A stored resource hierarchy (M3)

It reopens "one account, one repository" and the labels model, for two plugins; vocabulary suffices.

### Keep "open" as a third built-in label

A card, a pick and a stored untick for a few read-only tools no owner judges apart from root.
