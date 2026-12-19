---
title: A plugin declares its resource tree from a root, the account itself, and every action sits on one type of it
status: accepted
date: 2026-12-19
author: Renaud Pelissier
---

# A plugin declares its resource tree from a root, the account itself, and every action sits on one type of it

## Context

Nothing in a 5.x catalog said which actions act on the account itself, whose word varies (a Supabase
account, a whole GitHub repository, a Vercel team). Alpha.50 deduced the built-in label's scope from
catalog patterns and got it wrong; SDK 5.0 then had each macro-action declare `level: root` or a
grant level, proven on the plugin's examples (2026-12-16). The target pins every action to one type
of a declared tree, and sorts resources, not calls
([gateway-risk-model](../spec/gateway-risk-model.md) §2).

## Decision

Each plugin declares `resourceTypes`, a tree from one **root**, the account itself under the
service's word, each other type with one parent. Every action belongs to exactly one type, and every
part names a resource of that type. Each account has one root resource, listed first by discovery
under the service's id; every other resource stores its type, its parent's ref and the rule fields
discovery or the call read. Labels hold resources of one type each, and each type has its built-in
Unsorted label.

## Consequences

- Nothing is deduced in the gateway: the account page, the label editor and a mission's choices are
  derived from the tree, checked when the plugin is built and when it is loaded.
- A call reaching several labels is judged part by part (spec §3, §8): a pull request is a part on
  the base branch and one on the head, each in its own label; each label counts its own parts.
- Creation lives on the parent: creating a branch is an action of the repository type.
- `level`, the level proof, `carries_rights_of`, `singleResource` and the built-in label "root" as a
  holder of calls leave with SDK 5; the root is a resource like any other, placed by the rules of its
  type. Until the 5.x code is removed, ported plugins list a constant root (`account`); then the
  root's ref becomes the service's own id.
- The labels' type is stored, and every type has Unsorted (amendment of 2026-12-17, kept).

## Rejected alternatives

### The gateway deduces the root's scope from the calls (alpha.50)

Patterns are written for matching, not for scope; only the plugin knows its tools.

### Actions grouped at a level, as in SDK 5

A group at a level judged calls, not resources, and needed a proof per group; a type per action says
it directly.

### Keep "open" as a built-in label beside root

A card, a pick and a stored untick for a few read-only tools that act on the account like any other.

## History

2026-12-16 the tree as vocabulary, each macro-action at one level (SDK 5.0); 2026-12-17 every label
stores its type, each type has Unsorted; 2026-12-19 `resourceTypes`, each action on one type (SDK 6).
