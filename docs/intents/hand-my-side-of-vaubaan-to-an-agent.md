---
title: Hand my side of Vaubaan to an agent
status: proposed
actors: [developer, team-lead]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-13
---

# Hand my side of Vaubaan to an agent

As a person whose agents work through Vaubaan, I want another agent to take my place where I
choose (answering what my agents ask, holding an account, setting up my channels) so that work
goes on when I am not the one at the screen, while every act still answers to a person.

## Let an agent answer what my agents ask

### Let an agent answer my requests within rules I set

status: proposed
relieves: interrupted-all-the-time-or-not-when-it-mattered
requires: request, mission, vaubaan-account
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-bis-management-surface-the-vaubaan-plugin
acceptance:

- A mission on my Vaubaan account can hold the right to answer the requests of the accounts I am a user of, limited and asking like any other right
- The agent reads the open requests it may answer, with the call each one is about, and grants or refuses one with a tool; the answer counts as an answer of a user of the account, and the audit names the answering mission
- It never answers a request raised by its own mission, nor by a mission it prepared or that prepared it: no agent approves itself, directly or through a chain
- Any user of the account removes that right in one act; every request it answered stays in the history with the mission that answered it

### Let an agent that answers learn of a request without a page

status: proposed
requires: request, channel
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-bis-notifications
acceptance:

- The request id the bell sends to a generic address is enough for the answering agent to read the request and answer it with its tools, with no page to open
- A request no agent may answer still rings every user of the account whose bell is on, by every channel they set

## Give an agent a place of its own

### Give an agent its own account on my instance

status: deprecated
requires: mission
spec: ../spec/vaubaan-gateway.md#3-vocabulary
acceptance:

- An administrator adds an agent to the instance, shown as an agent wherever people are listed and in the audit
- It signs in with a key, never a password, a second factor or a browser, and creates missions and connects accounts under the same rules as a person
- Its working hours are every day, all day, until changed
- Every mission it creates names a person who answers for it and can stop it

### Set up my notifications from an agent

status: proposed
requires: channel, working-hours, vaubaan-account
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-bis-management-surface-the-vaubaan-plugin
acceptance:

- An agent holding a mission of my Vaubaan account adds a generic address of mine to my bell after the same test message, and receives its signing secret once, in the tool's answer
- It sets my working hours the same way; each change is audited as mine, with the mission named
- Neither can be done for another person
