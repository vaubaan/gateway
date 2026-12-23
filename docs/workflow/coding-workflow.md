---
title: Coding workflow
tracks:
  - .github/
  - scripts/
  - package.json
  - .husky/
  - CONTRIBUTING.md
  - CHANGELOG.md
  - deploy/docker/Dockerfile
  - deploy/compose.yaml
  - .gitattributes
last_reviewed: 2026-12-22
---

# Coding workflow

Trunk-based on `main`. One developer and the agents of several parallel conversations work on short
branches named after their intent; the agent checks its own work on its machine, then moves
`main` forward itself: CI runs for releases only. Nobody reviews a pull request, and none is opened.
Releases are tags a maintainer pushes on `main`, or on a `release/*` branch (below). Decision:
[repository-layout-and-contribution-workflow](../decisions/repository-layout-and-contribution-workflow.md).
v4 documents are deleted; git and the tag `v4-final` are the archive.

## CI pipeline

- The [workflows](../../.github/workflows/) state their triggers and steps in their header comments.
  `scorecard.yml` publishes the OpenSSF Scorecard of the repository weekly and on every push to
  `main` (the README's badge).
  A manual run of `ci.yml` adds the job `coverage`: the test report (lines covered per area, slowest test
  files) in the run's summary, information only.
  `desktop.yml` builds the macOS app on macOS runners and the Windows installer on a Windows
  runner when `apps/desktop/` changes on `main`, or by hand on any branch
  ([desktop-app](../handbook/desktop-app.md)).
  `ci.yml` runs its checks as parallel jobs (`plan`, then `static`, `types`, `lint`, `sast`,
  `unit` in four parts, and `e2e`), so a run lasts as long as its longest job; the job `audit`
  sums them up ([ci-in-parallel-jobs-and-one-verdict-per-commit](../decisions/ci-in-parallel-jobs-and-one-verdict-per-commit.md)).
  Required check: the job `audit`. A new check is a job or a step of the job of its kind, and
  `audit` lists every check job in its `needs`. Locally, `npm run check:changed` checks only the change: what the working tree and the
  index hold against `HEAD`, so a commit already made is not checked again (type-check of the
  touched workspaces and their dependents, ESLint and Prettier on the changed files, the Vitest
  tests related to them and those that run the changed code in a child process,
  `SPAWNING_TESTS`, the harness linters, the Next build and its standalone tests when the
  build's inputs changed). `npm run check:changed -- --base origin/main` checks everything since
  the merge base, and adds the structural tests and, with Docker, Semgrep as CI runs it, which
  read the whole tree; `npm run ci` is the full run (lint only through the script: it needs the
  script's heap), about 30 minutes on a small machine.
- **The heaviest jobs run on the larger runner** `vaubaan-runner-16core-64GB` (16 cores, 64 GB),
  an organization runner hosted by GitHub: `types` and `lint` on every event but a pull request,
  `coverage` and `docker` (never on a pull request) always. Its minutes are billed, unlike those of
  the standard runners: a pull request (Dependabot's, an outside contributor's) keeps `types` and
  `lint` on `ubuntu-latest`, so no one outside the team spends them. Every other job stays on the
  standard runners: they last a minute or less, or, for `unit` and `e2e`, are already sharded.
  Tools that read the workflows learn the label from `.github/actionlint.yaml`. The runner's
  group must allow this public repository: otherwise its jobs wait queued, they do not fail.
- **CI runs for releases only** (Renaud, 2026-12-22): no push starts `ci.yml`, on a branch or on
  `main`. A branch reaches `main` once each of its commits passed the checks of what it changed
  (below): `git fetch`, rebase on `origin/main`, the related tests of the branch's files again
  when the rebase pulled in commits that touch them, then `git push origin HEAD:main`
  (fast-forward). Before a tag, the full check runs once on the release's commit
  (`npm run check:changed -- --base <the previous release tag>`, or `npm run ci`), then a maintainer runs `ci.yml`
  by hand (`workflow_dispatch`) on that commit: every check, `e2e`, `coverage` and `docker`. The
  release gates reuse that green run (`plan`, `scripts/ci-verdict.sh`); without one they check
  everything. No weekly run either: the larger runner's minutes are billed.
- **Before each commit**: the checks of what the commit changes, `npm run check:changed`, and
  `npx @vaubaan/harness lint`; never the full check, which runs once, before a release, followed
  by the release's CI (above). A test that times out under load (several worktrees testing on one
  machine) is rerun alone before concluding. A failing step names its exit code, the signal that
  stopped it or why it could not start: a step killed from outside prints nothing of its own.
- **Label `e2e`** a change to pages, components, styles, e2e tests or any plugin (the mission form
  is drawn from catalogs), or run `npm run test:e2e` locally.
- Service facts in handbooks, catalogs and plugins come from Context7 through the gateway's
  `context7` plugin, citing the pages it returned; a missing topic names the URLs fetched instead
  and is marked `_fallback: Context7 missing — check by hand at the next refresh_`.

### Dependency audit

- `scripts/audit-gate.mjs` gates `npm audit --omit=dev` against
  [the allowlist](../../.github/audit-allowlist.json): one GHSA id per package, a checkable reason,
  `review_by` at most a quarter after `reviewed`; a lapsed entry covers nothing. A registry outage
  is a warning on a merge, and fails a release run (a tag, or the `release` workflow): re-run it
  once the registry answers.
- When it fails: upgrade; without a fix, check reachability (`npm ls --all --omit=dev <package>`)
  and add an entry. Never raise the gated severities or drop the job.

### Security checks

- Security tools are supply chain too: never a third-party action; each is a release archive pinned
  by SHA-256 (`scripts/fetch-tool.sh`) or an image pinned by digest. Locally, the same `scripts/`.
- A true positive gets its own `fix(...)` commit with a test; a committed secret is **revoked at its
  issuer first**, history is not rewritten.
- A false positive is suppressed at the narrowest place with a checkable reason
  (`// nosemgrep: <rule> -- <why>`, a Trivy exception expiring within a quarter); never a directory
  or a severity raised. A fake secret in a test contains `0123456789`.
- The image installs Debian's security updates at its build. The CI `docker` job reuses cached
  layers, so it passes the day as `SECURITY_UPGRADE_DAY`: the upgrade layer is rebuilt every day,
  and the scan never judges an image that skipped a fix Debian has published. A release builds
  without cache.

### Dependency updates

- [Dependabot](../../.github/dependabot.yml) batches updates, each pull request costing a CI run;
  security updates need the repository setting on. A base image bump also updates the docs quoting
  the version, pushed onto its branch.

### Refreshing the security tools

- gitleaks, Trivy, actionlint and Semgrep are invisible to Dependabot. Quarterly: a release at least
  a week old, version and hashes changed together, new findings triaged in the same pull request.

## Env variants

- Local: `npm run dev`, or `npm run demo` (simulated services); `npm run capture` takes a
  read-only picture of every screen of a gateway (handbook screen-capture). e2e: the built app, `:memory:`
  store, simulated identity provider, mocked services. No test reaches a real service.
- Deployed instances run the released image on their operators' hosts
  ([`deploy/README.md`](../../deploy/README.md)). The commit they report comes from
  `apps/gateway/build-commit.txt` (`export-subst`, filled by `git archive`), never a build argument
  or platform variable (delete a leftover `GIT_COMMIT_SHA`).

## PR process

- No pull request for the developer and the agents: the agent checks the branch locally and
  merges it (above). A contributor from outside opens a pull request; it gets the same gate and a
  maintainer merges it.
- One intent or fix per commit on `main`, squashed, its message a Conventional Commit
  (`feat`, `fix`, `docs`, `refactor`, `test`, `ci`, `build`, `chore`, and `harn` for the harness's
  pillars and generated files).
- Every commit signed off (`git commit -s`, Developer Certificate of Origin, no CLA):
  `.husky/commit-msg` refuses a message without its `Signed-off-by:` trailer, and
  `scripts/dco-check.mjs` in `ci.yml` refuses an unsigned commit, merges excepted: those of a pull
  request, and on any other run (the one before a tag, the release gates) every commit since the
  last `v2.*.*` tag.
- A bullet under `## [Unreleased]` of `CHANGELOG.md` for a user-visible change.
- A mass change (a split, a rename across folders, a formatting pass) is announced first to the
  conversations working on the repository (`vaubaan-msg`), lands as one mechanical commit per
  file or folder, and no push carries 300 files or more.

## Branch model

- `main` is the trunk. Its protection refuses a force-push, a deletion and a merge commit (linear
  history), and asks for no pull request. Every release, the pre-releases included, is tagged on
  `main`, unless it must ship from an older tag than `main`'s head: then it is cut on a
  `release/<name>` branch off that tag, its fixes ported to `main` too, and tagged there.
  `release.yml` refuses a tag whose commit is on neither `main` nor an `origin/release/*` branch.
- A work branch is named after what it delivers, with the commit type as prefix:
  `feat/<intent-slug>` (the slug of its intent in `docs/intents/`), `fix/<what>`, `docs/<what>`,
  `refactor/<what>`, `test/<what>`, `ci/<what>`, `chore/<what>`, `harn/<what>` (harness pillars and
  generated files). One branch per intent; a conversation that moves to another intent starts
  another branch. A branch lives hours, not days: rebased on `origin/main` before every push,
  deleted once on `main`.
- A conversation's worktree starts on a provisional branch (`conv/<yymmdd-6hex>`, or
  `feat/<intent-slug>` when launched on a story). The agent renames it before its first push:
  `git branch -m <type>/<slug>`, suffixed `-2`, `-3` when the name exists locally or on `origin`.
  A branch already pushed under another name: push the new one, then
  `git push origin --delete <old>`. The next intent of the same conversation, once the first is
  on `main`: `git switch -c <type>/<slug> origin/main` in the same worktree. The platform reads
  the worktree's HEAD; ADR `the-agent-names-its-branch-after-the-intent` in `vaubaan/code`.
- These protections, the release tags' and the catalog's: `.github/settings/`, checked and
  reapplied by `scripts/github-settings.sh` (handbook [github-settings](../handbook/github-settings.md)).

## Release

### One version

- The root `package.json` `version` is the gateway's only version (`version-single-source.test.ts`).

### Versioning policy

Semver. **Breaking** = an installation that worked stops working, or works differently, without its
owner doing anything:

| Surface                 | Breaking (major)                                                                                 | Not breaking (minor)                      |
| ----------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| **Configuration keys**  | a key removed or renamed; optional made required; a default or format changing an existing setup | a new optional key; a new accepted value  |
| **Refusal codes**       | a code removed, renamed or given another meaning; a cause answered with another code             | a new code for a new cause                |
| **Plugin SDK contract** | an export changed so a plugin that compiled and loaded no longer does                            | a new optional member; a new helper       |
| **Catalog ids**         | a service id, tool name or macro-action id removed or renamed (a risk id never is)               | a new service, tool, risk or macro-action |

- Also covered: both MCP doors and the OAuth endpoints, `/healthz`, the image's promises (uid 10001,
  `/data`, the port, exit code 78); a release that cannot migrate the store itself. Not covered:
  interface wording, logs, internal packages.
