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

- **What a share carries.** The account and its beneficiary, nothing else: no list; the target
  becomes an owner, editing the labels, rules, rights and validators; whoever holds the account
  shares it on, and each share stands on its own
  ([a-share-gives-the-whole-connection](../decisions/a-share-gives-the-whole-connection.md)).
- **Who answers a request** (settled 2026-12-13; research Q4). The validators of the
  account the request touches: every owner by default, narrowable by the owners to some of them;
  the first answer settles it (§3.6;
  [each-label-carries-its-rights-a-mission-picks-labels](../decisions/each-label-carries-its-rights-a-mission-picks-labels.md)).

### 11.2 Open questions

Not decided, or a v1 assumption usage may overturn.

- **Local groups.** Without sign-in provider groups, may any user create a group? v1: operator only.
- **Transfer to a group one is not a member of?** v1: no; the operator can through `unowned`.
- **Answering from a notification.** v1: none, not even a refusal. Revisit if creators ask to
  refuse from the lock screen without opening the interface.
- **Notification digest.** v1: one notification per event. A daily mail digest for alerts?
- **Agent label.** How a client transmits it, and whether an orchestrator imposes it on sub-agents.
- **Scope of the management tools.** Missions only in v1; sharing stays a human gesture.
- **Per-tool discovery.** Should plugins declare per tool the risks it can touch, so a mission lists
  only what it can call (§4.1)?
- **Audit export.** Format and scope beyond local retention.
- **An agent in a person's place** (intents
  [hand-my-side-of-vaubaan-to-an-agent](../intents/hand-my-side-of-vaubaan-to-an-agent.md)). v1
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
