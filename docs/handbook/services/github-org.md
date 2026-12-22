---
title: GitHub Organization plugin
tracks:
  - plugins/github-org/src/
  - plugins/github-org/README.md
last_reviewed: 2026-12-22
---

# GitHub Organization plugin — handbook

`@vaubaan/plugin-github-org`: one GitHub organization's Actions secrets and variables, and which
of its repositories read each. One account is one organization (its top level,
`organization acme`), opened by a fine-grained personal access token whose resource owner is the
organization. Separate from the GitHub plugin, whose account is one repository
([ADR](../../decisions/github-projects-is-its-own-plugin.md), amendment 2026-12-08). The rule is
the risk model's [§7.2bis](../../spec/gateway-risk-model.md#72bis-acting-on-ci); rules common to
every plugin: [services README](README.md).

Written from GitHub's REST reference (docs.github.com, read 2026-12-08): "REST API endpoints for
GitHub Actions Secrets" and "… Variables" (organization endpoints), "Permissions required for
fine-grained personal access tokens", "Setting a personal access token policy for your
organization". **No call was made against GitHub**: the plugin has not met a real token yet
(Traps). Not in this plugin: GitHub Packages, which needs a classic token.

**Not published in the catalog**, by the operator's choice on 2026-12-09: the plugin is built and
tested in this repository but has no catalog entry, so no gateway installs it.

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
organization  · root, the account itself
│  ▸ List the organization's secret names
│  ▸ List the organization's variables and their values
├─ secret  · sorted by rules on name (`DEPLOY_*`) or by hand
│     ▸ See which repositories read a secret
│     ▸ Set an organization secret
│     ▸ Delete an organization secret
│     ▸ Name the repositories that read an organization secret
│     ▸ Let every repository, or every private one, read an organization secret
│     ▸ Uncategorized write
└─ variable  · sorted by rules on name (`DEPLOY_*`) or by hand
      ▸ Read a variable, and which repositories read it
      ▸ Set an organization variable
      ▸ Delete an organization variable
      ▸ Choose which repositories read an organization variable
      ▸ Uncategorized write
