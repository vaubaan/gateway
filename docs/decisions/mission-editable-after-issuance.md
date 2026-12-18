---
title: A mission is edited after issuance by a user who reaches it, judged by issuance's own check on what moves, on the same tokens and counters
status: accepted
date: 2026-10-24
---

# A mission is edited after issuance by a user who reaches it

## Context

A missing permission or a resource created after issuance meant a new mission: a new key for every
token, a new session and counters at zero. Edits must not become a second validation that drifts
from issuance, nor a way to reset what was already spent.

## Decision

A user who reaches the mission edits everything its draft holds except its period, at once and on
the same tokens, session and counters. The edited draft goes through issuance's preview under that
user's current authority (only labels of accounts they are a user of may join), and `judgeEdit` keeps only the issues about what the edit
moves.

## Consequences

- `MissionDraft` is the one shape for creation, preview, duplication and edit; `judgeEdit` is the
  one place saying which creation issues bind an edit.
- "Edit mission" is the one hand edit of a live mission: no separate page; a granted "add this
  label" is judged as the answering user's edit of the mission.
- Used stays used: a lowered quota under the counters exhausts the permission; a permission removed
  and re-added in the same period finds its counter.
- An edit carries the `revision` it started from and applies in one transaction; open claims and
  requests on removed labels are closed with it.
- No agent credential edits a mission: neither the execution door nor the management door is
  handed the method.

## Rejected alternatives

### Reissue the mission

Forces a key replacement on every holder for a forgotten permission or resource.

### Re-run the whole preview and refuse on any issue

Refuses a lowered limit because a resource went stale or an account needs reconnecting.

### Allow the period to change

The period keys the counters and gate openings: a silent reset or a broken counters/audit
invariant.

### Let a connected app edit the missions it issued

An enlargement of a live mission that nobody sees issued; an agent would authorize its own
escalation.

## Amendment 2026-12-11 — the store checks again only what an edit moves

Owner decision (dogfood: an edit of "vaubaan cloud" answered 500). `judgeEdit` already kept only
the issues about what moves, but `MissionsRepo.edit` checked the whole mission again and threw on
anything it held from before: a rule added since or an item relabelled since
(`RuleBrokenError`), a line no catalog knows any more, an item no longer found. Nothing caught
it, so nobody could save anything on that mission. Now the store checks, in the edit's
transaction, only the lines the edit adds or changes and the accounts whose holdings it changes.
An account left as stored keeps what it held, and what it breaks stays refused at each call
(`rule_broken`). `judgeEdit` counts `rule-broken` only when the account's selection moves. A
store refusal the judgement did not foresee is answered as an issue (422), never a 500
(`store-refusals.ts`).

Rejected: **refuse the whole edit while any part is broken** (the user must first repair an
account the edit does not touch, and gets nothing saved until then, the very lock the dogfood hit);
**repair the broken part during the edit** (changes a part of the mission the user did not touch, without
them seeing it: an edit never moves what the user did not see).

## Amendment 2026-12-13 (accepted): rights on the account's labels

Amended by [each-label-carries-its-rights-a-mission-picks-labels](each-label-carries-its-rights-a-mission-picks-labels.md).
A mission's edit covers its name, accounts and the labels picked within each (no expiry since
2026-12-18: a mission lasts until revoked):
there are no permissions, quotas, rate limits or gates on a mission to edit any more; they are
edited on the label by any user of the account and apply to every mission holding it from the next call.
