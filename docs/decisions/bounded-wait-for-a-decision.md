---
title: An agent waits for a decision with a call of its own, bounded by a delay it chooses under the instance's ceiling
status: accepted
date: 2026-12-13
author: Renaud Pelissier
---

# An agent waits for a decision with a call of its own, bounded by a delay it chooses under the instance's ceiling

## Context

A call refused `approval-required` (or any refusal that opens a request) is answered at once and
nothing is held (spec §1). The agent then learnt the answer only by replaying the call: each replay
is a refused call in the audit, counts against the mission's surface rate, cannot tell "still
waiting" from "refused" (a replay after a refusal opens a new request and rings again),
and a grant is usable ten minutes only. The operator wants the agent to be told instead (decision
P589, 2026-12-13).

## Decision

One host tool on the execution door, `vaubaan__request`, answered by the gateway with no plugin and
no budget (two tools until 2026-12-18): given a request of the calling mission, it reads its state,
adds the agent's reason, or waits for it, for a delay the agent
chooses (`timeout_seconds`) capped by `requests.wait_max_seconds`, and answers the state as soon as
the request leaves `open` — or at the deadline, still open, so that the agent chooses to wait again
or to change course. While it waits it sends a progress heartbeat to a caller that asked for one.
The refused call itself is still answered at once: what waits is the agent's own question, never a
call to a service.

## Consequences

- A grant reaches the agent within a second in the process that decided it (an in-process wake),
  within one heartbeat interval otherwise (the wait reads the store again at each beat).
- A wait holds an HTTP request open: a proxy idle timeout shorter than the heartbeat cuts a caller
  that asked for none; the ceiling bounds what a wait holds.
- The tool leaves one `allowed` audit entry per call and never a refused call; reading another
  mission's request answers "unknown".
- The spec §1 line "No call held waiting" now reads "on its own decision".

## Rejected alternatives

### Holding the refused call open until the decision

The service call, its budget and its approval would wait on a person; one refused call would hold a
connection for hours.

### MCP resource subscriptions or tasks

A resource update does not reach the model in the clients agents use today, and the SDK the door
runs carries the 2025-11-25 task vocabulary with no runtime.

### Replaying the call in a loop (the state before)

Refused calls in the audit, the surface rate spent, and no way to tell a refusal from a wait.
