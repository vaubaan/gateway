---
title: Risk entries — one entry per act, a vector per service label
status: stable
---

# Risk entries — one entry per act, a vector per service label

> **Status:** stable. Complements [gateway-risk-model](./gateway-risk-model.md) §4.1 (the entry) and
> §4.4 (qualification by service label).

## 0. Problem

One act can have another risk profile under each service label (a preview deploy is reversible, a
production one is not). Two entries for one act (`deploy-preview`, `deploy-prod`) would say the
label twice in the qualified id and match the same slices.

## 1. Rule

**One act is one catalog entry.** It lists where it is acceptable (`acceptable_in_envs`) and may
state how its vector differs in some of them.

- `vector` is the default profile: every service label without an override, and no label.
- `vector_overrides` maps a service label to **only the axes that differ** there.
- The `RiskId` carries no label suffix; the service label appears once, as the qualifier:
  `<service>[prod].deploy`.

### 1.1 Resolution

The vector under a service label is the default with that label's overrides applied on top; no
label or no override: the default.

### 1.2 What the resolved vector is used for

The row of the risk ([gateway-risk-model](./gateway-risk-model.md) §4.6) is read per qualified id,
so `[prod].deploy` can sit in a harder row than `[preview].deploy`: what the interface orders by,
names as "the hardest to repair", and what a trust level pre-fills a gate from. It changes **no
runtime decision** (§8).

### 1.3 Validity

A catalog is refused at load when an override names an invalid service label, an unknown axis,
or a value outside its axis's scale. An override for a label outside `acceptable_in_envs` is
never read.

## 2. Entries that use it

Each service's handbook lists its entries with overrides (typically deploy, environment-variable
writes, remote shell, raised in `prod`).

## 3. What this rule does not cover

- **An act not acceptable somewhere**: leave the service label out of `acceptable_in_envs`, not a
  vector.
- **Scope caps per service label**: not designed ([gateway-risk-model](./gateway-risk-model.md)
  §4bis).
- **Account-scoped entries**: never qualified, one vector.
