---
title: Vaubaan Gateway spec §11 — v1 decisions & open questions
status: draft
---

# Vaubaan Gateway spec — §11 v1 decisions & open questions

Part of the [Vaubaan Gateway spec](vaubaan-gateway.md); section numbers are the ones the code and the docs cite ("spec §11").

## 11. v1 decisions & open questions

### 11.1 Settled decisions

The rules above are settled; their reasons live in the ADRs they link, and in
[pivot-v4-to-v5-on-prem-mission-tokens](../decisions/pivot-v4-to-v5-on-prem-mission-tokens.md),
[interface-redesign-vocabulary-and-design-system](../decisions/interface-redesign-vocabulary-and-design-system.md),
[github-sign-in](../decisions/github-sign-in.md),
[gmail-over-imap-with-an-app-password](../decisions/gmail-over-imap-with-an-app-password.md) and the
telemetry decision linked from §9. A question an ADR settles leaves §11.2.

- **The target model** — twelve words, one decision, ten invariants, assumptions A1 to A5 confirmed
  ([the-ideal-model-is-the-reference-target](../decisions/the-ideal-model-is-the-reference-target.md)).
- **Who answers a request.** Any user of the account the failed part touches; the first answer
  settles it; who is rung is each user's bell (§3.6).
- **Never alone binds users, not administration.** The last user cannot leave and the last lit bell
  cannot be muted; deactivating a user is never blocked, and an account left with no user waits for
  an administrator (§2.3).
- **The rate ceiling is the plugin's.** Not a right, not settable by users; a call it cuts is
  `rate-limited`, outside the four refusals (§3.2).
- **The agent's contract.** One request tool and four refusal codes named after their failing
  condition, no alias (§4.1).
- **What the upgrade keeps of who is rung and who holds a mission** (P761, closed). The bells are
  lit for the people notified today, beyond the groups unfolded (§7.1). A mission's member who is not
  a user of all its accounts loses access to it in the interface; their key becomes a named
  token of the mission and keeps working. The active tokens of missions orphaned at the upgrade are
  revoked; the missions stay.
- **Demo data and use cases** are required of every plugin, checked by the test kit and the
  catalog's declaration check, never when a gateway loads a plugin (risk model §15).

### 11.2 Open questions

Not decided, or a v1 assumption usage may overturn.

- **Answering from a notification.** v1: none, not even a refusal. Revisit if users ask to
  refuse from the lock screen without opening the interface.
- **Notification digest.** v1: one notification per event. A daily mail digest for alerts?
- **Agent label.** How a client transmits it, and whether an orchestrator imposes it on sub-agents.
- **Scope of the management tools.** Missions only in v1; adding a user to an account stays a
  human gesture.
- **Per-tool discovery.** Should plugins declare per tool the actions it can have, so a mission lists
  only what it can call (§4.1)?
- **Audit export.** Format and scope beyond local retention.
- **An agent in a person's place** (intents
  [hand-my-side-of-vaubaan-to-an-agent](../intents/hand-my-side-of-vaubaan-to-an-agent.md)). An
  agent that answers requests is planned after the target model, as a feature of its own. v1
  assumes a human at three places: a **User** is "a human" (§0), a yes "is given in the interface
  only" (§0 Notification; bearers are refused on the request pages, §4.2), and Settings, a
  generic address's secret included, need a web session. An agent may already wait for and read an
  answer (§4.1), receive requests at a generic address (§4.2 bis), prepare missions and connect
  accounts (§4.1 bis, quater). To settle before any code: may an agent answer a request, under
  which permission, and with which bound against approving itself through a chain; is an agent a
  kind of user, with which sign-in and which person answering for it.
- **The demo and the local instance** (research Q3). Are the simulated demo and a real instance on
  one computer one thing or two? If the local instance ships with a simulated service already
  connected, the demo becomes the first minute of the real product.
- **Granularity of an action.** How fine a plugin cuts its actions (a push and a force push, a draft
  and a send as two actions) before the use cases make their limits readable.
