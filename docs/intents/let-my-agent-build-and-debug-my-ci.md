---
title: Let my agent build and debug my CI
status: implemented
actors: [developer]
spec: [../spec/vaubaan-gateway.md, ../spec/gateway-risk-model.md]
last_reviewed: 2026-12-08
---

# Let my agent build and debug my CI

As a developer whose agent writes my workflows and release pipeline, I want it to read why a run
failed and act on it through its mission, so that it fixes the pipeline alone and asks me only for
what I kept.

Check runs and their annotations are not readable with a fine-grained token; reading them would need another way of connecting (a GitHub App).

## Debug a failing run without leaving the mission

status: implemented
requires: mission, service, plugin
relieves: an-agent-that-keeps-hitting-walls
delivers: my-agent-works-alone-on-real-things
anchors: plugins/github/src/tools.ts, plugins/github/src/ci-call.ts, plugins/github/src/octokit-dispatch.ts, plugins/github/src/permissions.ts, plugins/github/tests/unit/ci-reads.test.ts, plugins/github/tests/unit/risk-catalog.test.ts

## Re-run, cancel and start my workflows

status: implemented
requires: mission, service, plugin
relieves: an-agent-that-keeps-hitting-walls
delivers: my-agent-works-alone-on-real-things
anchors: plugins/github/src/ci-act.ts, plugins/github/src/ci-act-dispatch.ts, plugins/github/src/classify.ts, plugins/github/src/tools.ts, plugins/github/src/risk-catalog.yaml, plugins/github/src/permissions.ts, plugins/github/src/credential.ts, plugins/github/tests/unit/ci-acts.test.ts, plugins/github/tests/unit/risk-catalog.test.ts, plugins/github/tests/unit/plugin.test.ts, apps/gateway/tests/integration/execution/github-ci-acts.test.ts
acceptance:

