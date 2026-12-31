---
title: Gateway release and migration — release day, the vps-rp host, dev gateways, Fly (paused)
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
  - deploy/dev/compose.yaml
  - deploy/dev/broker.compose.yaml
  - deploy/dev/proxy.compose.yaml
  - deploy/dev/Caddyfile
  - deploy/dev/host.sh
  - deploy/dev/send.sh
last_reviewed: 2026-12-30
---

# Gateway release and migration — handbook

What happens after the tag: who moves each hosted gateway to the new image, in which order, and how to go back. Cutting the release itself: [coding-workflow](../workflow/coding-workflow.md#release).

## Start here

- [store](store.md) — Backup, pre-migration copy, "Go back after an upgrade".
- [labels-migration](labels-migration.md) — Procedure, "Dry run before the deploy", the start report.
- [services/fly](services/fly.md) — image guard, 60-minute snapshot, exec limits.
- [`compose/root.ts`](../../apps/gateway/src/server/compose/root.ts) — the start order (below).

## Invariants

- **Vaubaan Cloud is paused** (ADR [the-maintainers-gateways-run-on-one-docker-host-the-agent-drives-by-cli](../decisions/the-maintainers-gateways-run-on-one-docker-host-the-agent-drives-by-cli.md)): dalae, fiabilis-ai-dev and the OAuth broker run on vps-rp ("The host vps-rp" below), there is no dogfood, and this repo's agent drives them by CLI, never through a Vaubaan gateway. Every Fly step of this handbook stays as written, for Cloud's restart.
- **Who does what** (Vaubaan Cloud, paused). This repo's agent: code, CI, the `v<version>` tag, the catalog PRs prepared, the `fly` commands written for the operator. The operator: decides there is a release, merges the catalog PRs, gives each go, runs `fly` on the dogfood, approves the staged npm versions with 2FA, approves each `exec_machine`. The cloud project: deploys the client gateways through its Fly plugin mission (`create_snapshot`, `create_machine` for the dry run, `deploy_image`, `update_machine`) — since 2026-12-17, not yet proven on a real release.
- **The dogfood is never reachable by a mission** (Vaubaan Cloud, paused; no dogfood since 2026-12-30): `vbn-dogfood` is its own self resource ([ADR](../decisions/self-resources-never-reachable-by-a-mission.md)), and the cloud project's mission is served by the dogfood. The operator updates it by hand. Do not propose an exception.
- **Nothing happens on a gateway without the operator's go**, one gateway at a time, one go each — except a dev gateway's redeploy to a commit of main; restoring its store stays under the go (P1018).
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

- Vaubaan Cloud (paused): the cloud project's Fly account, setting "Images machines may run" = `ghcr.io/vaubaan/gateway,ghcr.io/vaubaan/oauth-broker,registry.fly.io/vbn-images` (plugin default: `ghcr.io/vaubaan/gateway` only).
- Fly cannot pull the private GHCR image (no registry credential on a machine): the image is copied by digest to `registry.fly.io/vbn-images` (an empty Fly app used as a registry name) by `copy-gateway-image.yml` of vaubaan/cloud, on the pin PR its `gateway-release-pin.yml` opens. Wait for it and note the **digest**.
- No `fly.toml` in this repo: the apps' Fly configuration lives on Fly.
- Handing over to the cloud project: `vaubaan-msg` (skill). The request stands alone: image version and digest, gateways, the release's migrations and dry-run command, what the report must show, the go criterion, the key test, the rollback.

## Procedures

### Per gateway on Fly (Vaubaan Cloud, paused; placeholders only: no machine id, volume id or private URL in the repo)

1. Snapshot: `fly volumes snapshots create <volume> -a <app>`.
2. Optional backup: `fly ssh console -a <app> -C "vaubaan-entrypoint node /app/apps/gateway/backup.mjs"` — unencrypted, keep the master-key versions it prints ([store](store.md#backup)).
3. Dry run with the new image on a copy (a one-off machine on a volume restored from the snapshot, same app only): the release's command with `--dry-run` / `--db <copy>` ([labels-migration](labels-migration.md#dry-run-before-the-deploy)).
4. The report goes to the operator; STOPPED or an unexplained widening blocks. The operator gives the go.
5. Switch: `fly machine update <machine> -a <app> --image registry.fly.io/vbn-images@sha256:<digest> --wait-timeout 600`.
6. Logs: `fly logs -a <app> --no-tail`; read the start report (widenings are the owners' to tighten).
7. Each mission key answers one call as before — by its holder; no tool can do it.
8. Rollback: fix forward; or the previous image on the copy, `restore.mjs <store dir>/pre-migration/<copy>.sqlite --force` ([store](store.md#go-back-after-an-upgrade)); or restore the snapshot.

### The host vps-rp (ADR [the-maintainers-gateways-run-on-one-docker-host-the-agent-drives-by-cli](../decisions/the-maintainers-gateways-run-on-one-docker-host-the-agent-drives-by-cli.md))

One Docker host runs every instance of the maintainers: a Compose project per gateway
([`compose.yaml`](../../deploy/dev/compose.yaml)), one for the OAuth broker
([`broker.compose.yaml`](../../deploy/dev/broker.compose.yaml)) and one for the TLS proxy
([`proxy.compose.yaml`](../../deploy/dev/proxy.compose.yaml), Caddy, the only one to publish a
port, 443 alone, [`Caddyfile`](../../deploy/dev/Caddyfile)), all under `deploy/dev/`. They meet on the
Docker network `vaubaan-edge`, which the proxy's project creates, so the proxy starts first; its
fixed address on it, `172.30.254.2`, is every gateway's `VAUBAAN_TRUSTED_PROXIES`.

1. **Under `/srv/vaubaan` on the host**, outside the repo, mode 600 for the env files:
   `instances/<instance>/gateway.env` (the keys of `deploy/config/.env.example`: the master key and
   its version, `VAUBAAN_TRUSTED_PROXIES=172.30.254.2`, never `VAUBAAN_CLIENT_IP_HEADER` nor
   `VAUBAAN_STORE_PATH`, which the compose file sets), `broker/broker.env` (`OAUTH_BROKER_PLATFORM=unattested`,
   `OAUTH_BROKER_CONFIG` with `http_port` 8080, the three `OAUTH_BROKER_SECRET_*`) and
   `caddy/sites/<name>.caddy`, one per public host: `<host> {` `import gateway <instance>` `}`,
   or `import broker` for the broker's; the Caddyfile and the site files readable by others (644, a
   directory 755: the proxy's root has no capability to bypass modes). The scripts write `trees/<commit>/`, `plugins/<commit>/`
   and each instance's `current` and `previous`.
2. **The agent deploys from its own checkout**: [`send.sh`](../../deploy/dev/send.sh) `gateway <commit>
<instance>...` refuses a commit that is not on `MAIN_REF` (a GitHub remote's main, never the
   dogfood's door), sends `git archive <commit>` (which stamps the commit `/healthz` names) to
   `$VPS_USER@$VPS_HOST`, then runs that tree's [`host.sh`](../../deploy/dev/host.sh) `deploy` there;
   `send.sh broker <version>` sends the tag `oauth-broker-v<version>` and starts the broker built
   from it. `host.sh status`, `rollback <instance>` and `prune` run over `ssh`.
3. **`host.sh deploy`**, under the host's lock, builds once per commit the image
   `vaubaan-gateway:dev-<commit>` and the plugins directory (`npm run plugins:pins` in a container
   of the Dockerfile's base image), then takes one instance at a time: the new pair up, its
   healthcheck passed, `/healthz` naming the commit (short, a prefix of the sha). On a failure it
   starts the previous pair again (exit 2) and stops before the next instance, unless the new image
   wrote a pre-migration copy: the previous pair cannot open a migrated store, so it is not started,
   the new one is left running or stopped (never a restart loop), exit 3. A previous pair that fails
   too is exit 3 as well: a restore, under the operator's go ("A dev gateway", point 4).
4. **What the host needs**: Docker Engine with BuildKit and Compose v2; 443 open and 80 closed (Caddy
   takes its certificates by TLS-ALPN; a site file goes in only once its DNS points at the host),
   22 to the agent; a user in the `docker` group whose key the agent holds. Nothing pulls from GHCR: both
   images are built on the host.
5. **The agent's credentials**, in its environment, never in the repo: a fine-grained GitHub token
   per repository (`GITHUB_TOKEN_VAUBAAN_GATEWAY` for this one, read by a git credential helper
   scoped to `https://github.com`), `CLOUDFLARE_DNS_API_TOKEN` (DNS of `vaubaan.app` only); for
   `send.sh`, `VPS_HOST=vps-rp` (an `~/.ssh/config` alias), `VPS_USER`, `MAIN_REF=origin/main`
   after a `git fetch origin`; the key in `~/.ssh`, the host's in `known_hosts`.
6. **Moving a gateway from Fly** (done 2026-12-31 for dalae and fiabilis-ai-dev, each on the
   operator's go): the DNS TTL down to 60 first; the `VAUBAAN_*` of the Fly process
   (`/proc/<next-server>/environ`, by `flyctl ssh console --pty=false`) piped into the host's
   `gateway.env`, never shown. Then, so that no write is lost and the store never runs in two
   places: `kill -STOP` of `next-server`, a `VACUUM INTO` a file of `/tmp` (not the volume) with its
   `integrity_check`, tarred with `/data/plugins` and streamed to the host, its sha256 equal on Fly,
   on the agent's side and on the host; `flyctl machine stop`, then `flyctl machine update
--autostart=false --skip-start --yes` (a stopped machine otherwise starts on a request). On the
   host the tar goes into the instance's data volume as `gateway.db`, the image of the release Fly
   ran starts (`/healthz` names it), the DNS record becomes an A record to the host, and only then
   the site file goes in and Caddy reloads (a certificate asked earlier fails and counts against
   the ACME limit). The move and a jump to main never come together.
7. **Two copies of a store never run at once**: each refreshes the same OAuth tokens, a service
   that rotates its refresh tokens (Miro) keeps only the last one, and the other copy's account
   turns `expired`. Going back after a start on the host means comparing the stores before
   starting the Fly one again.
8. **Going back**, per gateway: the DNS record back to a CNAME to `vbn-<instance>.fly.dev`,
   `flyctl machine update <id> --autostart=true --skip-start --yes`, `flyctl machine start <id>`,
   then `docker compose stop` of the instance on the host; what the host wrote since the copy is
   lost. For the broker: the record back to `vaubaan-oauth-broker.fly.dev` (it keeps no state; its
   Fly machine runs until the operator's go stops it).
9. **What a first start shows, and what it does not**: the account refreshes follow each account's
   own due time (hourly, from its last refresh or its token's expiry), not the start; a restart
   triggers none. The broker serves only the providers its `OAUTH_BROKER_CONFIG` names (`google`,
   `microsoft`): another OAuth service (Miro) refreshes with the service directly, so a broker
   move is checked on a Google or Microsoft account's refresh, its `credential refreshed` matching
   a `POST /token` 200 in the broker's log. A refresh failure Fly showed at the same time (same
   service, same error: the store's `accounts.metadata_json` `discovery` says it) is not a fault
   of the move.

### A dev gateway (ADR [a-dev-gateway-pins-main-s-plugins-and-runs-main-s-image](../decisions/a-dev-gateway-pins-main-s-plugins-and-runs-main-s-image.md); intent [run-a-dev-gateway-that-follows-main](../intents/run-a-dev-gateway-that-follows-main.md))

None of the release steps above applies to it: its image is built from main and its plugins
directory is written from main by `npm run plugins:pins -- --out <dir>`, mounted read-only on
`/plugins` by [`deploy/dev/compose.yaml`](../../deploy/dev/compose.yaml) (its header has the
commands). dalae and fiabilis-ai-dev are dev gateways (P1015), redeployed by this repo's agent on
vps-rp ("The host vps-rp" above). dalae holds a client's data and credentials, so whoever merges
on main runs code beside them (P1016).

1. **Main only, never a branch**: a branch's migration renumbered before main stops the next start,
   and going back to main is a downgrade the store refuses.
2. **The image and the plugins directory are one pair**, both of one commit: going back is the
   previous image with the previous directory, never one of them alone (a newer pin may need the
   newer SDK, and `vaubaan` and `ssh` follow the image).
3. **`/healthz` names the commit** only when the build context was stamped: `git archive` does
   it (what `send.sh` sends), or `scripts/stamp-commit.sh` on a checkout before `docker build`
   (`.dockerignore` drops `.git`; unstamped, it reads `unknown`). The build needs BuildKit (`RUN --mount` for the build secrets).
4. **A start refused by a migration** stops before serving, changes nothing and writes no copy
   (the restart loop keeps the three copies); the log says `was applied with a different content`
   or `database carries migrations this image does not know`, and `host.sh` serves the previous
   pair again (exit 2), or says it fails too (exit 3). The restore waits for the operator's go
   (P1018), then on the host: `eval "$(/srv/vaubaan/bin/host.sh env <instance>)"` (the Compose
   variables of its current pair), `docker compose stop`, `docker compose run --rm --no-deps
gateway ls /data/pre-migration`, and the newest copy whose `<from>` is below the refused
   migration (it records only migrations main ships) goes back with `docker compose run --rm
--no-deps gateway node apps/gateway/restore.mjs /data/pre-migration/<copy>.sqlite --force`.
   Then `docker compose up -d --wait` (exit 3), or `send.sh gateway <commit of main> <instance>`
   (a migration main rewrote). Everything written since that copy is lost, on dalae a client's
   data; the store it replaced stays as `<name>.replaced-<time>`.
5. **No copy below it** (three are kept): restore a snapshot or a backup made before that
   migration.
6. **A pin that fails its checks** stops the start (exit 78), as any pin: whoever restarts the
   instances goes back to the previous pair and stops before the next instance.

### A release that changes the SDK major

1. The catalog first ([plugin-loading](plugin-loading.md), "An SDK major needs the catalog first"): toolchain PR, then the entries PR, merged and published.
2. Then `npm run release:prepare -- <version>` reads that day's index: `catalogVersionsFrom` ([`release-catalog.mjs`](../../scripts/release-catalog.mjs)) refuses an entry whose SDK range this release does not run — any entry on the old major once `SDK_CONTRACT_SINCE` moves.
3. npm kit: `publish-plugin-kit.yml` only stages; the operator approves with 2FA. SDK first, then the CLI once `plugins/_template` is on the new SDK (the CLI build copies it).
4. Same day: catalog, gateway release, gateways updated — a gateway on the old SDK cannot install the republished plugins.
5. When the release breaks the agent contract, on Vaubaan Cloud (paused): client gateways before the dogfood, which served the cloud mission.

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

### Migration 0083's only source

The frozen inputs of migration 0083 (`apps/gateway/migrations/inputs/0083/inputs.json`) are its
only source: the plugins' `porting/` folders, `live-inputs.ts` and the `freeze` command of
`apps/gateway/scripts/write-migration-0083.ts` went at step 17b, with the 5.x kit. `write` still
regenerates the migration from that copy alone, `generated.test.ts` requires the migration's exact
bytes (Refacto, 2026-12-21), and `merged-pairs.test.ts`, the guardian of 0083's merges, reads the
`most_permissive` and `grant_with` pairs from that copy: no sample of a plugin of the repository
may reach an action of a pair without its partner (Refacto, 2026-12-22; it stays after the tag).