- A fix is a patch, even one refusing what was wrongly allowed (`### Security`). A plugin major
  needs a gateway major, unless the stricter classification is a security fix. Pre-releases
  (`-alpha.N`, `-beta.N`, `-rc.N`) never move `latest`.

### Cutting a release

1. Refresh the base images, then `npm run release:prepare -- <version>` on a branch (it also writes
   `apps/website/src/content/releases.json`, the released gateway and plugin versions of the
   versions feed, and the image version in the site's "on your computer" page, whose `docker run`
   names it: a pre-release has no alias), pull request `chore(release): <version>`, merge once green.
   It refuses a catalog that lags the repository: a plugin of `plugins/` the index does not list,
   or lists at an older version than its `package.json` (the compiled `vaubaan` and `ssh` aside):
   publish it in the catalog first, then run it again.
2. Before the tag, `ci.yml` run by hand on the release commit, green (above), and
   `npm run release:check-pins` on it: it downloads every version
   `catalog-versions.json` pins, checks its sha256 and the catalog's signature, and loads it with
   this release's SDK, as a start would. Every line must read `ok`; a `REFUSED` one is fixed in
   the catalog and `release:prepare` run again (R1, 2026-12-19: alpha.52 pinned Brevo and Resend
   1.0.0, which its SDK 5.1 refused, and dalae's start stopped).
   A release branch cut from an older tag that runs the same SDK is checked from main:
   `npm run release:check-pins -- --catalog-versions <its catalog-versions.json>`.
3. Only a maintainer tags, by hand: `git tag -a v<version> -m "Vaubaan Gateway <version>" <commit>`,
   `git push origin v<version>` publishes. A failed job is re-run; a version tag never moves.
4. The tag's run also builds the macOS app (`desktop.yml`, called by `release.yml`) and attaches
   `Vaubaan-<version>-arm64.dmg` and `-x64.dmg` to the release once it exists, signed and notarized
   only; without the Apple secrets they stay artifacts of the run. The Windows installer
   `Vaubaan-<version>-x64-setup.exe` is attached unsigned, for internal testing
   ([ADR](../decisions/windows-app-is-a-per-user-nsis-installer-signed-later.md)); a failed
   Windows build leaves the Mac's files attached. A failed app build never holds the image's
   release back: run `desktop.yml` by hand, then `gh release upload`.
5. Rollback: no downgrade (an older image refuses a newer database): fix forward, or start the
   previous image on the copy the upgrade left in `pre-migration/` beside the store
   (`restore.mjs <copy> --force`, handbook [store](../handbook/store.md)).
6. Moving the hosted gateways to the new image (who does what, per-gateway migration, SDK-major order):
   handbook [gateway-release-and-migration](../handbook/gateway-release-and-migration.md).

#### The hosted console pins each release from it

vaubaan/cloud pins a gateway release by itself: it polls `vaubaan.com/versions.json`, and for a
new `gateway.latest` `X` it takes the image tagged exactly `X` on GHCR only once that image's
build-provenance attestation names the signer workflow `.github/workflows/release.yml` and the
source ref `refs/tags/vX`. Renaming or moving `release.yml`, dropping the attestation, or changing
the `vX` tag or the `X` image tag breaks the console's pin: tell cloud before such a change.

#### On a private repository

- No arm runner nor artifact attestation on this plan: a release ships `linux/amd64` only,
  unattested, and its notes say so.

### Plugin releases

- A plugin version is released by the catalog alone, never by the gateway's repository (ADRs
  [plugins-installed-when-first-needed](../decisions/plugins-installed-when-first-needed.md),
  [plugin-catalog-rebuilt-from-source](../decisions/plugin-catalog-rebuilt-from-source.md),
  amendment 2026-11-19): bump the plugin's version here (package.json, `definePlugin`, the
  lockfile entry), CHANGELOG, an entry in `apps/website/src/content/advisories.json` when it fixes
  a security issue; push to main; then a pull request on `vaubaan/gateway-plugins` moves its
  declaration to the new `version` and `commit`. Once merged, the catalog rebuilds, signs and
  publishes `<id>-v<version>` and its `index.json` (GitHub Pages), which every instance reads at
  its next versions check. Nothing else in this repository moves.
