---
title: Connect a service with a key I make there
status: proposed
actors: [developer, team-lead]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-02
---

# Connect a service with a key I make there

As a person who connects an account, I want to make the key at the service the way its screens
offer, and paste it once, so that the gateway reaches what that key opens and nothing else, with no
second visit to the service because the guide described screens that no longer exist.

## Connect a Supabase token limited to chosen projects

status: proposed
requires: account, service, resource
creates: account
relieves: a-token-that-can-do-anything
spec: ../spec/vaubaan-gateway-07-workflows.md#72-connect-an-account
acceptance:

- A Supabase access token whose Resource access is two projects of an organization, pasted on the Supabase connect form, connects one account whose resources are those two projects and no other project of the organization
- The check at paste names the account after the projects the token reaches when Supabase refuses it the list of organizations, and after the organizations when it allows it
- A token that reaches no project is refused with a sentence that says what to choose at Supabase: the projects under Resource access, and Projects (account-wide) at Read only
- A refusal on the Supabase form names Supabase once ("Supabase: …"), never another service
- Accounts connected before with a token over the whole organization keep working without being reconnected

## Follow the token guide on the screens the service shows today

status: proposed
requires: service, plugin
delivers: my-first-governed-call-in-minutes
spec: ../spec/vaubaan-gateway-07-workflows.md#72-connect-an-account
acceptance:

- The Supabase guide names the choices of Supabase's token screen as it reads today: Resource access › Project with the organization and the projects the agents will use, the Full access preset, and Expires in
- The guide says that Full access is the expected choice, because each mission narrows what the account may do
- Each permission the guide lists carries the name Supabase's token screen and documentation give it, Projects (account-wide) included
- No step of the Supabase guide names a choice that Supabase's screen does not offer