- An agent can start a workflow (`workflow_dispatch`, with its inputs), re-run a run or only its failed jobs, and cancel a run, each a permission of its own under a new "Run CI" verb, never in Propose or Ship.
- Each of these acts reads as "Repairable, at a price" (they run with the repository's secrets and can deploy): a mission asks first under Careful and Trusting, and runs them freely only under Autonomous.
- Starting a workflow on a ref, or re-running or cancelling a run, must hit a branch the mission holds: the run's branch for a re-run or a cancel, the ref given (the default branch when omitted) for a start; a run on a branch it does not hold is refused with the branch named.
- A key without the Actions write permission gets a refusal that names the permission to add, and the connect guide's token link asks for it.

## Fetch what a run produced

status: implemented
requires: mission, service, plugin
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/github/src/artifact-call.ts, plugins/github/src/artifact-dispatch.ts, plugins/github/src/artifact-zip.ts, plugins/github/src/run-branch.ts, plugins/github/src/classify.ts, plugins/github/src/tools.ts, plugins/github/src/risk-catalog.yaml, plugins/github/src/permissions.ts, plugins/github/tests/unit/artifacts.test.ts, plugins/github/tests/unit/risk-catalog.test.ts, plugins/github/tests/unit/plugin.test.ts, apps/gateway/tests/integration/execution/github-artifacts.test.ts
acceptance:

- An agent lists a run's artifacts (name, size, expiry) and reads one: the list of its files, and the text of a file up to a size limit stated in the tool's description; a binary or oversized file is named, not returned.
- Deleting an artifact is a permission of its own, outside Read.
- Reading an artifact follows the branch rule of reads: the run's branch must be held.

## Follow my deployments and the environments they wait on

status: implemented
requires: mission, service, plugin
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/github/src/deploy-call.ts, plugins/github/src/deploy-dispatch.ts, plugins/github/src/deploy-tools.ts, plugins/github/src/run-branch.ts, plugins/github/src/classify.ts, plugins/github/src/risk-catalog.yaml, plugins/github/src/permissions.ts, plugins/github/src/credential.ts, plugins/github/tests/unit/deployments.test.ts, plugins/github/tests/unit/risk-catalog.test.ts, plugins/github/tests/unit/plugin.test.ts, apps/gateway/tests/integration/execution/github-deployments.test.ts
acceptance:

- An agent lists the repository's deployments with their statuses, and its GitHub environments with their protection rules (required reviewers, wait timer, branch policy), as reads.
- An agent can approve or reject a run waiting on an environment's review only when the key's owner is one of its reviewers; it is a permission of its own, "Repairable, at a price", in no verb below Run CI, and the activity names the environment.
- GitHub's own word "environment" is used for these, as the service's word; it is not a label of the account.
- No creation of deployments or deployment statuses: running a deploy workflow is starting a workflow.

## Keep my repository's secrets and variables in order

status: implemented
requires: mission, service, plugin
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/github/src/secrets-call.ts, plugins/github/src/secrets-dispatch.ts, plugins/github/src/secrets-seal.ts, plugins/github/src/secrets-tools.ts, plugins/github/src/classify.ts, plugins/github/src/risk-catalog.yaml, plugins/github/src/permissions.ts, plugins/github/src/credential.ts, plugins/github/tests/unit/secrets.test.ts, plugins/github/tests/unit/risk-catalog.test.ts, plugins/github/tests/unit/plugin.test.ts, apps/gateway/tests/integration/execution/github-secrets.test.ts
acceptance:

- An agent lists the names of the repository's secrets (never a value: GitHub does not return them) and reads and lists the repository's variables.
- Setting a secret (the value is sealed with the repository's public key before it leaves the gateway, and appears in no tool result, activity, log or refusal) and deleting one are permissions of their own under Administer, "Repairable, at a price".
- Writing or deleting a variable is a permission of its own under Administer.

Not in this lot: an environment's secrets and variables. They need the token's Environments permission in read and write, which also lets the key change an environment's protection rules, its required reviewers included: no tool needs that, and it would undo the review gate of "Follow my deployments and the environments they wait on".

## Keep my organization's Actions secrets and variables in order

A plugin of its own, `github-org`, whose account is one organization; not in it: GitHub Packages, which needs a classic token.

### See my organization's secret names and variables

status: proposed
requires: account, plugin
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/gateway-risk-model.md#72bis-acting-on-ci
acceptance:

- Connecting a `github-org` account names the organization and lists its secret names and variable names as the items a mission ticks; the owner labels them by name pattern (`DEPLOY_*`) or by hand.
- An agent lists the secret names (never a value) and the variables with their values, and, for each, which repositories read it: all, private, or the ones named.
- A key not yet approved by an owner of the organization is refused at paste with a sentence saying where the owner approves it; a classic token is refused.

### Set or delete an organization secret or variable

status: proposed
requires: mission, user-label
creates: secret, variable
delivers: my-agent-works-alone-on-real-things
spec: ../spec/gateway-risk-model.md#72bis-acting-on-ci
acceptance:

- Setting a secret, deleting one, writing a variable and deleting one are four permissions, each "Repairable, at a price".
- A secret's value is sealed with the organization's public key before it leaves the gateway, and appears in no tool result, activity, log, refusal or approval view.
- A secret or variable created since the last discovery is held when a label the mission holds matches its name by pattern, and refused otherwise.

### Choose which repositories read an organization secret or variable

status: proposed
requires: mission, secret, variable
relieves: a-token-that-can-do-anything
delivers: stopped-at-the-right-place
spec: ../spec/gateway-risk-model.md#72bis-acting-on-ci
acceptance:

- Changing which repositories read a secret is a permission of its own, apart from setting its value; widening it to every repository or every private one is a separate permission from naming repositories.
- A new secret set with no reach given reaches no repository, and needs no reach permission.
- A repository is named `owner/name`; one outside the organization is refused before anything is sent.

## Publish a release with its files

status: implemented
requires: mission, service, plugin
relieves: an-agent-that-keeps-hitting-walls
delivers: my-agent-works-alone-on-real-things
anchors: plugins/github/src/release-call.ts, plugins/github/src/release-dispatch.ts, plugins/github/src/release-tools.ts, plugins/github/src/classify.ts, plugins/github/src/risk-catalog.yaml, plugins/github/src/permissions.ts, plugins/github/tests/unit/releases.test.ts, plugins/github/tests/unit/risk-catalog.test.ts, plugins/github/tests/unit/plugin.test.ts, apps/gateway/tests/integration/execution/github-releases.test.ts
acceptance:

- An agent reads a release by tag and the latest release, edits a release (notes, name, draft to published, prerelease), uploads a file to it and deletes one of its files.
- Publishing a draft is a permission of its own, apart from editing a draft: it makes the release public.
- These follow the branch rule of `create_release` (risk model §7.4): a release cut from a branch the mission does not hold is refused.

A file comes as base64 text of at most 1 MiB once decoded, the size an agent can send in one call; a larger build is uploaded by a workflow the agent starts. A published release is not made a draft again.