- [`catalog-versions.json`](../../apps/gateway/src/server/plugins/catalog-versions.json) — the
  catalog versions a gateway release knows, `{ name, version, sha256 }` — is written by
  `npm run release:prepare` from the catalog's index of that day (`--catalog-index <file or URL>`
  to read another): the fallback when an instance cannot read the index, and what a start
  installs for the plugins its accounts need. `releases.json` takes the index's versions too, for
  gateways released before the index. Nothing of it is preinstalled. A plugin bumped here is
  therefore published in the catalog **before** the release that carries it: `release:prepare`
  refuses an index older than the repository, and `release:check-pins` loads every pinned version
  with the release's SDK before the tag (see "Cutting a release").

### The plugin kit

- `@vaubaan/plugin-sdk` and `@vaubaan/plugin-cli` are published to npm by
  [`publish-plugin-kit.yml`](../../.github/workflows/publish-plugin-kit.yml), on a tag
  `npm-plugin-sdk-v<version>` or `npm-plugin-cli-v<version>` (a plugin has no tag here: the catalog
  releases it). Bump the package's `version`, CHANGELOG, merge, then a
  maintainer pushes the tag on the merged commit. The SDK goes first when the CLI needs its new
  version: the job refuses a CLI whose SDK is not on npm.
- Before publishing, the job runs `scripts/plugin-kit-smoke.sh`: both packages packed, installed
  in an empty folder, `vaubaan-plugin init`, then the new project's `npm run check`, `try` and
  `build`. Run it locally after any change to the kit's packaging (about 15 seconds).
