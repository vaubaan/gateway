---
title: Git remote
tracks:
  - apps/gateway/src/server/git/
  - apps/gateway/src/app/git/
  - apps/gateway/src/proxy.ts
  - packages/plugin-sdk/src/git/
  - plugins/github/src/
  - apps/gateway/src/server/store/repositories/pending-refs.ts
last_reviewed: 2026-12-25
---

# Git remote — handbook

`/git/<service>/<owner>/<repo>.git`, the second door of the execution surface:
plain git with a mission key. Spec: [vaubaan-gateway](../spec/vaubaan-gateway.md)
§2.4, §4.1 ter; ADRs [gateway-as-git-remote](../decisions/gateway-as-git-remote.md),
[protocol-doors-belong-to-the-host](../decisions/protocol-doors-belong-to-the-host.md);
plugin: [services/github](services/github.md).

## Start here

- [`git/door.ts`](../../apps/gateway/src/server/git/door.ts) — path, service, Basic key, admission, dispatch.
- [`git/push.ts`](../../apps/gateway/src/server/git/push.ts) — the push steps, in order.
- [`plugin-sdk/src/git/`](../../packages/plugin-sdk/src/git/) — pkt-line, advertisement, bounded pack reader.
- [`github/src/git-review.ts`](../../plugins/github/src/git-review.ts), [`git-moves.ts`](../../plugins/github/src/git-moves.ts) — what GitHub is asked.

## Invariants

- Nothing is stored but rows of temporary refs: the fetch pack is streamed,
  the service credential lives in memory for the request, the mission key is
  never logged nor sent upstream.
- A push is decided before any byte leaves: `pushRisk` (one risk or a list,
  any of which lets the push through: GitHub names `git-push` and
  `git-push-tag`, the classification then decides each ref) before a write
  credential exists, then the budget preflight and the pack inspection, before
  the pack is stored at GitHub.
- One `github__git_push` call carries every ref: one decision, one request
  when gated, one audit entry; every ref is refused when one is. The pack
  inspection's workflow paths are unioned with the review's
  (`withInspection`): neither can make a push look smaller.
- A written ref's commits come from the pack or a branch the mission reads
  (risk model §2.1; ADR amendment 2026-12-23). `gitRemote.provenance` walks
  the pack before the store; the branches it names are the update's `reads`,
  `read-code` parts of the same call, decided after the workflow precheck
  (`Push.trace` in `git/push.ts`) and unioned into the final call by `withInspection`.
  The exemption is the written branch's own history, read from its head at
  GitHub, never from the client's `old`. A commit traced nowhere, or a bound
  passed (250 commits, 20 compares), stops the push with nothing stored.
- Fail closed on the wire: every capability asked must be one the door
  advertised. Never advertised: `atomic`, `push-options`, `push-cert`,
  `report-status-v2`.
- Admission is the MCP door's `MissionAdmission`, sharing its surface window
  `mcp:mission:<id>`.
- The door is the host's; any number of plugins declare `gitRemote`, each
  reached only under its own id (`PluginRegistry.gitRemoteOf`). An unknown
  `<service>`, or one without `gitRemote`, is a `404` before the key is read;
  a mission without an account on it is refused by the resource stage,
  audited like any call. `repositoryOf` receives the path after the service
  segment, `.git` removed.
