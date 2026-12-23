---
title: Ship a plugin
status: proposed
actors: [plugin-author]
spec: [../spec/plugin-authoring.md, ../spec/vaubaan-gateway.md]
last_reviewed: 2026-12-16
---

# Ship a plugin

As an author, I want to write a plugin outside the gateway's repository with my coding agent, then
run it on my gateway or publish it to the catalog, without learning the gateway's code.

## Write a plugin

### Start a plugin project

status: implemented
relieves: having-to-read-the-gateway-s-code
requires: kit
creates: scaffold
anchors: packages/plugin-cli/src/init.ts, packages/plugin-cli/scaffold/, packages/plugin-cli/tests/unit/init-and-try.test.ts, scripts/plugin-kit-smoke.sh
spec: ../spec/plugin-authoring.md#1-vision

### See how my plugin splits a call, without a gateway

status: implemented
relieves: no-way-to-try-or-submit-in-one-command
requires: scaffold, part
anchors: packages/plugin-cli/src/try.ts, packages/plugin-cli/scaffold/.claude/skills/vaubaan-parts/SKILL.md, packages/plugin-cli/tests/unit/init-and-try.test.ts
spec: ../spec/plugin-authoring.md#1-vision

### Run my plugin on a local gateway

status: proposed
relieves: no-way-to-try-or-submit-in-one-command
delivers: my-plugin-runs-on-a-real-instance
requires: scaffold
spec: ../spec/plugin-authoring.md#1-vision
acceptance:

- One command in the project starts a gateway on the author's machine with the plugin loaded and a simulated service, nothing sent to a real one
- The author's coding agent connects to it with a mission and calls the plugin's tools through it
- A change to the plugin's code is picked up without reinstalling the kit

### Let my agent build the plugin

status: proposed
relieves: having-to-read-the-gateway-s-code
delivers: a-service-plugged-in-an-afternoon
requires: skill, scaffold
spec: ../spec/plugin-authoring.md#1-vision
acceptance:

- An agent with no prior context, in an empty directory, reaches a plugin whose checks pass for a real small service, stopping for a human on each write risk and on the credential choice
- Each skill ends on a command whose exit code says whether its step is done

### Build an SDK 6 plugin from the scaffold alone

status: proposed
relieves: having-to-read-the-gateway-s-code
delivers: a-service-plugged-in-an-afternoon
requires: skill, scaffold, kit
spec: ../spec/plugin-authoring.md#1-vision
acceptance:

- A project made by `vaubaan-plugin init` holds an SDK 6 plugin: resource types from a root, actions with their facts, the tools' actions, the split (`parts`), examples, demo data and use cases; no risk catalog, data model, classifier or slice
- Its skills, in order, have the author's agent write those declarations and the executor, and none names a 5.x member (`classify`, a risk catalog, a data model, `paths`, a slice, a trust level)
- The project's `AGENTS.md` and `README.md` describe the same steps, and every check they name is a command of the kit that exits 0 on the scaffold as made
- The kit of this release is published only once these hold (the guide of the website follows the public plugin page)

### Say whether an action reads

status: proposed
requires: kit
spec: ../spec/plugin-authoring.md#1-vision
acceptance:

- An action of `actions.yaml` declares whether it only reads, and `definePlugin` refuses a credential's permission or scope that asks `read-write` when every tool it names carries only reading actions (today checked by hand at the catalog review)
- `plugin-read-write-grants.test.ts`, the snapshot of the 39 `read-write` grants of the shipped plugins, leaves in the same change
- The admin catalog groups its rows by reading or writing from that declaration, never from a `.W` suffix every action carries today (defect K1: `riskKindOf` never answers `read`)

### Write my plugin's demo data and use cases

status: proposed
relieves: having-to-read-the-gateway-s-code
requires: scaffold
spec: ../spec/plugin-authoring.md#1-vision
acceptance:

