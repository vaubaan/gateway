---
title: A commit gets one CI verdict, from parallel jobs, and its release reuses it
status: accepted
date: 2026-12-01
author: Renaud Pelissier
---

# A commit gets one CI verdict, from parallel jobs, and its release reuses it

## Context

CI runs for releases only: a change reaches `main` after the checks on the agent's machine, and a
maintainer runs `ci.yml` by hand on a release's commit before its tag. The old pipeline ran every check in series in one job,
to save billed minutes the public repository does not pay, and ran it again on `main` and in the
release gates: a change took about 23 minutes from push to green `main`, 44 % of it re-checking a
commit already green.

## Decision

`ci.yml` runs its checks as parallel jobs, summed up by one job named `audit`, and the length of a
run is that of its longest job. The release gates first look for a green manual run of the same
commit; when there is one, every job stands down and `audit` reports that verdict. A commit
without one is checked in full.

## Consequences

- A new check is a job of its own (or a step of the job of its kind), never a step appended to a
  long job; `audit` lists it in its `needs`.
- Branch protection and release jobs wait on `audit`, which sums up every check job and `e2e`,
  never on a check job by name.
- A check only means something on the commit it ran on: reusing a verdict requires the same SHA,
  never the same tree on another commit.
- The manual run before a tag checks the release's commit in full, with the image scan and the
  coverage report; no schedule runs `ci.yml`.

## Rejected alternatives

### One job, in series, cheapest check first

Fewer billed roundings and an early stop on the first failure, but the run lasts the sum of its
checks (about 10 minutes); minutes are free on this public repository.

### Every commit of main checked again after its branch

A verdict per push to `main`, but on the same SHA it can only repeat the branch's answer; the
full run before each tag catches what time changes (a new advisory, a new rule).
