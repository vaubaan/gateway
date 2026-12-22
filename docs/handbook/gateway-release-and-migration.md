---
title: Gateway release and migration — release day, Fly gateways, the cloud project
tracks:
  - scripts/release-prepare.mjs
  - scripts/release-catalog.mjs
  - .github/workflows/release.yml
  - .github/workflows/publish-plugin-kit.yml
  - apps/gateway/src/server/compose/root.ts
  - apps/gateway/src/server/store/pre-migration-copy.ts
  - apps/desktop/src-tauri/src/main.rs
  - plugins/fly/src/settings.ts
  - plugins/fly/src/tools.ts
  - plugins/fly/src/execute.ts
  - packages/plugin-sdk/src/version.ts
last_reviewed: 2026-12-22
---

# Gateway release and migration — handbook

What happens after the tag: who moves each hosted gateway to the new image, in which order, and how to go back. Cutting the release itself: [coding-workflow](../workflow/coding-workflow.md#release).

## Start here

- [store](store.md) — Backup, pre-migration copy, "Go back after an upgrade".
- [labels-migration](labels-migration.md) — Procedure, "Dry run before the deploy", the start report.
- [services/fly](services/fly.md) — image guard, 60-minute snapshot, exec limits.
- [`compose/root.ts`](../../apps/gateway/src/server/compose/root.ts) — the start order (below).

## Invariants

- **Who does what.** This repo's agent: code, CI, the `v<version>` tag, the catalog PRs prepared, the `fly` commands written for the operator. The operator: decides there is a release, merges the catalog PRs, gives each go, runs `fly` on the dogfood, approves the staged npm versions with 2FA, approves each `exec_machine`. The cloud project: deploys the client gateways through its Fly plugin mission (`create_snapshot`, `create_machine` for the dry run, `deploy_image`, `update_machine`) — since 2026-12-17, not yet proven on a real release.
- **The dogfood is never reachable by a mission**: `vbn-dogfood` is its own self resource ([ADR](../decisions/self-resources-never-reachable-by-a-mission.md)), and the cloud project's mission is served by the dogfood. The operator updates it by hand. Do not propose an exception.
- **Nothing happens on a gateway without the operator's go**, one gateway at a time, one go each.
- **No downgrade**: an older image refuses a newer store; fix forward or restore.
- **The start order** ([`root.ts`](../../apps/gateway/src/server/compose/root.ts)): `openStore` writes the pre-migration copy and runs the SQL migrations (:176), then the `atStoreOpen` hook (labels move, when its variable is set, :184), plugins loaded, `replaceOutgrownPlugins` (:222), `resourceTreeAtStart` (:262); only then does it serve.

## Traps

- **Exec through the Fly plugin**: 60 s at most, output cut at 64 KiB ([`tools.ts`](../../plugins/fly/src/tools.ts), `EXEC_OUTPUT_MAX` in [`execute.ts`](../../plugins/fly/src/execute.ts)). A dry run writes its report to a file; the exec reads the exit code, then the file in pieces.
- **The snapshot must be under 60 minutes old at the image change** (the plugin refuses otherwise): after a long review of the dry run, take a fresh one.
- **Dry run and commands never as root** (`migrate-labels.mjs`, `resource-tree.mjs`: exit 77); run them with the **new** image, on a copy.
- **Never `cp` the SQLite file** (WAL): `backup.mjs` (`VACUUM INTO`) or a volume snapshot.
- **Read the diff `fly machine update` prints**: only the image, and maybe the release's migration variable (removed after by a second update).
- **Commands for the operator**: one per block, no `#` comment (zsh without interactive comments), never `--yes`.
- **R1 before R2: every store starts once on v2.0.0-alpha.52 before the release carrying migration 0073** (lot 5 of the ideal model). 0073 requires every label's type and no "open" row; only the start of v2.0.0-alpha.52 (R1) writes them (the labels move, then the fold of "open" and every label's type, [labels-migration](labels-migration.md#one-resource-type-per-label)). A store that skips it stops the start at 0073 with the constraint `every_label_has_a_type__start_v2_0_0_alpha_52_first` (or `no_open_label_left__…`), nothing applied: deploy v2.0.0-alpha.52, let it start once, then upgrade. Before the R2 deploy, on each gateway, run R1's `model-check.mjs` on a copy, after a start of R1: "labels without a type, on a plugin this release does not carry" and "built-in labels open" must read 0 — an account whose plugin R1 does not load keeps untyped labels: load that plugin, or delete the account, then start R1 again. R2's own `model-check.mjs` names the same counts "migration 0073 would stop: …". The version is `RELEASE_BEFORE_TYPED_LABELS` in `migrate-labels/cli.ts`, checked against the R1 tag.
- **Rules in no label, before that same release**: lot 5's migration sends each rule that places in no label to the Unsorted of its type. On an account with no resource and no label, that type cannot be known, and the migration stops rather than delete the rule (deleting it would let what it held back fall into later rules). Between the two releases, `model-check.mjs` on the release before must show 0 "rules in no label on an account with no resource and no label" (a count lot 5 adds before the release before is tagged); else the operator settles each one with the account's users before deploying.
- **Held resources with no Unsorted label of their type, before the release carrying migration 0078** (lot 6: placement retired). 0078 turns each placement hold into an exact rule into the account's Unsorted label of the resource's type; a hold whose account has no Unsorted label of that type (0073 creates one per type the account's plugin grants: the plugin no longer grants it, or the resource and its label carry none) would stop the start, nothing applied. The dry run stops before 0078 on it, naming `account <id>: <n> held resource(s) of type <type>`; R2's `model-check.mjs` counts it ("… with no Unsorted label of their type"). Remedy, on that gateway while it still runs the release before (never by editing the store): a user of that account settles each held resource of that type: places it by hand in a label on the account's rules page, or answers its placement ask yes (their decision, which the migration never takes for them; in that release only these two release a hold, editing or deleting the rule does not) — or, if the plugin of the new release no longer grants that type, the account is reconnected under that plugin or deleted. Then a new dry run on a fresh copy, until the verdict no longer names the account; the operator gives the go only then.
- **Desktop**: each `v<version>` tag also builds the desktop app (`release.yml`, job `desktop`), which waits `START_TIMEOUT` = 60 s for the gateway (`main.rs:66`, `wait_healthy`). A first start with many migrations and outgrown plugins to download may exceed it: measure on a real store before tagging.

## Outside the repo

- The cloud project's Fly account, setting "Images machines may run" = `ghcr.io/vaubaan/gateway,ghcr.io/vaubaan/oauth-broker,registry.fly.io/vbn-images` (plugin default: `ghcr.io/vaubaan/gateway` only).
- Fly cannot pull the private GHCR image (no registry credential on a machine): the image is copied by digest to `registry.fly.io/vbn-images` (an empty Fly app used as a registry name) by `copy-gateway-image.yml` of vaubaan/cloud, on the pin PR its `gateway-release-pin.yml` opens. Wait for it and note the **digest**.
- No `fly.toml` in this repo: the apps' Fly configuration lives on Fly.
- Handing over to the cloud project: `vaubaan-msg` (skill). The request stands alone: image version and digest, gateways, the release's migrations and dry-run command, what the report must show, the go criterion, the key test, the rollback.

## Procedures

### Per gateway (placeholders only: no machine id, volume id or private URL in the repo)

1. Snapshot: `fly volumes snapshots create <volume> -a <app>`.
2. Optional backup: `fly ssh console -a <app> -C "vaubaan-entrypoint node /app/apps/gateway/backup.mjs"` — unencrypted, keep the master-key versions it prints ([store](store.md#backup)).
3. Dry run with the new image on a copy (a one-off machine on a volume restored from the snapshot, same app only): the release's command with `--dry-run` / `--db <copy>` ([labels-migration](labels-migration.md#dry-run-before-the-deploy)).
4. The report goes to the operator; STOPPED or an unexplained widening blocks. The operator gives the go.
5. Switch: `fly machine update <machine> -a <app> --image registry.fly.io/vbn-images@sha256:<digest> --wait-timeout 600`.
6. Logs: `fly logs -a <app> --no-tail`; read the start report (widenings are the owners' to tighten).
7. Each mission key answers one call as before — by its holder; no tool can do it.
8. Rollback: fix forward; or the previous image on the copy, `restore.mjs <store dir>/pre-migration/<copy>.sqlite --force` ([store](store.md#go-back-after-an-upgrade)); or restore the snapshot.

### A release that changes the SDK major

1. The catalog first ([plugin-loading](plugin-loading.md), "An SDK major needs the catalog first"): toolchain PR, then the entries PR, merged and published.
2. Then `npm run release:prepare -- <version>` reads that day's index: `catalogVersionsFrom` ([`release-catalog.mjs`](../../scripts/release-catalog.mjs)) refuses an entry whose SDK range this release does not run — any entry on the old major once `SDK_CONTRACT_SINCE` moves.
3. npm kit: `publish-plugin-kit.yml` only stages; the operator approves with 2FA. SDK first, then the CLI once `plugins/_template` is on the new SDK (the CLI build copies it).
4. Same day: catalog, gateway release, gateways updated — a gateway on the old SDK cannot install the republished plugins.
5. When the release breaks the agent contract: client gateways before the dogfood (the cloud mission goes through the dogfood).

### R3: what owners give again after the update

Migration 0083 carries over no right that SDK 6 decides elsewhere (P916, Renaud 2026-12-22): it
drops it, and the dry run names the missions, by id, per account. The release notes of R3 say,
per plugin, what to give again and where:

- **Vercel**: `deploy` and `env-var-write` held on a project label (and `vercel[<env>].deploy`
  held on one) are decided on the environment in SDK 6. Give them again on a label of the
  environment type (`production`, `preview`, `development`, or one of the owner's), and pick that
  label in the missions the dry run names (lines "vercel rights that served in 5.x and drop").
- **Resources stored without a type** that 0083 cannot type (lines "resources stored without a
  type 0083 cannot tell"): calls on them are refused until the account's next discovery, at most
  an hour after the update, or at once from the account's page (its refresh). Nothing to give again.

### R3: tests waiting for the signed notion 6.x

The switch to SDK 6.0.0 (lot 7) waits on its stacked branch with the rights migration and the
5.x removal. The gateway checks a catalog archive's SDK range, then its signature, then its
version, and the one catalog-signed archive the tests hold (`apps/gateway/tests/fixtures/sigstore/notion-v1.0.0.tgz`) declares `^5.0.0`: until the catalog publishes a signed notion 6.x, the tests below fail on that branch,
and they alone. Nothing skips them. On R3's day, after the owner's go and the catalog's
publication, one last commit puts the signed notion 6.x in the fixture (procedure in
[plugin-sdk](plugin-sdk.md), "Release day of a contract break", without its flag), moves
`apps/gateway/src/server/plugins/catalog-versions.json` to the published 6.x versions, and removes
this section; then both CI runs green on the first try, the merge, `npm run release:check-pins`,
and only then the tag.

| File (`apps/gateway/tests/integration/plugins/`) | Test                                                                                                                                         | What it waits for                                             |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `signatures.test.ts`                             | installs the catalog’s notion, signed by Vaubaan, over the image’s own                                                                       | the signed archive installed, trust `vaubaan`                 |
| `install-from-catalog.test.ts`                   | keeps the catalog’s archive pending, signed by Vaubaan, and audits where it came from                                                        | the signed archive kept pending                               |
| `install-from-catalog.test.ts`                   | refuses another version than the one asked for, and keeps nothing                                                                            | a signed archive within the range, to reach the version check |
| `install-from-catalog.test.ts`                   | reserves the ids the versions feed names to the catalog’s signature, at upload                                                               | the signed archive accepted at upload                         |
| `install-from-catalog.test.ts`                   | updates a plugin in one act, with nothing typed, activating the version already downloaded                                                   | the signed archive pending, then activated                    |
| `install-when-first-connected.test.ts`           | installs it for anyone and loads it at once, then keeps it at the next start                                                                 | the signed archive installed and loaded                       |
| `install-when-first-connected.test.ts`           | takes the newest listed version whose SDK range this gateway runs                                                                            | a listed signed version within the range, installed           |
| `restore-at-start.test.ts`                       | installs it from the catalog before the accounts are read, audited as the start (at: start)                                                  | the pinned signed archive loading at the start                |
| `restore-at-start.test.ts`                       | installs it when plugins.enabled names it, though no image carries it yet                                                                    | the pinned signed archive loading at the start                |
| `outgrown-before-labels.test.ts`                 | replaces an installed one at the start by the catalog version this release knows, audited as the start and shown on Administration › Plugins | the known catalog version loading as the replacement          |
| `outgrown-before-labels.test.ts`                 | keeps the replaced version as a previous one, names it in the audit entry of the replacement, and in one info log line                       | the same replacement                                          |

Step 17 (the 5.x removal, in the same stack) removes `apps/gateway/src/server/migration-0083/live-inputs.test.ts`,
`live-inputs.ts`, `freeze` in `apps/gateway/scripts/write-migration-0083.ts` and the plugins'
`porting/` folders together: until then, that test checks that the frozen inputs of migration
0083 (`apps/gateway/migrations/inputs/0083/inputs.json`) equal the plugins' porting tables and
types; after it, the frozen copy alone is the migration's source, and `generated.test.ts` keeps
requiring the migration's exact bytes (Refacto, 2026-12-21), while `merged-pairs.test.ts`, the
guardian of 0083's merges, keeps reading the `most_permissive` and `grant_with` pairs from that
copy: no sample of a plugin of the repository may reach an action of a pair without its partner
(Refacto, 2026-12-22; it stays after the tag). The step-17 removal of `porting/`, `live-inputs`
and `freeze` lands at 17b, with the 5.x kit (Refacto, 2026-12-22). Before the tag, the dry run of 0083 runs on copies of dalae and fiabilis
(the cloud project, after this branch's push): a stop there names the account by its id.
