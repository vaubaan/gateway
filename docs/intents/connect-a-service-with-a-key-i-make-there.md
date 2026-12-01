---
title: Connect a service with a key I make there
status: proposed
actors: [developer, team-lead]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-01
---

# Connect a service with a key I make there

As a person who connects an account, I want to make the key at the service the way its screens
offer, and paste it once, so that the gateway reaches what that key opens and nothing else, with no
second visit to the service because the guide described screens that no longer exist.

## Connect a Vercel token limited to several projects

status: proposed
requires: account, service, resource
creates: account
relieves: a-token-that-can-do-anything
spec: ../spec/vaubaan-gateway-07-workflows.md#72-connect-an-account
acceptance:

- A Vercel token limited to two projects of a team, pasted on the Vercel connect form, connects one account whose resources are those two projects and no other project of the team
- The check at paste names the projects the token reaches; a token that reaches no project is refused with a sentence that says which scope to choose at Vercel
- A refusal on the Vercel form names Vercel once ("Vercel: …"), never another service, and never "Vercel: Vercel:"
- Accounts connected before with a Team ID or a Project ID keep working without being reconnected

## Follow the token guide on the screens the service shows today

status: proposed
requires: service, plugin
delivers: my-first-governed-call-in-minutes
spec: ../spec/vaubaan-gateway-07-workflows.md#72-connect-an-account
acceptance:

- The Vercel guide names the choices of Vercel's token screen as it reads today: the projects the token is limited to, and the "Full access" permission preset
- The guide says that "Full access" is the expected choice, because each mission narrows what the account may do
- No step of the Vercel guide names a choice that Vercel's screen does not offer
