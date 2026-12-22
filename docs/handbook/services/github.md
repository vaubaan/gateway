---
title: GitHub plugin
tracks:
  - plugins/github/src/
  - plugins/github/README.md
last_reviewed: 2026-12-23
---

# GitHub plugin — handbook

`@vaubaan/plugin-github`: repositories, pull requests, issues, releases, workflow runs and logs,
commit statuses, starting, re-running and cancelling workflows (6.1.0, verb Run CI), a run's
artifacts listed, read and deleted (6.2.0), deployments and environments read and a run waiting
on an environment approved or rejected (6.3.0), the repository's Actions secrets and variables
(6.4.0, under Administer), one release read, edited, published and its files uploaded or
deleted (6.5.0, under Ship), and the instance's git remote ([git-remote](../git-remote.md),
[gateway-as-git-remote](../../decisions/gateway-as-git-remote.md)). One account is one
repository and a fine-grained personal access token made for it
([token first](../../decisions/one-place-to-authorize-services-token-first.md), amendment
2026-11-16); a mission holds **branches** of it (6.0.0, rules in
[risk model §7.4](../../spec/gateway-risk-model.md)); its root, the account itself, is the
**whole repository** (7.0.0, SDK 5.0). No risk is label-scoped. Rules common to every plugin: [services README](README.md).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
whole repository  · root, the account itself
│  ▸ Read PRs, reviews, issues, comments, releases, workflows, runs and job logs, commit statuses, deployments, environments, secret names, variables
│  ▸ Read commits by id, tags, the branch list; clone or fetch with git
│  ▸ Global GitHub search (code / issues, beyond the mission resources)
│  ▸ Open or edit a pull request
│  ▸ Comment on an issue or PR, or reply to a code comment
│  ▸ Add labels to an issue or PR
│  ▸ Edit the title, body or type of an issue
│  ▸ Create a release (potentially public publication)
│  ▸ Delete a release
│  ▸ Edit a release (notes, name, prerelease flag)
│  ▸ Publish a draft release
│  ▸ Upload a file to a release
│  ▸ Delete a file of a release
│  ▸ Push or delete a tag with git
│  ▸ Push a tag with git through the gateway
│  ▸ Move a tag with git (force-push)
│  ▸ Set a repository secret
│  ▸ Delete a repository secret
│  ▸ Create or update a repository variable
│  ▸ Delete a repository variable
└─ branch  · sorted by rules on name (`feat/*`) or by hand
      ▸ Read a branch: files, commits, protection, run artifacts
      ▸ Create/modify branches under feature/*, fix/*, chore/*, …
      ▸ Push with git through the gateway
      ▸ Bulk multi-file push (push_files)
      ▸ Propose a branch into another
      ▸ Delete a branch with git
      ▸ Force-push (rewrite the history of a branch)
      ▸ Write on main / master / release-* (direct commit OR PR merge)
      ▸ Start a workflow on a branch (workflow_dispatch)
      ▸ Re-run a workflow run, or only its failed jobs
      ▸ Cancel a workflow run
      ▸ Delete an artifact of a workflow run
      ▸ Approve or reject a run waiting on an environment
      ▸ Modify branch protection
      ▸ Modify a GitHub Actions workflow (.github/workflows/*.yml)
      ▸ Uncategorized GitHub write (fallback)
```

<!-- resource-tree:end -->

## Start here

- [`src/scope.ts`](../../../plugins/github/src/scope.ts) — the account's repository and the
  branches shown (`GithubScope`), the default branch, the "not served"
  sentence (`NOT_ONE_REPOSITORY`).
- [`src/call.ts`](../../../plugins/github/src/call.ts) — every grammar and `readGithubCall`, shared
  by classify and the dispatcher; the CI reads (runs, jobs, logs, statuses) in
  [`src/ci-call.ts`](../../../plugins/github/src/ci-call.ts), the CI acts (start, re-run, cancel) in
  [`src/ci-act.ts`](../../../plugins/github/src/ci-act.ts), sent and guarded by
  [`src/ci-act-dispatch.ts`](../../../plugins/github/src/ci-act-dispatch.ts); the artifact tools
  in [`src/artifact-call.ts`](../../../plugins/github/src/artifact-call.ts), answered by
  [`src/artifact-dispatch.ts`](../../../plugins/github/src/artifact-dispatch.ts) over the zip
  reader [`src/artifact-zip.ts`](../../../plugins/github/src/artifact-zip.ts). The guard that
  places a run or an artifact on its declared branch is
  [`src/run-branch.ts`](../../../plugins/github/src/run-branch.ts), shared by both. The
  deployment tools are declared in [`src/deploy-tools.ts`](../../../plugins/github/src/deploy-tools.ts),
  read in [`src/deploy-call.ts`](../../../plugins/github/src/deploy-call.ts) and answered by
  [`src/deploy-dispatch.ts`](../../../plugins/github/src/deploy-dispatch.ts), which reuses
  `run-branch.ts` for the review. The secret and variable tools are declared in
  [`src/secrets-tools.ts`](../../../plugins/github/src/secrets-tools.ts), read in
  [`src/secrets-call.ts`](../../../plugins/github/src/secrets-call.ts) and answered by
  [`src/secrets-dispatch.ts`](../../../plugins/github/src/secrets-dispatch.ts), which seals a
  secret's value in [`src/secrets-seal.ts`](../../../plugins/github/src/secrets-seal.ts). The
  tools on one release are declared in
  [`src/release-tools.ts`](../../../plugins/github/src/release-tools.ts), read in
  [`src/release-call.ts`](../../../plugins/github/src/release-call.ts) and answered by
  [`src/release-dispatch.ts`](../../../plugins/github/src/release-dispatch.ts), which reuses
  `run-branch.ts`'s tag check; `create_release` and `delete_release` stay in `call.ts`.
- [`src/octokit-dispatch.ts`](../../../plugins/github/src/octokit-dispatch.ts) — checked call →
  Octokit; the merge-base guard.
- [`src/permissions.ts`](../../../plugins/github/src/permissions.ts) — the one list of token
  permissions and the tools each serves; the connect guide is read off it.
- [`src/git-inspect.ts`](../../../plugins/github/src/git-inspect.ts) — what a push changes.

## Invariants

- **Two levels: root, the whole repository, and the branch** (7.0.0, SDK 5.0,
  [ADR](../../decisions/a-plugin-declares-its-resource-tree-from-root.md), P714). A slice naming a
  branch (`branch[B]`, `propose-to[B]`) is decided on that branch's label, any other on root.
  Root groups: `read-repository` (`read-meta`, `read-repository`), `search`, `discuss`
  (`pr-write`, comments, labels, issue edits), `release` (releases, their files, `tag-write`,
  `git-push-tag`, `force-push-tag`), `administer-repository` (secrets, variables). Branch groups:
  `read` (`read-code`), `propose`, `ship` (`merge-protected` alone), `run-ci`, `administer`
  (`branch-protection-write`, `workflow-write-via-file`); "Anything else" on the branch only.
  The four risks once reached at both levels were split, the root id carrying the old one's
  rights at the start (`carries_rights_of`): `read-repository` ← `read-code` (commits by SHA,
  tags, `branch-list.R`, `git-clone.R`), `pr-write` ← `create-pr` (`pull_request[**].W`),
  `git-push-tag` ← `git-push`, `force-push-tag` ← `force-push`. `branch-protection-write` kept its
  id and moved to the branch (`branch[B].protection.W`): the gateway's start copies root's right
  on it to the branch labels holding `merge-protected` or `feature-branch-write`
  (`MOVED_TO_GRANT_LEVEL`, `apps/gateway/src/server/resource-tree/plan.ts`) — renaming either
  breaks that copy. The install-token ids stay deprecated (the website's tests name them).
- **A list naming no branch has its own leaf**: `branch[**].R` spans the list form `branch.R`
  (`[**]` is zero or more segments), so `list_branches` is `branch-list.R` and a clone
  `git-clone.R`; `read-repository` reads commits as `repo[*].commit[**].R`, the repository alone,
  never a branch's commits. A new leaf goes by its own first name, never under a `[**]` node.
- **The dispatcher takes every identifier from the checked call**, never from raw `args`; `args`
  only supply contents, titles, flags, page sizes, the search `q` and a file write's blob `sha`.
  Requests are built field by field, so an undeclared argument is ignored, not refused.
- **One spelling per risk-selecting argument**: file paths canonical (no leading `/`, `.`, `..`,
  empty segment or backslash), so the `workflow-via-file` marker never depends on how GitHub
  resolves a path; branches are bare names (`refs/…`, `heads/…` refused).
- **The source of a copy is read** (risk model §2.1, 2026-12-23): `create_branch` reads the branch
  it copies (`from_branch`, or the default branch discovery marks; the dispatcher sends that base,
  never asking GitHub), `merge_pull_request` its `head`, `create_release` the branch it is cut from
  (`target_commitish` or the default one; a commit SHA is declined). Each is a `read-code` part, so
  a mission not reading the source is refused `label-not-in-mission`.
- **`merge_pull_request` is decided on the declared `base` (the default branch when absent) and
  `head` (required)**, which GitHub's endpoint does not take: the dispatcher reads the PR and
  declines when its real base or head differs, or when its head is in another repository (a fork,
  or a fork deleted since: `head.repo` null).
- **`create_release` from a branch that is also a tag is refused** before anything is created:
  GitHub could cut it from the tag, not the branch the parts read (`octokit-dispatch.ts`).
- **A CI act is classified on the branch it runs on** (risk model §7.2bis):
  `branch[B].workflow-dispatch[W].W` (`run_workflow`, `ref` or the default branch),
  `branch[B].run-rerun[N].W` (`rerun_workflow_run`, `rerun_failed_jobs`, one risk
  `workflow-rerun`: the same commit runs again with the same secrets, failed jobs or all),
  `branch[B].run-cancel[N].W` (`cancel_workflow_run`). A run id names no branch, so a re-run or a
  cancel **requires `branch`** (the run's `head_branch`): the host checks it is held, then the
  dispatcher reads the run and declines unless `head_repository` is this repository and
  `head_branch` is that branch (merge-base pattern, §7.3). A start is sent as
  `ref: refs/heads/<branch>`, so a tag of the same name never runs; a commit or a `refs/…`
  spelling is refused (§7.4: no branch to check). All three risks are in the macro-action
  `run-ci` (row 3, `costly`): approval under Careful and Trusting.
- **What a run produced is read on the run's branch** (risk model §7.2bis): `list_run_artifacts`
  `branch[B].run-artifacts[N].R`, `read_artifact` `branch[B].artifact[A].R`, both `read-code`
  (its `branch[**].R` spans everything read beneath a branch: no pattern of their own), and
  `delete_artifact` `branch[B].artifact-delete[A].W`, risk `artifact-delete` in `run-ci`, row 3
  (`costly`, like the other Run CI acts: a re-run makes the artifacts again, and GitHub expires
  them anyway): approval under Careful and Trusting, free under Autonomous. Each
  **requires `branch`**, checked like a re-run: the run (`list`) or the artifact's
  `workflow_run` (`read`, `delete`: `head_repository_id` must equal `repository_id`, a fork's
  run is declined) is read first, then the tag check, before anything is downloaded or deleted.
- **Deployments and environments are repository-wide reads** (risk model §7.4), under
  `read-meta`: `list_deployments` `deployment.R`, `list_deployment_statuses`
  `deployment[D].deployment-status.R`, `list_environments` `environment.R`,
  `list_pending_deployments` `workflow[*].workflow-run[N].pending-deployment.R`. The `ref` and
  `environment` filters of `list_deployments` narrow a listing the mission may read whole: they
  are sent as given (`ref` held to the revision grammar), never checked as a held branch, like the
  `branch` filter of `list_workflow_runs`. A deployment's `payload` is never returned.
  "Environment" is GitHub's word: an entity of the data model, not a level, a label or a grant.
- **Reviewing a waiting run is an act on the run's branch** (§7.2bis):
  `review_pending_deployments` is classified `branch[B].environment-review[E].W`, risk
  `deployment-review` in `run-ci`, row 3 (`costly`): approval under Careful and Trusting, free
  under Autonomous. One environment per call, named in the slice (`[*]` when the name is outside
  the slice grammar, `Prod EU`), so the audit entry's slices and an approval request name it. It
  **requires `branch`**, checked like a re-run (`assertRunOnDeclaredBranch`: fork and branch/tag
  clash declined). Then `GET …/runs/N/pending_deployments` is read: the call is declined, naming
  the environment, unless the run waits on it (name compared exactly, then case aside, as GitHub
  does) and `current_user_can_approve` is true (the key's owner is one of its reviewers, and not
  barred by "prevent self-review"). Only then is the review posted, with that one environment's
  id and the required `comment`.
- **Secrets and variables are the repository's, repository-wide** (risk model §7.2bis, §7.4):
  `list_secrets` `secret.R` (names and dates: GitHub returns no value), `list_variables`
  `variable.R` and `get_variable` `variable[V].R` (with their values, which are not secrets) under
  `read-meta`; `set_secret` `secret[S].set.W`, `delete_secret` `secret[S].delete.W`,
  `set_variable` `variable[V].set.W`, `delete_variable` `variable[V].delete.W`, risks
  `secret-write`, `secret-delete`, `variable-write`, `variable-delete` in
  `administer-repository` (root), each row 3 (`costly`: GitHub keeps no former value). Each write
  is its own verb leaf: `secret[**].W` would span the deletion too. A name is
  GitHub's grammar (letters, digits, `_`, no leading digit, no `GITHUB_`) and is read in capitals,
  as GitHub keeps it, so the slice, the request and the answer name it alike. Repository level
  only: an environment's secrets and variables need the Environments permission, which also
  edits its protection rules (lot 12's review gate), so no tool reaches them.
- **A secret's value is sealed before it leaves, and is never shown**: `set_secret` reads
  `GET …/actions/secrets/public-key`, seals the value with libsodium's sealed box
  (`crypto_box_seal`, `libsodium-wrappers-sumo` pinned like the gateway's, bundled into the
  plugin's archive) and sends only `encrypted_value` and `key_id`. No answer, refusal (the value's
  grammar is described, never quoted) or error holds it; the plugin declares it in
  `secretArguments`, so an approval request shows `[secret · sha256:…]`. The audit keeps only the
  call's argument fingerprint, which the value is part of (threat model A9).
- **An existing release is acted on where it was cut, declared** (a release is root's, P714: the
  branch it was cut from is no condition, held or not): `update_release`, `upload_release_asset`
  and `delete_release_asset` require `target_commitish`, the release's as GitHub answers it, a
  branch name or a full commit id; the dispatcher reads
  `GET …/releases/{id}` and declines unless GitHub's `target_commitish` is the declared one (a
  commit compared case aside), naming the real one; one that is neither a branch name nor a full
  commit id (`HEAD~1`, a short id) is declined, and a branch a tag also names is declined as for
  a run. Nothing is changed, uploaded or deleted before. `delete_release_asset` also finds the
  file among the release's (`…/releases/{id}/assets`, pages of 100, at most 10: GitHub's 1000
  files a release), an asset id naming no release.
- **Editing and publishing are two verb leaves** of `update_release`: `release[N].edit.W`
  (`release-edit`: name, notes, `prerelease: true`) and `release[N].publish.W`
  (`release-publish`: `draft: false`, and `prerelease: false`, which makes a published release
  the latest one and fires `release: released`); a call doing both touches both. `draft: true` is
  refused: a published release is not made a draft again. A file is
  `release[N].asset-upload[<name>].W`, its deletion `release[N].asset-delete[<id>].W`: never
  `release[N].delete.W` nor `.asset[…].delete.W`, which `delete-release`'s
  `release[**].delete.W` would span (`[**]` is any number of segments). The four risks are in
  `release` (root) beside `create-release` and `delete-release`, each row 3 (`costly`); reasons
  in the YAML.
- **A file is uploaded to `uploads.github.com`**, Octokit's address for that one endpoint, with
  the account's token: the plugin's `fetch` reaches the public internet (no per-plugin host
  list), so nothing in the gateway lists the host. The file comes as `content_base64`, standard
  padded base64, at most 1 MiB once decoded (`MAX_ASSET_BYTES`): the MCP request passes Next's
  proxy, which cuts a body over 10 MB, and the request is stored whole while an approval is
  open. `content_type` defaults to `application/octet-stream`. A name the release holds already
  is GitHub's 422, declined with its words and the way out (delete the old file first).
- **An artifact is read in memory, bounded** (`ARTIFACT_LIMITS`): the zip at most 32 MiB (refused
  before the download when GitHub's `size_in_bytes` is over, and the download read bounded), at
  most 1000 entries (read off the end of the central directory before any entry), and only the
  one file asked inflated, at most 256 KiB (`maxOutputLength`: an entry lying about its size is
  cut there and named oversized), checked against its CRC-32. Text is UTF-8 without a NUL;
  otherwise the file is named with `not_returned`. Stored and deflated entries are read, an
  encrypted or otherwise compressed one is named; zip64 is read, a multi-disk archive refused.
  No dependency: `node:zlib` and a hand-read central directory.
- **A branch item's ref is `owner/repo:branch`** (`paths.levels` `branch` `qualifiedBy: 'repo'`,
  SDK 3.2): the host matches it on the slice `repo[owner/repo].branch[name]`. A protection call
  names its branch (`branch[B].protection`); nothing else is checked as held in the plugin. The
  default branch is the shown branch whose metadata says `default: true`; with none shown (no
  discovery yet, or a mission holding no branch), a call defaulting to it is declined as an
  unknown branch, which the gateway answers as a branch outside the mission (P852), a
  `create_release` without `target_commitish` included.
- **A pull request opened is decided on root and the labels of both its branches** (risk
  model §7.4): `pull_request.W` names no branch (root, `pr-write`), and `branch[<head>].propose-to[<base>].W`
  names the head and, the level declaring `alsoNamedBy: ['propose-to']`, the base too. A mission
  missing the base's label is refused `label-not-in-mission` naming it (`main`'s "prod"), with
  the reference to ask for it; two missing, the head is named first. A fork head (`owner:branch`)
  is `branch[*]`: refused, no one can check it. A merge writes on its base
  (`branch-write`, no pull-request part) and reads its head; a new base by `update_pull_request`
  names no head, refused the same way.
- **A revision is a branch name or a full 40-hex commit id** (`GitAt`, `revisionOf`): `ref`,
  `sha` and `target_commitish` refuse a tag, a short id or `HEAD~2`, which no branch check could
  read; an omitted one is sent as the default branch's name.
- Branch risks are by name, not by label: working prefixes (`feature/*`, `fix/*`…) for
  `feature-branch-write`, `main`, `master`, `prod`, `production`, `release-*` for
  `merge-protected`; any other branch lands on the fallback. A slice whose branch is `[*]` (a name
  outside the slice grammar) names no item: it is at root, where no branch risk is granted. The working globs are read from the
  catalog by the git remote (`workingBranchesOf`): the YAML is the one list.
- **Slices walk the data model** (`data-model.ts`, held by `catalogPathIssues` and
  `assertSlicesOnDataModel`): a job through its run and workflow,
  `workflow[*].workflow-run[<run>].job.R` and `workflow[*].workflow-run[*].job[<job>].log.R`
  (`[*]`: not in the arguments); a commit's statuses under the repository, never under
  `commit[…]`, which `read-code` spans: `commit-status[<ref>].R` (`read-meta`); the global search under its own root entity `search`
  (`search.code.R`, `search.issues.R`), which is not a resource. An identifier outside the slice
  grammar (`feature/ü`) is `[*]`, never repaired: a branch so written touches both
  `feature-branch-write` and `merge-protected`.
- `workflow-write-via-file` is touched whatever the branch: accepted explicitly. A pushed tag
  carries no workflow marker (7.0.0): a tag push is root's, judged by `git-push-tag`,
  `tag-write` and `create-release`.
  `create-release` and `delete-release` never match each other's tool; a pushed tag deliberately
  also matches `create-release`.
- **A push is judged on what it changes under `.github/workflows/`** at each pushed tip and in every
  commit of the range; anything unreadable reports `.github/workflows/` (fail closed). A ref's
  `old` must equal GitHub's current tip; a force or delete is one receive-pack command whose `old`
  GitHub checks under the ref lock.
- `get_job_logs` and `read_artifact` follow the 302 by hand (`openDownload`, `job-logs.ts`) and
  fetch the signed `https:` location **without** the token; neither URL nor content is logged.

## Traps

- **Discovery stops at 1,000 branches** (`DISCOVERY_MAX_PAGES` × `DISCOVERY_PAGE_SIZE`, `execute.ts`) and returns what it read as if complete: on a repository with more, the branches past the cap go stale, and the gateway's start then deletes them ([missions](../missions.md), "The start's repair deletes items"). Known limit of alpha.41 (operator repositories are far below); the next plugin release throws at the cap instead (intent scope-a-mission-with-my-own-labels, "Never take a capped discovery for a complete one"). Past the cap a branch is neither listed, nor a base of a push's review, nor a source a push may copy from (`provenance`): a push built on it is refused (known limit, Refacto 2026-12-23).

- Octokit's `encodeURIComponent` leaves `.` and `..`, which URL parsers then drop: `path: '..'` on
  `delete_file` would send `DELETE /repos/{owner}/{repo}/`. Hence grammars, never escapes.
- The merge-base check is a read then the merge, not atomic: a PR retargeted in between merges into
  its new base (GitHub has no "expected base").
- `search_*` is not forced to `repo:<resource>`; `search-global` (blast `account`) is the guard,
  in a macro-action of its own (`search`): ticking Read never lets a mission search beyond its
  repositories.
- A merge into an unprotected non-working branch (`develop`) lands on the fallback, on the
  branch: open catalog question.
- `add_labels` with `labels: []` would remove every label at GitHub: the grammar asks 1 to 20 names.
  A label is case-insensitive at GitHub, not in a slice: `E2E` on a mission narrowed to
  `label[e2e]` is refused (fail closed), and a missing label is created, not refused.
- `update_issue` is classified on its own verb leaf `issue[N].edit.W`: a pattern ending in `.W`
  covers the subtree beneath it, so `issue[**].W` would have made every comment and label an
  issue edit too. `type: null` removes the type (an omitted `type` leaves it), `body: ''` clears
  the description. GitHub **drops a type change silently** when the token's user lacks push
  access: the answer carries the type the issue really has, read it.
- **A draft pull request cannot be merged**, and REST cannot change the draft state:
  `update_pull_request` sends `draft` through GraphQL (`markPullRequestReadyForReview`,
  `convertPullRequestToDraft`, on the pull request's `node_id`), after the REST `PATCH` of the
  title, body and base, and only when the state differs (GitHub errors on marking ready a pull
  request that is not a draft). Classified `pull_request[N].W` (`pr-write`, root); a new base adds `branch[*].propose-to[<base>].W`, the head being outside the
  arguments. Retargeting to `main` is no merge: `merge_pull_request` still judges the real base.
- **A review lives in three places at GitHub**, one tool each: the conversation is the issue's
  comments (`get_issue_comments`, the pull request's number is an issue number), the verdicts and
  summaries are the reviews (`get_pull_request_reviews`), the comments on lines are the review
  comments (`get_pull_request_comments`). Reading only one misses the others.
- `reply_to_pull_request_comment` is classified `issue[N].comment.W`, like `add_issue_comment`,
  not under `pull_request[N]`: `pr-write` matches `pull_request[**].W`, which spans every write
  beneath a pull request (the `update_issue` trap again). GitHub takes no reply to a reply: the
  `comment_id` is the thread's first comment (the `in_reply_to_id` of a reply).
- **Whether a thread is resolved is not in the REST API** (GraphQL `reviewThreads` only): the
  answer of `get_pull_request_comments` cannot say it, and no tool resolves a thread. A comment
  whose `line` is `null` is on a line no longer in the diff (outdated); `original_line` says where
  it was.
- **GitHub gives a tag's run its tag as `head_branch`**: a re-run or cancel whose run's branch
  name is also a tag (`GET /git/ref/tags/<name>` answers) is declined, the gateway cannot tell
  which ran. The read of the run, the tag check and the act are three requests, not atomic: a tag
  pushed in between is not seen.
- GitHub's own refusal of an act (403 a run still running re-run, 409 a completed run
  cancelled, 422 a workflow without `workflow_dispatch`) is **declined with GitHub's words**
  (`asDeclinedByGithub`), never read as a rejected key; a missing permission still names it.
- `run_workflow` answers no run id (GitHub's dispatch returns 204): the answer tells the agent to
  find it with `list_workflow_runs` (`event: workflow_dispatch`, the branch).
- **A deployment run from a tag cannot be reviewed**: GitHub gives a tag's run its tag as
  `head_branch`, which no mission holds as a branch, so `review_pending_deployments` on a release
  workflow triggered by `on: push: tags` is declined by the run-branch guard (or by the host when
  the tag name is not a held branch). The person approves it at GitHub.
- The run's pending deployments are read, then the review posted: two requests, not atomic.
  Another reviewer approving in between makes GitHub refuse the second review (declined in its
  words, `asDeclinedByGithub`).
- `list_environments` reads each environment's name patterns with one more request when its
  branch policy is custom (`deployment-branch-policies`, 100 at most): a page of 100 environments
  is up to 101 requests.
- `set_variable` sends `PATCH` and, on a 404, `POST`: two requests, not atomic; a variable
  created in between makes the `POST` fail with GitHub's words. GitHub keeps no former value: the
  tool's description tells the agent to read it first.
- The seal is made with the public key GitHub gives at the call; a key rotated between the read
  and the `PUT` is refused by GitHub (`key_id`), and the agent calls again.
- **A release's `target_commitish` is not where its tag points** once the tag exists: GitHub keeps
  what was sent at creation (the default branch's name when nothing was), even for a tag pushed
  on another branch's commit. The branch rule reads that field, as `create_release` does, so a
  release of a tag made by `git push` names the default branch: the same known limit as §7.4's
  tag pushed on an unheld commit.
- The release is read, then edited, uploaded to or its file deleted: separate requests, not
  atomic; a release edited in between (its `target_commitish` changed) is not seen.
- An upload's approval shows `content_base64` cut, as for any value over 4096 characters: its
  size, a short SHA-256 and its first 200 characters ([requests](../requests.md)); the replay
  sends the whole file.
- An **expired artifact** is still listed by GitHub (`expired: true`); reading it is declined
  before any download, GitHub keeps none of its files. `size_in_bytes` is the zip's size, not the
  files': a small zip may hold a file over 256 KiB, which is named, not returned.

## Outside the repo

- **Fine-grained token** only: a classic `ghp_` token is refused by the field pattern (it reaches
  every repo with coarse scopes). Permissions to grant: `src/permissions.ts` (Actions in **read
  and write** since 6.1.0: a key made before it has Actions read only, and every CI act and
  artifact deletion is refused by GitHub, the refusal naming "Actions: Read and write"; its owner
  edits the same token at GitHub, no reconnection; listing and reading artifacts need Actions
  read only; **Deployments in read and write** since 6.3.0, for `list_deployments`,
  `list_deployment_statuses` and `review_pending_deployments`: a key made before it gets those
  three refused, naming "Deployments: Read and write", until its owner adds it the same way;
  `list_environments` and `list_pending_deployments` are read with Actions read, the review
  posted with Deployments write, as GitHub's "Permissions required for fine-grained personal
  access tokens" table lists them (checked 2026-12-08); **Secrets** and **Variables** in read and
  write since 6.4.0: a key made before them gets the secret and variable tools refused, naming
  "Secrets: Read and write" or "Variables: Read and write", until its owner adds them the same
  way; Environments is not asked; the release tools of 6.5.0 need nothing new: GitHub's table
  lists every release and release-asset endpoint under **Contents**, read or write, checked
  2026-12-08; the upload at `uploads.github.com` is not in the table and is sent with the same
  Contents write); they are the hard
  ceiling at GitHub, which matters where a private repo on a free plan has no branch protection.
  The guide's link (`GITHUB_NEW_TOKEN_URL`) opens GitHub's new-token page with the name, the
  description and every permission already set, read off `permissions.ts` (`TEMPLATE_KEYS` maps
  each name to GitHub's key; a name without one fails at load); the repository cannot be set
  there, the person picks it.
- **The Checks API takes no fine-grained token**: no check-run, check-suite or annotation endpoint
  is in GitHub's lists for fine-grained tokens, and the token form has no Checks permission. Check
  runs and annotations stay out until another way of connecting (a GitHub App); a run's jobs,
  steps and logs, and a commit's statuses, are read instead.
- **One repository per account** (ADR one-place-to-authorize-services-token-first, amendment
  2026-11-16): the connect form asks the token and the repository (`repository` field,
  `owner/repo`); the guide asks for **Only select repositories**, that one. The check at paste
  reads `GET /repos/{owner}/{repo}` (404 → `CredentialRefusal`); discovery
  (`discoverGithubResources`) answers its branches, refs in the account's spelling of the
  repository (a call naming it in another case is matched case aside). Another repository is another account with its own token. The check names the
  account's top level `repository owner/repo` (`CredentialCheck.top`, 5.8.0), and the plugin's
  section of a mission card (`mission-card.ts`) gives one git remote for the repository whose branches are held,
  never the rights the card shows.
- **After the update to github 6.0.0** (migration 0050): the repository rows of an account that
  names its repository are gone and its branches are not listed yet. The gateway's start reads
  them again in the background (`ItemsAtStart`, [accounts](../accounts.md); 20 s each, the start
  never waits); no manual refresh is needed. Meanwhile, or when that read failed, a call that
  defaults to a branch is refused at once with a sentence saying so ("The branches of acme/app are
  still being read after the gateway's update…", "…could not be read after the gateway's update:
  the network did not answer in time…", "…GitHub refused the account's key. Its owner reconnects
  the account…") and "refresh from the account page". A call naming a branch a held pattern
  reaches is served meanwhile.
- **Accounts made before 2026-11-16** hold no `repository` field: they are **not served**
  (6.0.0). Discovery throws a `CredentialRefusal`, recorded as the account's discovery error with
  no refresh (the account stays `active`, it is not marked expired), and every call is refused with
  `NOT_ONE_REPOSITORY`, which asks the owner to reconnect from Accounts naming the repository
  (catalog 6.5.0 may add "then edits its missions to hold branches": no longer needed).
  Their missions keep their rows; the reconnect's discovery finds the repository rows gone, and
  the repair that follows every connect or reconnect (`accounts/unlabelled-at-start.ts`) makes each holding
  that named the repository (its row or a branch) and is left with none of what stays hold its
  unlabelled branches, with no edit. A holding that named only other repositories of the old key
  is never widened: it keeps those rows, no longer found, and its card asks to choose branches. The former listing (`GET /user/repos`, `hiddenByDefault` for public repositories
  outside the grant) is gone.
- **Discovery** reads `GET /repos/{owner}/{repo}` (the default branch) then the branches, 100 a
  page, at most 10 pages; a branch name outside the slice grammar is skipped with a warning. Each
  branch carries `repository` and `default` (read by `scope.ts`). GitHub's branch protection is
  not recorded (SDK 4.0 dropped the suggested label that read it); the presets sort `main` and
  `release/*` apart by name.
- **A branch made since the last discovery** is reached when the account's rules place its part,
  on its type and the call's fields, in a label the mission holds (`places_part` of
  `label-holdings.ts` in the app); otherwise refused until the next discovery.
  Never on the account of the repository that hosts the gateway (`hosts_instance`).

## Debug

- "Not connected — GitHub rejected the token" → revoked, expired, or a classic `ghp_` token.
- "connected a way GitHub no longer offers" → a former GitHub App account: reconnect it with a token
  (same id, same missions).
- 403 "Resource not accessible by personal access token" → a missing permission: the refused
  call names the permissions of its tool, read off `permissions.ts`, to add to the same token
  (`missingPermissionSentence`); a git-remote ref move names those of the push.
- A merge declined although accepted → the PR targets another branch: call again with its base.
- A re-run, cancel, review or artifact call declined "run N (artifact N) is on the branch 'X', not
  the declared branch" → call again with branch X; refused `label-not-in-mission` then → the
  mission does not hold X.
- A review declined "GitHub does not let the key's owner review the environment 'E'" → the key's
  owner is not one of E's required reviewers (`list_environments`), or E forbids reviewing a run
  they started; "waits on no review of the environment 'E'" → already reviewed, timed out, or
  another environment (the sentence lists those the run waits on).
- `read_artifact` declined "cannot be read here: …" → the zip is over a bound (entries) or not a
  zip GitHub's format allows (the reason follows); "over the 33554432 bytes read here" → download
  it from the run's page.
- Write refused on `github.uncategorized-write` → neither a working prefix nor a protected name.
- "connected before an account named its one repository" → an owner reconnects the account
  (Accounts › the account › Reconnect: fill in **Repository** once, leave the token blank to keep
  the stored one); the missions that named that repository are repaired with no edit, those that
  named only another repository read "holds only branches no longer found".
- "The branches of owner/repo are still being read / could not be read after the gateway's
  update" → the start's discovery of the branches (above) is running or failed: refresh the
  account from its page (reconnect it first when GitHub refused the key).
- A call that names no branch (`ref`, `sha`, `base`, `target_commitish` omitted) refused
  `label-not-in-mission` → it acts on the default branch, and the mission does not hold it, or no
  discovery has marked one yet (`scope.ts`, `defaultBranchOf`: an unknown branch, P852, so the
  agent cannot tell the two apart): name a held branch, or refresh the account.
