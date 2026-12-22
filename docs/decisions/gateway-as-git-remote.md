---
title: The gateway is the agent's git remote — fetch relayed, a push decided from its own objects before any byte leaves, the provider credential never handed out
status: accepted
date: 2026-10-13
---

# The gateway is the agent's git remote — fetch relayed, a push decided from its own objects before any byte leaves, the provider credential never handed out

## Context

A mission token must be all an agent needs to clone, commit and push within its permissions. The
API tools are enforced but give no working tree; a raw minted token is enforced by nothing for its
lifetime and lands in `.git/config`. A push that was stored at GitHub first and reviewed after
reached the provider before the mission was asked (a workflow change slipped past a mission
without `workflow-write-via-file`).

## Decision

The instance speaks git smart HTTP at `/git/<provider>/<owner>/<repo>.git` with the mission key as
the Basic password, admitted by the execution door's own code; the door is the host's, the plugin
declares a capability ([protocol-doors-belong-to-the-host](protocol-doors-belong-to-the-host.md)). A push is read whole, its objects
authenticated by their hash, and the CI workflows of each pushed tip compared with the current
ones before anything is sent; it is then one call `github__git_push`: one decision, one approval,
one audit entry, every ref refused when one is. The provider credential is used by the instance
only.

## Consequences

- `github__git_fetch` and `github__git_push` are classified, counted and audited like any tool but
  are not MCP tools: a tool on the wrong door (`CallRequest.channel`) is an audited rejection.
- Every command of a push is decided; anything unreadable or past a bound counts as a workflow
  change or a refusal, never fewer refusals. A push is buffered in memory (2 per mission at most).
- False positives are accepted by design (a branch from a commit whose workflows differ from every
  head it builds on). Protocol, bounds, capabilities: handbook [git-remote](../handbook/git-remote.md).
- The wire code (pkt-lines, command lists, advertisement) is ours, in `packages/plugin-sdk/src/git/`.

## Amendment 2026-12-23: a pushed ref is decided on where its commits come from

The review took as its base any branch GitHub lists (the code's "D4 ter"): a commit some branch
already holds was taken as known. That let a push copy a branch the mission does not read: a ref
created, fast-forwarded or forced onto the head of a branch outside the mission compared empty
with that branch, and passed with an empty pack. Risk model §2.1 now says the source of a copy is
read, so:

- Before the pack is stored, each written ref (create, fast-forward, force; a delete copies
  nothing) is walked from its new commit through the commits the pack carries, at most 250 (the
  most commits GitHub's compare API lists, [Compare two
  commits](https://docs.github.com/en/rest/commits/commits#compare-two-commits)); past the bound the
  push is refused, its hint saying to push in smaller steps or from a branch the mission reads.
- The parents the pack does not carry are already at GitHub; each must be reachable from the head
  of a branch the mission reaches (never every head of the repository), at most 20 compare calls
  for the whole push, past which it is refused with the same hint. The branches it is reached from
  are the ones the call then reads. Only a commit reachable from the update's `old`, the history
  the branch already had, is exempt and adds no part (`old` as GitHub holds it now: the gateway
  reads the branch's head rather than trust the client's claim, which receive-pack refuses
  under the ref's lock when it differs): in a fast-forward, each commit of
  `old..new` is in the pack or reachable from another branch of the mission, judged in
  `read-code`, so advancing a held branch to the head of a branch outside the mission that
  descends from `old` is refused; a force to an ancestor of `old` is exempt. Those branches are parts of the same `github__git_push` call,
  given by one SDK hook and decided like every other part, approval, limits and audit included: no
  path of its own in the git door.
- A refusal there leaves nothing at GitHub, neither ref nor object: nothing is stored yet.
- The review that follows the store takes its base among the heads of the branches the mission
  reaches too, never every branch of the repository: the commits it calls new are those no
  branch of the mission holds.

Rejected: the git door giving the review only the branches the mission holds in read. It would
decide a right outside the risk stage, skipping its gates (approval first, limits, windows), and
leave no audit of each base (Refacto, 2026-12-23).

## Rejected alternatives

### Store the pack at GitHub first, decide after the review

The defect itself: the change reaches the provider before the mission decides.

### A persistent mirror, or a clone per push

A stateful instance holding every repository, or a disk and a clone per push (the way out if
GitHub's compare limits bite).

### FINOS GitProxy, or GitHub rulesets alone

A second application duplicating missions and audit (which checked only the first ref of a
multi-ref push); rulesets know nothing of budgets or approvals.

### A credential helper trading the key for minted tokens

The token still leaves and nothing is enforced at push time.

### Force and delete through REST after a re-read

The API has no compare-and-swap; receive-pack checks `old` under the ref's lock.