```

<!-- resource-tree:end -->

This tree is still the 5.x one, read from `src/paths.ts` and `src/risk-catalog.yaml`: the generator regenerates it from `resourceTypes` when 5.x is removed (lot 7, step 10). Until then the SDK 6 tree is in [SDK 6: parts, use cases and default limits](#sdk-6-parts-use-cases-and-default-limits).

## Start here

- [`src/call.ts`](../../../plugins/github-org/src/call.ts) — `readOrgCall`, the one reader of
  `classify` and `execute`: names, values, visibility, repositories, pages.
- [`src/classify.ts`](../../../plugins/github-org/src/classify.ts) — what a checked call touches.
- [`src/execute.ts`](../../../plugins/github-org/src/execute.ts) and
  [`src/reach.ts`](../../../plugins/github-org/src/reach.ts) — requests, the reach kept or given,
  discovery.
- [`src/credential.ts`](../../../plugins/github-org/src/credential.ts) and
  [`src/seal.ts`](../../../plugins/github-org/src/seal.ts) — the token check and the sealed box,
  copies of the GitHub plugin's.

## Data model and items

One plane, `actions`: the organization's two stores, `actions[secrets]` and
`actions[variables]` (the organization is the account, never on a path), then `secret[<NAME>]` or
`variable[<NAME>]`, each `qualifiedBy` its store. Items are `secrets:DEPLOY_KEY` and
`variables:REGION` (`qualifiedRef`): a secret and a variable may share a name, and the store keeps
the two refs apart (an account's refs are unique). Virtual leaves: `set`, `delete`,
`access[all|private|selected]`.

A mission ticks names or the owner's labels (`pattern: { on: 'name' }`, `DEPLOY_*`, or by hand).
A name made since the last discovery is placed by the host (`places_part` of `label-holdings.ts`):
held when the account's rules put its part in a label the mission holds, `label-not-in-mission`
otherwise. A listing names
the store and no item (`actions[secrets].secret.R`): it is at root, the **organization** (1.0.0,
SDK 5.0, [ADR](../../decisions/a-plugin-declares-its-resource-tree-from-root.md)), decided by
root's `list` group, and returns every name of the store (every variable with its value), those
no label holds included. Every other call names its secret or variable and is decided on that
item's label. Two grant levels: each group sits at one (P715 §1.6), so `read` and `reach` are split
per kind; a label's card shows its level's groups (`labels.level`). A secret's `visibility` (`all`, `private`, `selected`) stays in its metadata;
the suggested label `org-wide` and its `wide` mark went with SDK 4.0.

## Tool → slice → risk

`S` = `github-org.actions[secrets].secret`, `V` = `github-org.actions[variables].variable`.

| Tool                         | Request                                                                        | Slice(s)                                                       | Risk                                  |
| ---------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------- | ------------------------------------- |
| `list_secrets`               | `GET …/secrets`                                                                | `S.R`                                                          | `list-secrets`                        |
| `list_secret_repositories`   | `GET …/secrets/{n}/repositories`                                               | `S[n].R`                                                       | `read-secret`                         |
| `set_secret`                 | `GET …/secrets/{n}`, (`GET /repos/…`), `GET …/public-key`, `PUT …/secrets/{n}` | `S[n].set.W` (+ `S[n].access[v].W` when `visibility` is given) | `secret-write` (+ reach)              |
| `set_secret_repositories`    | `GET …/secrets/{n}`, `GET /repos/…`, `PUT …/secrets/{n}/repositories`          | `S[n].access[selected].W`                                      | `secret-reach`                        |
| `delete_secret`              | `DELETE …/secrets/{n}`                                                         | `S[n].delete.W`                                                | `secret-delete`                       |
| `list_variables`             | `GET …/variables`                                                              | `V.R`                                                          | `list-variables`                      |
| `get_variable`               | `GET …/variables/{n}`                                                          | `V[n].R`                                                       | `read`                                |
| `list_variable_repositories` | `GET …/variables/{n}/repositories`                                             | `V[n].R`                                                       | `read`                                |
| `set_variable`               | `GET …/variables/{n}`, (`GET /repos/…`), `PATCH` or `POST`                     | `V[n].set.W` (+ `V[n].access[v].W`)                            | `variable-write` (+ `variable-reach`) |
| `set_variable_repositories`  | `GET …/variables/{n}`, `GET /repos/…`, `PUT …/variables/{n}/repositories`      | `V[n].access[selected].W`                                      | `variable-reach`                      |
| `delete_variable`            | `DELETE …/variables/{n}`                                                       | `V[n].delete.W`                                                | `variable-delete`                     |

`…` is `/orgs/{org}/actions`. `access[selected]` → `secret-reach`, `access[all]` and
`access[private]` → `secret-reach-wide`; any `access` of a variable → `variable-reach`.

## Risk table

| Risk                  | Row (reason)                   | Verb (level)              | Quota / rate |
| --------------------- | ------------------------------ | ------------------------- | ------------ |
| `list-secrets`        | 1 Harmless                     | List (root)               | 1000 / 60    |
| `list-variables`      | 1 Harmless                     | List (root)               | 1000 / 60    |
| `read-secret`         | 1 Harmless                     | Read secrets (secret)     | 1000 / 60    |
| `read`                | 1 Harmless                     | Read variables (variable) | 1000 / 60    |
| `secret-write`        | 3 Repairable (costly-to-undo)  | Secrets (secret)          | 20 / 5       |
| `secret-delete`       | 3 Repairable (costly-to-undo)  | Secrets (secret)          | 5 / 2        |
| `variable-write`      | 3 Repairable (costly-to-undo)  | Variables (variable)      | 50 / 10      |
| `variable-delete`     | 3 Repairable (costly-to-undo)  | Variables (variable)      | 10 / 2       |
| `secret-reach`        | 3 Repairable (costly-to-undo)  | Secret reach (secret)     | 20 / 5       |
| `secret-reach-wide`   | 3 Repairable (costly-to-undo)  | Secret reach (secret)     | 5 / 1        |
| `variable-reach`      | 2 Worth a look (whole-account) | Variable reach (variable) | 20 / 5       |
| `uncategorized-write` | 3 (fallback)                   | — (secret, variable)      | —            |

`list-secrets`, `list-variables` and `read-secret` were split from `read` (1.0.0) and carry its
rights at the gateway's start (`carries_rights_of`), each on the labels of its own level.

No tool lands on the fallback.

## SDK 6: parts, use cases and default limits

The plugin declares SDK 6 beside its 5.x classifier, which goes when 5.x is removed
([porting guide](../plugin-sdk-6-porting.md)). The tree: **`organization`**, the root, listed
first by discovery (its ref the form's organization); under it **`secret`** and **`variable`**,
each with `parent` the organization and the rule field `visibility` (`all`, `private`,
`selected`, read at discovery). Refs keep their store (`secrets:DEPLOY_KEY`), so a secret and a
variable of the same name stay apart; the name a rule reads is the bare name. The default rules
put every secret in `secrets` and every variable in `variables`, with no rights.

[`src/parts.ts`](../../../plugins/github-org/src/parts.ts) reads each call with `readOrgCall`,
the reader `execute` sends from, and the organization from the root resource discovery lists,
its ref the login, never from the form (lot 7). A missing root is declined "the account's root
is unknown", and so is the gateway's constant root `account` (`ACCOUNT_ROOT_REF`), handed to an
account that lists no root (discovered before SDK 6): it is no login, an organization has one,
and the next discovery lists it. A listing is one part on the organization;
every other call one part per action on its secret or variable, named or not yet discovered,
with its bare name as the field `name` (the gateway would otherwise name it by its whole ref,
`secrets:DEPLOY_NEW`, and a rule `name DEPLOY_*` would not place it). The actions keep their 5.x
ids and splits (checked sample by sample against the 5.x classifier); the catch-all
`github-org.uncategorized-write` drops (migration 0083's frozen inputs), and the two listings no
longer carry the rights of `read` (`carries_rights_of` has no SDK 6 form).

Use cases ([`src/demo.ts`](../../../plugins/github-org/src/demo.ts), the invented Nordwind
organization), one agent looking after the organization's CI settings on a heavy working day:

| Use case                                                          | Calls per run                                                                | Runs |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------- | ---- |
| List the secrets and check which repositories read one            | list secrets, list secret repositories                                       | 6    |
| Write the new value of a rotated deploy key                       | set secret                                                                   | 2    |
| Let a new repository read the deploy key and the release channel  | list secret repositories, set secret repositories, set variable repositories | 3    |
| Add the secret of a new service for the repositories that call it | set secret (selected)                                                        | 2    |
| Open the package registry token to every private repository       | set secret (private)                                                         | 1    |
| Read the variables and switch the deploy region                   | list variables, get variable, set variable                                   | 4    |
| Add a variable every repository reads                             | set variable (all)                                                           | 1    |
| Delete a secret and a variable nothing reads any more             | list variable repositories, delete secret, delete variable                   | 1    |

**The rule of the default limits** (common to lot 8, from the risk model
[§4.6](../../spec/gateway-risk-model.md#46-rows-templates-and-default-limits)): the busy day of
the use cases (calls with a part of the action), times ×2 in row 1, ×1.5 in row 2, ×1.25 in
row 3, ×1 in row 4, rounded up to the next number of 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25,
30, 40, 50, 60, 80, 100, … The templates then multiply it by ×1, ×3 and ×10 (Careful,
Trusting, Autonomous). The rate ceilings are GitHub's speed, unchanged.

| Action              | Row | Busy day | Headroom | Default limit |
| ------------------- | --- | -------- | -------- | ------------- |
| `list-secrets`      | 1   | 6        | ×2       | 12 per day    |
| `list-variables`    | 1   | 4        | ×2       | 8 per day     |
| `read-secret`       | 1   | 9        | ×2       | 20 per day    |
| `read`              | 1   | 5        | ×2       | 10 per day    |
| `secret-write`      | 3   | 5        | ×1.25    | 8 per day     |
| `secret-delete`     | 3   | 1        | ×1.25    | 2 per day     |
| `variable-write`    | 3   | 5        | ×1.25    | 8 per day     |
| `variable-delete`   | 3   | 1        | ×1.25    | 2 per day     |
| `secret-reach`      | 3   | 5        | ×1.25    | 8 per day     |
| `secret-reach-wide` | 3   | 1        | ×1.25    | 2 per day     |
| `variable-reach`    | 2   | 4        | ×1.5     | 6 per day     |

The reads fall from 1000 to tens: an agent that pages a thousand secrets reads one listing per
page, and Trusting (×3) or Autonomous (×10) gives that room.

## Invariants

- **A `set_*` that gives no `visibility` touches no reach** (supervisor decision 2026-12-08): an
  existing secret keeps its own — the executor reads it and, when `selected`, the ids of the
  repositories that read it (up to 1000), and sends them again, since GitHub's `PUT` always takes
  a visibility; a new one is created `selected` with no repository. A variable is `PATCH`ed
  without reach fields.
- **Every read a write needs is made before it**: the secret or variable as it is, each named
  repository (`GET /repos/{owner}/{name}`, its id, its owner checked to be the organization), the
  public key. A decline (`Decline`, `upstream.ts`) sends nothing and says "Nothing was changed".
- **A secret's value leaves only sealed** (`seal.ts`, libsodium-wrappers-sumo 0.8.4, pinned
  exactly as in the GitHub plugin): it is no slice, `secretArguments` masks it in the approval
  view, no answer or refusal quotes it; it stays in the audit's argument fingerprint (threat model
  A9).
- **Repositories** are `owner/name`; the owner is checked against the organization by the reader
  at `classify` (the account's public `organization` field) and at `execute` (its credential),
  then against GitHub's answer. `set_*_repositories` sends the whole list and is declined on one
  read by `all` or `private`: to name repositories, `set_*` with `visibility: 'selected'`.
- **Names** are GitHub's grammar (the GitHub plugin's, copied), in capitals, `GITHUB_` refused.

## Traps

- **Not yet met a real token.** Three facts are the documentation's word only: that a token
  waiting for an owner's approval answers 403 or 404 on `/orgs/{org}/actions/secrets` (GitHub
  sends nothing that tells it from a missing permission or another resource owner, so the refusal
  at paste names every cause, the approval first); that `PUT …/secrets/{name}` needs
  `visibility` on an update; that the per-repository add/remove endpoints need a permission
  GitHub's table does not name (not used: the whole-list `PUT` does the same).
- **A label's pattern reaches both kinds**: the host matches a pattern on an item's name whatever
  the label's level, so `DEPLOY_*` given at the secret level also reaches a variable
  `DEPLOY_REGION`. Each act still needs its own risk (secret-write is not variable-write).
- The organization's spelling at the account's top is GitHub's (`GET /orgs/{org}` at paste); the
  stored field keeps what the person typed, compared case aside.

## Outside the repo

- **Fine-grained token** only (`github_pat_…`; a classic token is refused by the field pattern
  and at paste). Resource owner: the organization. Repository access: All repositories, for
  repository **Metadata: Read** only. Organization permissions: **Secrets: Read and write**,
  **Variables: Read and write**. No Administration. Checked at paste: `GET /user` (login, expiry
  header), `GET /orgs/{org}`, `GET …/actions/secrets?per_page=1`, `…/variables?per_page=1`.
- **An owner of the organization may have to approve the token** (GitHub's default for
  fine-grained tokens): Organization settings → Personal access tokens → Pending requests. Until
  then the token reads public resources only, and the paste is refused with that sentence.
- The token's user must hold an organization role that manages Actions secrets and variables
  (an owner, or a custom role with those rights): GitHub's own check.
- The gateway cannot change or revoke the token: delete it on GitHub's token page, or an owner
  revokes it in the organization settings.

## Debug

- `… was refused by GitHub for a permission the account's token lacks` → add the permission the
  sentence names to the same token at GitHub; no reconnection.
- `repository 'acme/x' was not found in acme` → a typo, or the token's Repository access is not
  All repositories (Metadata is read per repository).
- `label-not-in-mission` on a new name → no label the mission holds matches it: label it, or
  run a discovery and tick it.
