---
title: GitHub plugin
tracks:
  - plugins/github/src/
  - plugins/github/README.md
last_reviewed: 2026-12-25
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
**whole repository** (7.0.0, SDK 5.0). Rules common to every plugin: [services README](README.md).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/resource-types.ts` and `src/actions.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
whole repository  · root, the account itself
│  ▸ Read commits by id, tags, the branch list; clone or fetch with git
│  ▸ Read PRs, reviews, issues, comments, releases, workflows, runs and job logs, commit statuses, deployments, environments, secret names, variables
│  ▸ Global GitHub search (code / issues, beyond the mission resources)
│  ▸ Create a branch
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
│  ▸ Set a repository secret
│  ▸ Delete a repository secret
│  ▸ Create or update a repository variable
│  ▸ Delete a repository variable
│  ▸ Push a tag with git through the gateway
│  ▸ Move a tag with git (force-push)
│  ▸ Push or delete a tag with git
└─ branch  · sorted by rules on name (`feat/*`) or by hand; rule field: protection
      ▸ Read a branch: files, commits, protection, run artifacts
      ▸ Write on a branch (a commit, a file, a merge into it)
      ▸ Write on a protected branch (a commit, a file, a merge into it)
      ▸ Modify a GitHub Actions workflow (.github/workflows/*.yml)
      ▸ Start a workflow on a branch (workflow_dispatch)
      ▸ Re-run a workflow run, or only its failed jobs
      ▸ Cancel a workflow run
      ▸ Delete an artifact of a workflow run
      ▸ Approve or reject a run waiting on an environment
      ▸ Bulk multi-file push (push_files)
      ▸ Propose a branch into another
      ▸ Modify branch protection
      ▸ Push with git through the gateway
      ▸ Force-push (rewrite the history of a branch)
      ▸ Delete a branch with git
```

<!-- resource-tree:end -->

## Start here

- [`src/scope.ts`](../../../plugins/github/src/scope.ts) — the account's repository and the
  branches shown (`GithubScope`), the default branch, the "not served"
  sentence (`NOT_ONE_REPOSITORY`).
- [`src/parts.ts`](../../../plugins/github/src/parts.ts) — the split: each call's actions on the
  repository and on its branches (`partsOfGithub`, `gitPartsOf`), and `toolActions`.
- [`src/call.ts`](../../../plugins/github/src/call.ts) — every grammar and `readGithubCall`, shared
  by `parts` and the dispatcher; the CI reads (runs, jobs, logs, statuses) in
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

- **Two resource types: the repository, root, and the branch** (`resource-types.ts`,
  [ADR](../../decisions/a-plugin-declares-its-resource-tree-from-root.md), P714). An action on a
  branch is decided on that branch's labels, any other on the repository; `actions.yaml` gives
  each its type. The install-token actions stay deprecated (the website's tests name them). The
  gateway's start (`MOVED_TO_GRANT_LEVEL`, `apps/gateway/src/server/resource-tree/plan.ts`) still
  names the 5.x ids `merge-protected` and `feature-branch-write` of stored rights; the plugin no
  longer declares them.
- **The dispatcher takes every identifier from the checked call**, never from raw `args`; `args`
  only supply contents, titles, flags, page sizes, the search `q` and a file write's blob `sha`.
  Requests are built field by field, so an undeclared argument is ignored, not refused.
- **One spelling per action-selecting argument**: file paths canonical (no leading `/`, `.`, `..`,
  empty segment or backslash), so `workflow-write-via-file` never depends on how GitHub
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
- **A CI act is split on the branch it runs on** (risk model §7.2bis): `workflow-start`
  (`run_workflow`, `ref` or the default branch), `workflow-rerun` (`rerun_workflow_run`,
  `rerun_failed_jobs`: the same commit runs again with the same secrets, failed jobs or all),
  `workflow-cancel` (`cancel_workflow_run`). A run id names no branch, so a re-run or a
  cancel **requires `branch`** (the run's `head_branch`): the host checks it is held, then the
  dispatcher reads the run and declines unless `head_repository` is this repository and
  `head_branch` is that branch (merge-base pattern, §7.3). A start is sent as
  `ref: refs/heads/<branch>`, so a tag of the same name never runs; a commit or a `refs/…`
  spelling is refused (§7.4: no branch to check).
- **What a run produced is read on the run's branch** (risk model §7.2bis): `list_run_artifacts`
  and `read_artifact` are `read-code` on the branch, `delete_artifact` is `artifact-delete` on it
  (`costly`, like the other CI acts: a re-run makes the artifacts again, and GitHub expires
  them anyway). Each
  **requires `branch`**, checked like a re-run: the run (`list`) or the artifact's
  `workflow_run` (`read`, `delete`: `head_repository_id` must equal `repository_id`, a fork's
  run is declined) is read first, then the tag check, before anything is downloaded or deleted.
- **Deployments and environments are repository-wide reads** (risk model §7.4): `read-meta` on
  the repository for `list_deployments`, `list_deployment_statuses`, `list_environments` and
  `list_pending_deployments`. The `ref` and
  `environment` filters of `list_deployments` narrow a listing the mission may read whole: they
  are sent as given (`ref` held to the revision grammar), never checked as a held branch, like the
  `branch` filter of `list_workflow_runs`. A deployment's `payload` is never returned.
  "Environment" is GitHub's word: no resource type, label or grant.
- **Reviewing a waiting run is an act on the run's branch** (§7.2bis):
  `review_pending_deployments` is `deployment-review` on the branch (`costly`). One environment
  per call, named in the arguments, which the audit entry and an approval request show. It
  **requires `branch`**, checked like a re-run (`assertRunOnDeclaredBranch`: fork and branch/tag
  clash declined). Then `GET …/runs/N/pending_deployments` is read: the call is declined, naming
  the environment, unless the run waits on it (name compared exactly, then case aside, as GitHub
  does) and `current_user_can_approve` is true (the key's owner is one of its reviewers, and not
  barred by "prevent self-review"). Only then is the review posted, with that one environment's
  id and the required `comment`.
- **Secrets and variables are the repository's, repository-wide** (risk model §7.2bis, §7.4):
  `list_secrets` (names and dates: GitHub returns no value), `list_variables` and `get_variable`
  (with their values, which are not secrets) are `read-meta` on the repository; `set_secret`,
  `delete_secret`, `set_variable`, `delete_variable` are `secret-write`, `secret-delete`,
  `variable-write`, `variable-delete` on it, each `costly` (GitHub keeps no former value). A name
  is GitHub's grammar (letters, digits, `_`, no leading digit, no `GITHUB_`) and is read in
  capitals, as GitHub keeps it, so the request and the answer name it alike. Repository level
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
- **Editing and publishing are two actions** of `update_release`: `release-edit` (name, notes,
  `prerelease: true`) and `release-publish` (`draft: false`, and `prerelease: false`, which makes
  a published release the latest one and fires `release: released`); a call doing both carries
  both. `draft: true` is refused: a published release is not made a draft again. A file uploaded
  is `release-asset-upload`, its deletion `release-asset-delete`, never `delete-release`. All are
  on the repository, each `costly`; reasons in `actions.yaml`.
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
- **A branch item's ref is `owner/repo:branch`** (`resource-types.ts`, its parent the
  repository). A protection call names its branch; nothing else is checked as held in the plugin. The
  default branch is the shown branch whose metadata says `default: true`; with none shown (no
  discovery yet, or a mission holding no branch), a call defaulting to it is declined as an
  unknown branch, which the gateway answers as a branch outside the mission (P852), a
  `create_release` without `target_commitish` included.
- **A pull request opened is decided on root and the labels of both its branches** (risk
  model §7.4): `pr-write` on the repository, and `create-pr` on its head and on its base. A mission
  missing the base's label is refused `label-not-in-mission` naming it (`main`'s "prod"), with
  the reference to ask for it; two missing, the head is named first. A fork head (`owner:branch`)
  is declined: no branch of the repository holds `:`. A merge writes on its base
  (`branch-write`, `protected-branch-write` on a protected base; no pull-request part) and reads its head; a new base by `update_pull_request`
  is `create-pr` on that base.
- **A revision is a branch name or a full 40-hex commit id** (`GitAt`, `revisionOf`): `ref`,
  `sha` and `target_commitish` refuse a tag, a short id or `HEAD~2`, which no branch check could
  read; an omitted one is sent as the default branch's name.
- **A write on a protected branch is `protected-branch-write`** (9.0.0, P934; `isProtectedBranch`,
  `parts.ts`), on any other `branch-write`, which no longer grants the first: a commit, a file, a
  merge into it, a push or a deletion with git. Protected is read from the facts, never from the
  name: a listed branch whose `protection` is not `unprotected` (discovery reads
  `GET …/branches?protected=true`, which GitHub documents as "branch protections or
  rulesets"; a read that fails fails the discovery, so nothing turns unprotected), the
  default branch discovery marks, and any branch the account does not list. A branch a push
  creates (an empty repository's first one included) carries `protection: protected` until the
  discovery the push schedules reads it: a classic protection by pattern cannot be read for a
  branch that does not exist yet (`GET …/branches/{b}/protection` needs it to exist, patterns
  only come through GraphQL). A branch GitHub holds and the account does not list yet carries no
  field (undecidable, closed): never taken for a new one. The action asks under every template
  (`always_asks`). The git remote's abilities (`git-remote.ts`) name the same actions as
  `gitPartsOf`.
- `workflow-write-via-file` is carried whatever the branch: accepted explicitly. A pushed tag
  carries no workflow action: a tag push is on the repository, `git-push-tag`, `tag-write` and,
  deliberately, `create-release`.
- **A push is judged on what it changes under `.github/workflows/`** at each pushed tip and in every
  commit of the range; anything unreadable reports `.github/workflows/` (fail closed). A ref's
  `old` must equal GitHub's current tip; a force or delete is one receive-pack command whose `old`
  GitHub checks under the ref lock.
- `get_job_logs` and `read_artifact` follow the 302 by hand (`openDownload`, `job-logs.ts`) and
  fetch the signed `https:` location **without** the token; neither URL nor content is logged.

## Traps

- **Discovery stops at 1,000 branches** (`DISCOVERY_MAX_PAGES` × `DISCOVERY_PAGE_SIZE`, `execute.ts`): stopped on a full last page, it returns the list flagged as cut (`{ resources, truncated: true }`), so no branch past the cap is marked gone and nothing is deleted (a repository of exactly 1,000 branches is flagged too). Past the cap a branch is neither listed, nor a base of a push's review, nor a source a push may copy from (`provenance`): a push built on it is refused (known limit, Refacto 2026-12-23).

- Octokit's `encodeURIComponent` leaves `.` and `..`, which URL parsers then drop: `path: '..'` on
  `delete_file` would send `DELETE /repos/{owner}/{repo}/`. Hence grammars, never escapes.
- The merge-base check is a read then the merge, not atomic: a PR retargeted in between merges into
  its new base (GitHub has no "expected base").
- `search_*` is not forced to `repo:<resource>`; `search-global` (blast `account`), an action of
  its own, is the guard: granting the reads never lets a mission search beyond its repositories.
- `add_labels` with `labels: []` would remove every label at GitHub: the grammar asks 1 to 20 names.
  A missing label is created, not refused.
- `update_issue` is `issue-write`, apart from `comment-write` and `label-write`. `type: null` removes the type (an omitted `type` leaves it), `body: ''` clears
  the description. GitHub **drops a type change silently** when the token's user lacks push
  access: the answer carries the type the issue really has, read it.
- **A draft pull request cannot be merged**, and REST cannot change the draft state:
  `update_pull_request` sends `draft` through GraphQL (`markPullRequestReadyForReview`,
  `convertPullRequestToDraft`, on the pull request's `node_id`), after the REST `PATCH` of the
  title, body and base, and only when the state differs (GitHub errors on marking ready a pull
  request that is not a draft). Split `pr-write` on the repository; a new base adds `create-pr`
  on that base, the head being outside the arguments. Retargeting to `main` is no merge: `merge_pull_request` still judges the real base.
- **A review lives in three places at GitHub**, one tool each: the conversation is the issue's
  comments (`get_issue_comments`, the pull request's number is an issue number), the verdicts and
  summaries are the reviews (`get_pull_request_reviews`), the comments on lines are the review
  comments (`get_pull_request_comments`). Reading only one misses the others.
- `reply_to_pull_request_comment` is `comment-write`, like `add_issue_comment`, not `pr-write`.
  GitHub takes no reply to a reply: the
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
  page, at most 10 pages; a branch name no call could name is skipped with a warning. Each
  branch carries `repository` and `default` (read by `scope.ts`) and the rule field
  `protection`, GitHub's branch protection, which the default rules read. A second paginated
  read, `GET /repos/{owner}/{repo}/branches?protected=true` (GitHub: "branches protected by
  branch protections or rulesets"), marks `protected` every branch it returns, whatever the
  branch's own field says (`protectedBranchNames`, `execute.ts`); a failed read fails the
  discovery, and a read cut at the page cap counts every branch protected (P934, 2026-12-23).
- **A branch made since the last discovery** is reached when the account's rules place its part,
  on its type and the call's fields, in a label the mission holds (`places_part` of
  `label-holdings.ts` in the app); otherwise refused until the next discovery.
- **A branch a git push creates** (absent from the refs GitHub advertises, never judged on the
  client's old id) is judged as `{name, protection: unprotected}` until its discovery
  (`createdBranchFields`, `parts.ts`): the name rules place it (`feat/*` in work, `main` and
  `release/*` in protected), and the allowed push schedules discovery. A branch GitHub protects
  by a pattern other than `main` or `release/*` thus counts as ordinary at its first push, until
  that discovery (P934, R3). A branch GitHub holds but the account does not list is no creation:
  refused closed, no request, the hint saying it is not discovered yet, and the refusal starts
  the discovery (`reach-ask.ts`, `notDiscovered`).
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
