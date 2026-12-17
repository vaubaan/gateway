---
title: Vaubaan Gateway spec §1 — Vision
status: draft
---

# Vaubaan Gateway spec — §1 Vision

Part of the [Vaubaan Gateway spec](vaubaan-gateway.md); section numbers are the ones the code and the docs cite ("spec §1").

## 1. Vision

**Let your agent work alone. It stops where you said.** Vaubaan gives a person's agents missions
instead of credentials: first one person on their own computer, then the team they bring, on a
server their company runs, where the agents reach its cloud services without ever holding a
credential, within a declared objective.

The promise and its proof come from the product research of 2026-11-19 and 2026-11-20
([the table](../research/2026-11-19-personas.md), [the façade](../research/2026-11-20-facade.md)),
decided by the owner; who it serves is in [docs/profiles](../profiles/README.md).

**Three pillars**, each shown with its proof wherever the product is presented:

- **It works alone.** The person sorts resources into labels and picks a template; Vaubaan writes
  each right and its limit.
- **It stops where you said.** What cannot be repaired waits for the person, with the exact call in
  front of them; everything else outside the mission is refused with a reason the agent can read.
- **It never holds your keys.** Credentials stay encrypted in Vaubaan; the agent holds a mission's
  token; every call is recorded.

"Then your team" is not a fourth pillar but the second act: the same missions, accounts with
several users as equals, a token per agent.

**What it replaces.** For one person the first competitor is not another gateway but the agent
client's own "allow once / always": it asks per tool, only while the person watches, and never
reads the arguments. Vaubaan decides on the arguments, counts, and keeps deciding while the person
is away.

**Where the value is born.** In one place: the decision under the tool's name — a merge into a
protected branch is not a push — made by a reviewed plugin that splits a call and its arguments
into parts, one resource and one action each, that a human can read. The project's asset is the set
of plugins' trees and actions, not the server.
The person feels it at two moments: the silence (an hour of real work, nothing asked, everything
recorded) and the yes (one grave action stopped, shown in clear, decided in seconds). What the
person buys is autonomy; security is the condition, not the product. The value is paid for by
others: the administrator who installs, the plugin author who models a service, and the security
reviewer who gains nothing and can block everything; a friction on their side costs more than one
on the person's.

**Moments that decide adoption** (the façade's M1–M7; the site's work toward them is
[website](./website.md) §1):

| #   | Moment                                                   | For whom              | Target                                        |
| --- | -------------------------------------------------------- | --------------------- | --------------------------------------------- |
| M1  | I see it refuse, before installing                       | everyone              | ten seconds on the landing                    |
| M2  | My first governed call, on my own account                | the person alone      | under ten minutes from download               |
| M3  | The silence: an hour of real work, nothing asked         | the person            | day one, right after M2                       |
| M4  | The yes: a merge or a client mail stopped, read, granted | the person            | ten seconds, and the agent resumes on its own |
| M5  | My token, without asking anyone                          | the teammate          | one click                                     |
| M6  | They wrote what they do not protect                      | the security reviewer | two clicks from anywhere                      |
| M7  | My plugin runs on a real instance                        | the plugin author     | one afternoon                                 |

The rules that follow:

1. **Credentials stay inside the company**, on its network, behind its identity provider.
2. **A token is a name and a mission, not a person.** The labels of the mission say which
   resources, their rights which actions, how many per period and which ask first; a looping agent
   stops on the mission's own counters.
3. **One kind of user, equals on an account.** Every user of an account manages it; a user reaches
   a mission by being a user of every account its labels come from. The chain stops at the mission:
   no machine-to-machine delegation.
4. **The executor cannot enlarge itself.** A refusal is structured, names the condition that failed
   and raises at most one request, which a user of the account answers.
5. **An agent may prepare missions; a human answers requests.**
6. **Trust in plugins comes from usage**: written against public docs, unit-tested on
   classification, validated by anonymous reports.

### 1.1 Explicitly out of scope

- **No multi-tenancy.** One instance, one company.
- **No identity beyond the instance's own**: no magic link, proprietary SSO or federation, no
  account linking. An invitation is an allow-list entry, not a credential.
- **No high availability.** One process, embedded store; cache, rate limit and counters local to it.
- **No data migration from v4.** Accounts are reconnected and missions issued again by hand.
- **No CLI or SDK proxy.** Only MCP and the git remote (§4.1 ter) are intercepted
  ([mcp-only-mvp-scope](../decisions/mcp-only-mvp-scope.md)).
- **No general-purpose secret management**, and no cloud resource provisioning by the instance
  itself.
- **No policy composed by the instance from a natural-language task**: that is the client's job;
  the plugin's default rules and the templates are the instance-side help.
- **No agent that answers requests** in a person's place: planned later, as a feature of its own
  (§11.2).
- **No call held waiting on its own decision.** A refused call is answered at once and nothing of
  it is held: a human steps in outside the call (structured refusal, decision in the inbox,
  replay). An agent may then read the state of its request, or wait for it with its request tool,
  bounded by a delay it chooses under the instance's ceiling, which answers the state as soon as
  the request is answered and at the latest at that delay (§4.1). No notification a mission depends
  on (§4.2 bis)
  ([unified-gates-drop-confirm](../decisions/unified-gates-drop-confirm.md),
  [bounded-wait-for-a-decision](../decisions/bounded-wait-for-a-decision.md)).
- **No native mobile application**, and **no notification through a network the instance must
  register at** — a consumer messaging platform with a business account and a fee per message, or
  text messages. The interface installed from the browser is the mobile client (§4.2 bis).
- **No integration tests against real services**, and **no telemetry by default** (§9).