- No token: npm **trusted publishing**, **staged**. On npmjs.com each package names this
  repository and `publish-plugin-kit.yml` as its trusted publisher with **no allowed action
  checked** ("Allow npm publish" and "Allow npm dist-tag" left off): the workflow may only
  `npm stage publish`. A staged version stays hidden until a maintainer approves it with their
  second factor, on npmjs.com (the package's staged versions) or with `npm stage list <package>`
  then `npm stage approve <id>` (npm 11.15 or later); the job's summary says what to approve.
  "Publishing access" requires two-factor authentication and disallows tokens.
- npm declares a trusted publisher only for a package that exists: the first version of each
  package was published by hand on 2026-11-18 (`@vaubaan/plugin-sdk` 0.9.4,
  `@vaubaan/plugin-cli` 0.1.0, by `dev-vaubaan`). A new package of the kit starts the same way:
  `npm pack --workspace <package>`, `npm publish <tarball> --access public` from a maintainer's
  login, in a real terminal (the browser's second-factor prompt needs one), then the trusted
  publisher declared as above.

### The OAuth broker's image

- A release of its own: a maintainer pushes `oauth-broker-v<version>` (the version of
  `apps/oauth-broker/package.json`, a commit on `main`);
  [`oauth-broker-image.yml`](../../.github/workflows/oauth-broker-image.yml) refuses anything else,
  and publishes nothing unless two builds give the same digest. Never marked latest; the gateway's
  `release.yml` ignores these tags.
- A broker release reaches instances only through a gateway release adding its digest to
  `broker-measurements.json`. Procedure and verification: handbook
  [oauth-broker](../handbook/oauth-broker.md).

### Preview image

- [`preview-image.yml`](../../.github/workflows/preview-image.yml) pushes
  `ghcr.io/vaubaan/gateway:preview-<8 characters of the sha>` for dry runs only (a migration tried on
  copies of client stores), never deployed on a client gateway and never a release: a maintainer
  dispatches it on `main` with `sha` set to the commit, which need not be on `main`.

### Refreshing the base image digests

Monthly (Dependabot), before every release, and on a Node 26 or Debian security release. Today:
`node:26.15.1-bookworm-slim` and `caddy:2.11.9-alpine`.

1. `docker buildx imagetools inspect node:<version>-bookworm-slim`: the digest of the
   multi-architecture index (amd64 and arm64 listed), never one platform's. Same tag, other digest:
   the pin is behind.
2. Change version and digest together, and where `deploy/README.md` and this section quote it;
   `npm run docker:build && npm run docker:smoke && npm run test`.
3. A Node major is at least a minor release, moving `node-version`, `engines.node` and `@types/node`
   with it.
4. `apps/oauth-broker/Dockerfile` uses the same `node` reference (its own test holds them equal): a
   new base is a new broker measurement, so a broker release follows.
