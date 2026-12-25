---
name: vaubaan-actions
description: Use after vaubaan-model-service, to write src/actions.yaml (each action on one resource type, its five facts, its default limit and rate ceiling) and toolActions, the actions each tool's parts may carry. Stops for the human on the facts of every action that is not a read.
---

# Declare the actions

The same step for a person, with its reasons: https://vaubaan.com/docs/plugins-guide/actions, and every key in https://vaubaan.com/docs/plugins-guide/reference/catalog (append `.md` to the path for Markdown). Read them when a rule below is unclear; this skill decides what you do and where you stop.

The actions are the plugin's security statement and the file a reviewer and an administrator read
first. One action per thing a call can do on one resource type that deserves its own decision,
not one per tool or per endpoint. A label's rights are written action by action: two acts of
different consequences (a change and a delete, a draft and a send) are two actions.

## Inputs

- `src/resource-types.ts` and `src/tools.ts`, as `vaubaan-model-service` left them.
- The service's documentation of what each call does: can it be undone, who sees it, what it
  costs, how many things it touches.

## Steps

1. For each tool, write down what it does on which resource type: a read, a change, a delete, a
   send, a creation. Creating a resource is an action of its **parent's** type (a branch is
   created on its repository): the new thing does not exist yet.
2. Group them into actions, each on exactly one type (`type`):
   - a delete apart from a change, a force push apart from a push: a label may allow one without
     the other;
   - one-versus-many is two actions when it changes what the act does (delete one object, delete
     in bulk on its parent), never a count inside a part;
   - no qualification: a production deploy and a preview deploy are one action on two resources
     the account's rules put in two labels. A mark the service gives (production, live mode) is a
     `fields` entry of the type, never a word of an action id;
   - no catch-all: there is no fallback action. A call `parts` cannot read into declared actions
     is declined there.
3. Write each action in `src/actions.yaml` (the document has two keys, `service: <SERVICE_ID>`
   and `actions`; the loader refuses any other):
   - `id`: `<service id>.<name>`, lowercase with dashes, no wildcard. Labels store it: once
     shipped it is never renamed nor removed; mark it `deprecated: true` with `replaced_by: <id>`
     (an action of the same type) instead.
   - `type`: the resource type id it acts on, from `src/resource-types.ts`.
   - `label` (a verb and its object) and `reason` (two sentences at most): people read them as a
     "permission" in the gateway's interface.
   - `facts`, five facts about what the act does at the service, wherever it acts (the labels keep
     production apart, never the action); there is no sixth:
     - `reversibility`: `reversible` | `costly` | `irreversible`
     - `blast`: `single` | `env` | `account` | `bulk`
     - `data`: `metadata` | `data` | `secret` | `pii`
     - `cost`: `free` | `moderate` | `unbounded`
     - `visibility`: `internal` | `team` | `public`

     The first fact that answers gives the action its row: `irreversible` → row 4 "cannot be
     repaired"; `costly` or `unbounded` → row 3; `secret` or `pii`, `account` or `bulk`,
     `moderate`, or `public` → row 2; otherwise row 1 "harmless". The row sets what each template
     a user picks on a label writes for the action (Careful, Trusting, Autonomous), so a wrong fact
     is a wrong right.
   - `default_limit: { limit, period_seconds }`: what a template's limit starts from (×1 Careful,
     ×3 Trusting, ×10 Autonomous). Size it from the use cases of `src/demo.ts` (below).
   - `rate_ceiling: { calls, window_seconds }`: what the service's API bears on one account,
     whatever the mission.
   - `always_asks: true`, rarely: every template writes the action asked, at the Careful limit,
     whatever its row, for an act a person answers for each time (GitHub's write on a protected
     branch).
4. **The use cases** (`src/demo.ts`, `definePluginDemo`): a few classic tasks of the use case,
   each with its calls and `runsPerBusyDay`, against invented demo resources of every type, the
   root first. The kit replays them (`assertUseCases`) and gives each action its suggested limit:
   the calls of a busy day times the row's headroom (×2, ×1.5, ×1.25, ×1 for rows 1 to 4), rounded
   (`defaultLimitFrom`). Write that number as the `default_limit`; an action no use case reaches
   keeps the one you give it.
5. **`toolActions`**, exported from `src/parts.ts` and given to `definePlugin`: for each tool
   every action its parts may carry. Every tool has at least one; every action is carried by a
   tool unless it is deprecated (an action only the gateway decides on goes in `hostActions`).
6. Keep the loading in `src/index.ts` as it is:
   `loadActionsYaml(catalogPathNextTo(import.meta.url, 'actions.yaml'), <resource types>)`, never
   `new URL('./actions.yaml', import.meta.url)`.

## Stop for the human: the facts of each action

Before writing any action that is not a read, show the human, for each one:

| Action id | Type | Tools | Facts | Row | Default limit | Rate ceiling |
| --------- | ---- | ----- | ----- | --- | ------------- | ------------ |

with one sentence per fact saying why, the row it lands in, and the use cases its limit comes
from. Ask them to confirm or correct each line. Write only what they confirmed. Do not continue
on silence.

## Report

The table of every action (reads included), each tool with its actions, the use cases, and what
the human changed.

Done when: `npx vitest run -t 'well-formed'` exits 0.