- A GitHub mission holds branches (`owner/repo:branch`, GitHub 6.0.0): the remote
  is served for a repository when the mission holds a branch of it (`topRefOf`
  in `git/scope.ts` and the kit's remotes), and each pushed ref is judged on its
  branch; a tag push names a commit and is repository-wide (risk model §7.4).

## Traps

- The Next proxy's matcher excludes `/git/`: it would buffer and cut packs. The upload link's
  `/upload/` is excluded for the same reason ([upload-link](upload-link.md)).
- GitHub's compare API lists at most 300 files and gives no further page of them. A ref
  reaching 300 is refused unless the GitHub account's setting "Files a push may change"
  (`push_review_max_files`, `github/src/settings.ts`, 300 to 5000, read at each push) allows
  more; the review then lists the paths itself from the merge base's tree and the head's
  (`GithubRest.changedPaths`, two `?recursive=1` reads), and a tree GitHub truncates refuses the
  push. Commit bounds do not move with it.
- Every URL the instance gives (catalog `git_remote`, kit, the GitHub card of the mission page,
  Reference) comes from `gitRemoteBase` / `gitRemoteUrl` in `git/paths.ts`
  (the catalog's through `ExecutionModuleDeps.gitRemoteUrl`, passed in by
  `compose/wire-modules.ts`: `execution` does not import `git`);
  the kit's `insteadOf` maps the plugin's prefix to `<instance>/git/<service>/`.
  A kit taken before the service segment (2026-11-02) points at
  `/git/<owner>/…` and gets a `404` naming the remotes served: take the kit
  again.
- A POST whose body is a lone flush packet is git's credential probe: `200`
  after admission, not audited.
- `no-thin` is advertised so the inspection reads every object; a thin pack
  anyway counts what it cannot resolve as a workflow change. A gzip-encoded v2
  body is not read and counts as a transfer.
- Temporary refs `refs/vaubaan/<random>` carry no mission id (every reader of
  the repository can list them) and are hidden from every listing. Cleanup has
  its own 60 s deadline, never the request's signal; a row goes only once its
  ref is confirmed gone. On `approval-required` they stay until the request
  expires.
- The review's base is what no branch of the mission already holds (its
  candidates are the mission's branch heads, `missionBranchHeads`), and always
  the default branch for a create. A repository with no branch at all (created without a
  README) still names a default branch at GitHub (`main`) that does not exist:
  comparing with it answers 404, which used to refuse the first push as
  "no history in common". With no `refs/heads/*` at GitHub, a create is
  reviewed against nothing — every commit of its history, every path of its
  tip's tree (`?recursive=1`) — under the same 100-commit limit and the account's file limit.
  An empty initial commit (`--allow-empty`) has git's empty tree
  (`4b825dc6…`): it counts no file and GitHub is not asked to list it.
- A push's creations are read on the refs GitHub advertises (`TemporaryRefs.advertised()`,
  `command-list.ts` `provisional()`), never on the old id the client sends: a ref GitHub
  holds is never a creation. If they cannot be read, the push stops with nothing stored. An
  allowed push that creates a branch schedules the account's discovery (`push.ts`,
  `discoverCreated`); a push refused on a branch GitHub holds but the account does not list
  yet starts it too, asks nothing, and says to push again in a few seconds. The reject line
  names the type the call named (`words.ts`): "does not reach a branch".
- A branch the push creates counts as protected until that discovery lists it (GitHub 9.0.0,
  P934): its parts carry `name` and `protection: protected`, so the default rules put it in
  Protected whatever its name, and its write is `github.protected-branch-write`, which
  `github.branch-write` does not grant. A mission holding only working-branch labels cannot
  create a branch by `git push`: it creates it with `create_branch` (recorded `protected` until
  discovery too, about a second), then pushes. Classic protection by pattern cannot be read for
  a branch that does not exist yet, hence the strict case; the first push of an empty
  repository is the same create.
- "No history in common" is a 404 of the compare API: a history that shares
  no commit with the base. The refusal tells the agent to fetch the branch
  and rebase onto it; it is never lifted, because no base means no diff to
  review against an existing branch.
- Force and delete are one receive-pack command with an empty pack, a
  compare-and-swap under GitHub's ref lock; refs move one by one, reported per
  ref like git without `--atomic`.
- GitHub declares no `admitPush` (it cannot know a pasted token's
  permissions): GitHub's own refusal is named on the ref.
- The in-flight bound (2 pushes per mission) and the relay job are
  single-process. Git LFS answers `501`.
- Bytes on the audit entry (Activity's Overview) come from the git pipeline's
  `gitMeter`: a relayed fetch resolves with `{ sent_bytes, relayed_bytes }`
  (git's request counted through `counted`, the pack through `observed`); a
  push carries its pack's size as `payload_bytes`, its result counted as
  JSON. The pack stored at GitHub before the decision is counted on the push's
  entry only when the push is allowed. A ref listing is not a call and counts
  nothing.

## Outside the repo

- Railway (checked 2026-10-14): a body must finish uploading in 5 minutes, a request lasts at most
  15; 200 MB in 5 minutes is about 5.5 Mbit/s — size `git.max_pack_mb` and
  `git.request_timeout` to the host.

## Debug

- `GIT_TRACE_CURL=1 GIT_TRACE_PACKET=1` shows what the door answered; the key
  appears as a Basic header — never paste such a trace.
- Instance logs: `git push` / `git fetch` (mission, token prefix, outcome,
  refusal code), `temporary refs not deleted at the service`.
- Leftover `refs/vaubaan/*` → rows and deadlines in `git_pending_refs`;
  `root.git.sweeper.runOnce()` sweeps now.
