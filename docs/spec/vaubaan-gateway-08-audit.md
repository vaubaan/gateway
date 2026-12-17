---
title: Vaubaan Gateway spec §8 — Audit
status: draft
---

# Vaubaan Gateway spec — §8 Audit

Part of the [Vaubaan Gateway spec](vaubaan-gateway.md); section numbers are the ones the code and the docs cite ("spec §8").

## 8. Audit

Every call, allowed or refused, leaves exactly one record (invariant 9), and so does every
administrative act.

- **A call**: timestamp, mission, token (its name), account and the path the call named in the
  service's words (team › project › environment, as far as all its parts agree, each item with the
  name it had then: the Activity's "Where"), tool, argument hash, **its parts** (resource, action,
  label, and which condition failed), the rights read (each distinct snapshot stored once,
  [audit-risk-snapshot-stored-once](../decisions/audit-risk-snapshot-stored-once.md)), decision with
  its code or reason, the request it raised, approval consumed, remaining count after the call for
  each label and action it counted on, agent label, upstream latency, bytes sent to the service and
  received from it (a forwarded call only: what the arguments or a git push's pack weighed, what the
  result or a fetch's pack weighed; nothing for a refused call), client origin. A call cut by a
  plugin's rate ceiling is recorded too. Field shapes: [gateway-risk-model](./gateway-risk-model.md)
  §12.
- **An administrative act**: timestamp, user, act, object, previous and new state when meaningful,
  and, when it came through the `vaubaan` plugin (§4.1 bis), the mission whose token made the call
  (that call is also in the mission's own activity, like any call). Acts include every change of an
  account and its users and bells, rules, labels and rights; of a mission (creation and who made it,
  edit, revocation) and its tokens (made, renamed, replaced, revoked, and by whom); of a request
  (raised, answered, refused, or expired unanswered — written by the gateway on its schedule); of an
  administrator, admin rule, sign-in provider, second factor, master-key recovery and configuration.
  Who made a mission or a token is kept here, as information: it gives no right.
  Records written by the retired management door keep naming its client.
- **Who reads what**: a user reads the records of the missions they reach now and of the accounts
  they are a user of now; an operator reads every record, and alone those about administrators and
  people; the bootstrap token reads administrative records and no call. Nobody reads arguments;
  their fingerprint is shown only to the users of the account a call touched.
- **Retention** is configured, 90 days by default; no cold archive. It also purges mission log
  history (mission log events, counters of periods ended longer ago) and never what the current
  period rests on (its counters, counters reset by granted requests). The versions of a mission's
  configuration (§4.2 "History") are not audit: retention never purges them; they stay as long as
  the mission ([mission-versions-kept-with-the-mission](../decisions/mission-versions-kept-with-the-mission.md))
  and are in every backup.