- The SDK gives the shape only: a plugin declares its demo data (a small invented set of resources of its service) and its use cases, each a classic task with the calls one run makes; the SDK ships no shared people, accounts or mission
- The test kit replays every use case on the demo data, splits each call into parts and counts the calls per action; it fails when the demo data or the use cases are missing, or when a call splits into no part
- The kit prints, per action, the busy-day volume of the use cases beside the plugin's default limit; a gateway loading the plugin never checks any of it
- The SDK's guide says how to write demo data and use cases that make good documentation: invented names, the service's words, a busy day that an agent really has

### Port my plugin's risk catalog to actions

status: deprecated
relieves: having-to-read-the-gateway-s-code
requires: scaffold
spec: ../spec/plugin-authoring.md#1-vision
acceptance:

- `vaubaan-plugin port-actions --levels <level>=<type>,…` writes the plugin's `actions.yaml` from its `risk-catalog.yaml`: the same ids, each on the resource type its level maps to, the five facts, the default limit from the quota per day and the rate ceiling from the rate limit
- It never guesses what has no place in the new contract (the catch-all, facts per environment, a qualifier, an environment restriction, scope caps, a group's narrative): it prints one note per item for the author to settle, and leaves nothing half-written
- It refuses to overwrite an existing `actions.yaml` unless asked, and exits 2 on a usage error, 1 when the catalog cannot be read

### Read what a plugin reaches as a tree

status: implemented
relieves: having-to-read-the-gateway-s-code
requires: plugin, level, macro-action
anchors: apps/website/src/content/resource-trees.ts, apps/website/scripts/resource-trees.ts, apps/website/tests/unit/site/resource-trees.test.ts, docs/handbook/services/
spec: ../spec/gateway-risk-model.md#2-the-resource-tree

## Run it on my gateway

### Sign a private plugin

status: implemented
delivers: private-for-my-company-or-public-in-the-catalog
requires: archive
creates: signer
anchors: packages/plugin-cli/src/cli.ts, packages/plugin-cli/src/archive.ts, packages/plugin-cli/tests/unit/archive.test.ts
spec: ../spec/plugin-authoring.md#1-vision

### Deploy a plugin to a gateway

status: implemented
delivers: my-plugin-runs-on-a-real-instance
requires: archive
anchors: packages/plugin-cli/src/deploy.ts, apps/gateway/tests/integration/plugins/deploy-from-cli.test.ts
spec: ../spec/plugin-authoring.md#1-vision

### Rebuild a plugin for a newer gateway

status: proposed
requires: archive
spec: ../spec/plugin-authoring.md#1-vision
acceptance:

- A gateway refusing a plugin for its SDK range names the command that rebuilds it
- A skill migrates the plugin to the newer SDK and the rebuilt archive is accepted

## Publish it to the catalog

### Submit a plugin to the catalog

status: proposed
relieves: no-way-to-try-or-submit-in-one-command
delivers: private-for-my-company-or-public-in-the-catalog
requires: scaffold
creates: submission
spec: ../spec/plugin-authoring.md#2-submission
acceptance:

- One command checks the plugin, writes its declaration and opens the change on the catalog
- The change's build runs without secrets and reports the risk catalog, each tool's classification, the dependencies added and the execution code's diff
- Once accepted, the archive is published signed by Vaubaan and the plugin appears in the versions feed and on its page
- Only the owners the declaration names can change it

### Publish a new version with the catalog alone

status: proposed
requires: submission, archive
spec: ../spec/plugin-authoring.md#2-submission
acceptance:

- Merging a declaration's new version on the catalog is the whole release: no commit in the gateway's repository and no deployment of its website
- Once the catalog published the version, its index names it with its service's name and the archive's sha256, and every instance offers it at its next versions check
- An instance that cannot read the index still installs the versions its own release knows
- A gateway release records the catalog's versions of that day, read from the index, without a plugin bump in the gateway's repository
