---
title: A commit gets one CI verdict, from parallel jobs, and main or a release reuses it
status: accepted
date: 2026-12-01
author: Renaud Pelissier
---

# A commit gets one CI verdict, from parallel jobs, and main or a release reuses it

## Context

Every change reaches `main` by fast-forward to a commit whose branch run is green, so `main`
receives exactly the tree that was checked. The old pipeline ran every check in series in one job,
to save billed minutes the public repository does not pay, and ran it again on `main` and in the
release gates: a change took about 23 minutes from push to green `main`, 44 % of it re-checking a
commit already green.

## Decision

`ci.yml` runs its checks as parallel jobs, summed up by one job named `audit`, and the length of a
run is that of its longest job. A push to `main` and the release gates first look for a green push
run of the same commit; when there is one, every job stands down and `audit` reports that verdict.
A commit without one (rebased, or pushed straight to `main`) is checked in full.

## Consequences

- A new check is a job of its own (or a step of the job of its kind), never a step appended to a
  long job; `audit` lists it in its `needs`.
- Branch protection and release jobs wait on `audit`, which sums up every check job and `e2e`,
  never on a check job by name.
- A check only means something on the commit it ran on: reusing a verdict requires the same SHA,
  never the same tree on another commit.
- The weekly run still checks `main` in full, with the image scan and the coverage report.

## Rejected alternatives

### One job, in series, cheapest check first

Fewer billed roundings and an early stop on the first failure, but the run lasts the sum of its
checks (about 10 minutes); minutes are free on this public repository.

### Every commit of main checked again after its branch

A verdict per push to `main`, but on the same SHA it can only repeat the branch's answer; the
weekly full run catches what time changes (a new advisory, a new rule).
