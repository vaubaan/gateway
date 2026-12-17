---
title: Risk entries — one entry per act, a vector per service label
status: deprecated
---

# Risk entries — one entry per act, a vector per service label

> **Status:** deprecated by the target model
> ([the-ideal-model-is-the-reference-target](../decisions/the-ideal-model-is-the-reference-target.md)).
> Kept only to say what its rule became; the code follows it until it moves.

## What it became

- **One act is one action** of the plugin, on one resource type, with **one** set of facts
  ([gateway-risk-model](./gateway-risk-model.md) §4.1, §4.2). An action is never qualified by a
  service label (§4.4): there is no qualified id (`<service>[prod].deploy`) and no
  `acceptable_in_envs`.
- **A service label is a rule field** (§2.3). Where an act carries other stakes in production than in
  preview, the environment is a resource type of its own (or a field of one), its resources are
  sorted into labels by a rule on that field, and each label gets its own rights for the one action:
  "deploy runs freely on Preview, asks first on Production" is two labels, not two vectors.
- **Vector overrides** have no successor: the row a template writes from is the action's own
  (§4.6); the label, not the action, carries the difference.
