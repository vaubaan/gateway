---
title: Let my agent work alone on a mission
status: proposed
actors: [developer, consultant]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-25
---

# Let my agent work alone on a mission

As a person giving my agent real work, I want to write once what it may do and then leave it alone,
so that it works without me until it reaches what I kept for myself.

## Write what my agent may do

### Create a mission by ticking what my agent may do

status: implemented
requires: account, resource, macro-action
creates: mission, mission-token
anchors: apps/gateway/src/server/missions/mission-issuance.ts, apps/gateway/tests/integration/missions/mission-lifecycle.test.ts, apps/gateway/tests/integration/missions/permissions.test.ts
relieves: a-token-that-can-do-anything
delivers: never-handing-over-a-credential
spec: ../spec/vaubaan-gateway-07-workflows.md#74-create-a-mission

### Give every macro-action of a card one trust level at once

status: deprecated
requires: mission, macro-action
anchors: apps/gateway/src/app/(app)/missions/new/form-state.ts, apps/gateway/src/app/(app)/missions/new/form-state.test.ts
spec: ../spec/vaubaan-gateway-07-workflows.md#74-create-a-mission
acceptance:

- The foot of a card reads "Set every row to" with each trust level ("Careful"…), as soon as the card opens, without waiting for a first tick.
- It sets every row of the card to that level, ticked or not: an unticked row is ticked at it.

### See which environment a permission needs while I create the mission

status: deprecated
requires: mission, resource
relieves: a-permission-that-silently-needs-a-label
spec: ../spec/vaubaan-gateway-07-workflows.md#74-create-a-mission
acceptance:

- When a ticked permission is bound to an environment no chosen resource carries, the mission page says so next to it and names the resources to label
- Labelling a resource from there brings me back to the mission with the permission granted

### Type a limit as I would write it

status: implemented
requires: mission, quota
relieves: interrupted-all-the-time-or-not-when-it-mattered
anchors: apps/gateway/src/components/ui/NumberInput.tsx, apps/gateway/src/app/(app)/waiting/limit-answer.tsx, apps/gateway/tests/unit/components/number-input.test.tsx

### Go back to a version of the mission that worked

status: implemented
requires: mission
anchors: apps/gateway/src/server/missions/history.ts, apps/gateway/tests/integration/missions/versions.test.ts
spec: ../spec/vaubaan-gateway-07-workflows.md#74-ter-restore-a-version

## Let it work while I am away

### Let my agent call within its mission's limits

status: implemented
requires: mission-token
creates: event, mission-log
anchors: apps/gateway/src/server/execution/door.ts, apps/gateway/src/server/budget/decide.ts, apps/gateway/tests/integration/execution/pipeline.test.ts, apps/gateway/tests/integration/budget/mission-log-service.test.ts
relieves: interrupted-all-the-time-or-not-when-it-mattered
delivers: my-agent-works-alone-on-real-things, the-recap-prepared-while-i-do-something-else
spec: ../spec/vaubaan-gateway-07-workflows.md#75-execute

### Let my agent act on what its mission holds even when the mission leaves the account's root out

status: implemented
requires: mission-token, mission
relieves: an-agent-that-keeps-hitting-walls
anchors: apps/gateway/src/server/execution/account-root.ts, apps/gateway/src/server/execution/upstream-stage.ts, apps/gateway/src/server/git/upstream.ts, packages/plugin-sdk/src/plugin.ts, packages/plugin-sdk/src/testing/execute-context.ts, apps/gateway/tests/integration/execution/root-in-execute.test.ts
spec: ../spec/vaubaan-gateway-07-workflows.md#75-execute

### Let my agent push a change of more than 300 files when I raise the GitHub account's limit

status: implemented
requires: mission-token, mission
anchors: plugins/github/src/settings.ts, plugins/github/src/git-rest.ts, plugins/github/src/git-review.ts, plugins/github/tests/unit/git-rest.test.ts, plugins/github/tests/unit/git-moves.test.ts
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/vaubaan-gateway-07-workflows.md#75-execute
acceptance:

- A GitHub account has a setting "Files a push may change", edited on the account's page: empty means 300, today's limit; it accepts a whole number from 300 to 5000
- A pushed ref changing more files than GitHub's compare lists (300) is still reviewed when the setting allows it: the review lists every path the ref changes against its merge base by comparing the two trees, and judges every one of them, workflow files included
- A ref changing more files than the setting allows is refused before anything is stored, with the number it changes, the account's limit and where to raise it
- A tree GitHub truncates, or a ref bringing more commits than the review reads (250 compared, 100 for a repository's first branch), is still refused as today: the setting raises the files only
- A repository's first branch is held to the same setting

### Read what my agent did

status: implemented
requires: mission-log
anchors: apps/gateway/src/server/audit/mission-log-view.ts, apps/gateway/tests/integration/audit/mission-log.test.ts
delivers: my-agent-works-alone-on-real-things
spec: ../spec/vaubaan-gateway-08-audit.md#8-audit

### Read everything that happened in one place

status: implemented
requires: audit, mission-log
anchors: apps/gateway/src/app/(app)/activity/record/page.tsx, apps/gateway/src/server/audit/filters.ts, apps/gateway/src/server/audit/query-service.ts, apps/gateway/src/server/store/repositories/audit-sql.ts, apps/gateway/src/server/requests/request-service.ts, apps/gateway/src/server/requests/expiry.ts, apps/gateway/src/app/(app)/missions/[id]/activity/record-links.ts, apps/gateway/tests/integration/audit/record-mission-events.test.ts, apps/gateway/tests/e2e/activity-pages.spec.ts
delivers: my-agent-works-alone-on-real-things

### Not be shown a tool the account cannot run

status: implemented
requires: mission-token, account
anchors: packages/plugin-sdk/src/credential.ts, apps/gateway/src/server/execution/resource-stage.ts, apps/gateway/src/server/execution/tools.ts, plugins/vercel/src/credential.ts, apps/gateway/src/server/execution/unavailable-tools.test.ts
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-execution-surface
acceptance:

- `tools/list` leaves out a tool that none of the mission's accounts of its service can run, given the way each account was connected (a Vercel key scoped to one project cannot run the tools that need Vercel's MCP server)
- The same tool through another account of the mission that can run it stays listed
- A call that names such a tool anyway is refused before the budget, with a code and a hint naming the kind of account that runs it

### Read why a plugin declined my agent's call, and what to do next

status: implemented
requires: mission-token
anchors: packages/plugin-sdk/src/refusal.ts, packages/gateway-core/src/errors.ts, apps/gateway/src/server/execution/upstream-stage.ts, apps/gateway/tests/integration/execution/call-declined.test.ts
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-execution-surface
acceptance:

- A call the plugin declines itself (an argument, a target, a guard; not a failure of the service) is answered like the gateway's own refusals: a code, the plugin's reason and a hint saying what to change or whom to ask
- A plugin that gives no hint gets the gateway's default one; the reason is never lost
- The record of the call says the plugin declined it, apart from a failure of the service

### Read a code and a hint when a plugin declines to split my agent's call

status: implemented
requires: mission-token
anchors: packages/plugin-sdk/src/parts.ts, packages/plugin-sdk/src/testing/declines.ts, packages/gateway-core/src/parts-gateway.ts, packages/gateway-core/src/risk-gateway.ts, packages/gateway-core/src/pipeline.ts, apps/gateway/src/server/execution/resource-stage.ts, apps/gateway/tests/integration/execution/declined-unknown-value.test.ts, apps/gateway/tests/integration/execution/parts-declined.test.ts, apps/gateway/tests/integration/requests/reach-resource-github.test.ts
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-execution-surface

### Be told a tool is unknown when its plugin does not declare it

status: proposed
requires: mission-token
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-execution-surface
acceptance:

- A call to a tool named under the prefix of a loaded plugin that the plugin does not declare is refused by the gateway before the plugin reads it, with the same text as a tool no service declares: `unknown tool '<name>': no service of this instance declares it.`
- The plugin's split is never called for it, and nothing is sent to the service
- The call is recorded in the audit as refused, like any other unknown tool

### Not pay for a call the plugin declined before reaching the service

status: proposed
requires: mission-token
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/vaubaan-gateway-03-authority.md#32-the-labels-rights-and-limits
acceptance:

- A call the plugin declines before any request leaves for the service gives back the credit it took
- A call that reached the service keeps its credit, whatever the service answered
- The mission's remaining budget in the catalog counts only the calls that reached the service

### Tell my agent, in the text it reads, why a call was refused and what to do next

status: implemented
requires: mission-token
creates: event
anchors: packages/gateway-core/src/errors.ts, apps/gateway/src/server/execution/door.ts, packages/gateway-core/tests/unit/errors.test.ts, apps/gateway/tests/integration/missions/permissions.test.ts, apps/gateway/tests/integration/execution/pipeline.test.ts
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-execution-surface

### Tell my agent nothing of what its mission does not reach when a plugin declines a call

status: implemented
requires: mission-token
anchors: packages/plugin-sdk/src/testing/declines.ts, packages/plugin-sdk/tests/unit/declines.test.ts, plugins/cloudflare-dns/src/resources.ts, plugins/vercel/src/parts.ts, plugins/railway/src/parts.ts, plugins/fly/src/call.ts, plugins/github-projects/src/call.ts, plugins/ssh/src/parts.ts, plugins/_template/src/parts.ts, plugins/outlook/src/mission-resources.ts, plugins/google-calendar/src/call.ts, plugins/caldav/src/parts.ts, plugins/onedrive/src/call.ts, plugins/google-drive/src/call.ts
relieves: a-token-that-can-do-anything
spec: ../spec/gateway-risk-model.md
acceptance:

- A call an SDK 6 plugin declines reads the same whatever the account holds outside the mission: the refusal names no resource and counts none, and points to the plugin's list tool
- A call that leaves out a resource below the account's root is declined, saying which argument is missing, even when the account holds only one; a call on the root itself needs no argument, and the root is read from the account's declared root or a constant, never as "the only resource" of the list
- A service's alias the agent writes (`primary`, `default`) resolves from the account's declared root alone, never by searching the other resources' facts, and a refusal never says what it stands for; left out, the argument stays required
- The plugin kit checks it on every sample of every SDK 6 plugin: the same refusal with and without resources cloned from the samples' own, and no decoy named or targeted when the argument is left out

### Call a resource by its name without my agent learning what lies outside its mission

status: implemented
requires: mission, resource, account
anchors: packages/plugin-sdk/src/parts.ts, packages/plugin-sdk/src/testing/names.ts, packages/plugin-sdk/tests/unit/names.test.ts, apps/gateway/src/server/execution/resource-stage.ts, apps/gateway/src/server/execution/classify-account.test.ts, plugins/supabase/src/call.ts, plugins/vercel/src/call.ts, plugins/railway/src/call.ts, plugins/railway/src/environments.ts, plugins/cloudflare-dns/src/resources.ts, plugins/upstash-redis/src/call.ts
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/gateway-risk-model.md#31-how-a-call-is-split
acceptance:

- A call that names a resource by its name, when one resource the mission reaches has that name, acts on that resource, whatever the account holds outside the mission under the same name; its parts and its record name that resource's ref
- A name that no resource the mission reaches has is refused `label-not-in-mission`, word for word as a name the account does not list, whether the account holds none, one or several resources of that name outside the mission. So is a value that is no ref but printable text a resource could bear as its name (up to 256 characters, no control character); only a value outside that bound is refused as malformed
- A name that several resources the mission reaches share is declined (`call-declined`), naming those resources' refs and asking for one by its ref; the refusal never names or counts a resource outside the mission
- The agent's refusal never changes with the resources outside the mission: its text, code and fields are the same whatever the account holds outside. The "reach this resource" request the person answers may name the one resource outside the mission of that name, and none when there are none or several. Why: the leak (A51 of the threat model) was a fact told to the agent, that a twin exists or that a value names something; here the agent is told nothing, and only the owner, who answers the request and already sees the whole account, sees which resource the name stands for, which is acceptable
- Calling the same resource by its ref behaves as before, and the plugin kit checks every SDK 6 plugin (`assertNamesStayInMission`): adding resources of the same name outside the mission to its samples changes neither the split for names the mission holds nor the agent's refusal; only the request's target may differ

### Have the kit prove that a decline tells my agent no fact of what its mission does not reach

status: implemented
requires: mission-token
anchors: packages/plugin-sdk/src/testing/declines.ts, packages/plugin-sdk/tests/unit/declines.test.ts, plugins/brevo/src/zones.ts, plugins/github/tests/unit/sdk6.test.ts, plugins/vaubaan/tests/unit/sdk6.test.ts
relieves: a-token-that-can-do-anything
spec: ../spec/gateway-risk-model.md

### Let my agent ask for the label or the account a refusal says the mission lacks

status: deprecated
requires: mission-token
creates: permission-request
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/vaubaan-gateway-03-authority.md#33-bis-asking-for-more-one-request
acceptance:

- A call refused because the mission does not hold the label it reaches, or holds nothing on its account, carries a `refusal_id` and a hint that names the label or the account.
- `vaubaan__request_permission` with that `refusal_id` opens a permission request that names the label or the account to add, and the creator sees it in their inbox.
- Once the creator adds it, the same call goes through; refused, the call stays refused and nothing in the mission changes.

Replaced by "Ask for a resource my agent's mission does not reach without telling it whether the resource exists" ([hold-one-simple-model-of-who-may-do-what](hold-one-simple-model-of-who-may-do-what.md)).

## Answer when it reaches what I kept

### Hear on my phone that a yes waits for me

status: implemented
requires: channel
creates: notification
anchors: apps/gateway/src/server/notifications/dispatch.ts, apps/gateway/tests/integration/notifications/notifications.test.ts
relieves: interrupted-all-the-time-or-not-when-it-mattered
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-bis-notifications

### Follow my requests in the tool I work in

status: implemented
requires: channel, request
creates: notification
anchors: apps/gateway/src/server/crypto/webhook-signature.ts, apps/gateway/src/server/notifications/messaging/transport.ts, apps/gateway/src/server/requests/expiry.ts, apps/gateway/src/components/notifications/AddAddressForm.tsx, apps/gateway/tests/integration/notifications/channels.test.ts, apps/gateway/tests/integration/notifications/notifications.test.ts
relieves: interrupted-all-the-time-or-not-when-it-mattered
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-bis-notifications

### Say when I usually answer

status: implemented
relieves: interrupted-all-the-time-or-not-when-it-mattered
creates: working-hours
anchors: apps/gateway/src/components/notifications/WorkingHoursForm.tsx, apps/gateway/src/server/notifications/working-hours.ts, apps/gateway/src/server/store/repositories/working-hours.ts, apps/gateway/tests/integration/notifications/channels.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

### Let my agent know how long my answer usually takes

status: implemented
relieves: interrupted-all-the-time-or-not-when-it-mattered
requires: request, working-hours
anchors: apps/gateway/src/server/requests/usual-answer.ts, packages/gateway-core/src/usual-answer.ts, apps/gateway/src/server/requests/usual-answer.test.ts, apps/gateway/tests/integration/execution/approval-door.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-execution-surface

### Tell from my list of requests what a permission request asks

status: implemented
requires: permission-request, macro-action
relieves: interrupted-all-the-time-or-not-when-it-mattered
anchors: apps/gateway/src/app/(app)/waiting/parts.tsx, apps/gateway/src/server/requests/catalog-words.ts, apps/gateway/tests/unit/app/now-and-waiting.test.tsx

### Approve or refuse the exact call

status: implemented
requires: request
creates: approval
anchors: apps/gateway/src/server/requests/approval.ts, apps/gateway/tests/integration/requests/approval.test.ts, apps/gateway/tests/integration/execution/approval-door.test.ts
relieves: a-mail-sent-to-a-client-without-me
delivers: stopped-at-the-right-place, the-client-mail-stopped-and-shown-before-it-leaves
spec: ../spec/vaubaan-gateway-03-authority.md#35-approving-a-call

### Read the resources of a request and of the Activity by their names

status: implemented
requires: request, audit, part, resource
anchors: apps/gateway/src/server/execution/call-path.ts, apps/gateway/src/lib/resource-ref.ts, apps/gateway/src/app/(app)/waiting/parts.tsx, apps/gateway/src/app/(app)/waiting/request-view.tsx, apps/gateway/src/app/(app)/activity/record/cells.tsx, apps/gateway/migrations/0084_audit_resource_name.sql, apps/gateway/src/server/execution/call-path.test.ts, apps/gateway/src/lib/resource-ref.test.ts, apps/gateway/tests/unit/app/now-and-waiting.test.tsx, apps/gateway/tests/integration/requests/approval.test.ts, apps/gateway/tests/integration/execution/pipeline.test.ts, apps/gateway/tests/e2e/approve-action.spec.ts
delivers: stopped-at-the-right-place
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

### Read a call whose argument is a whole file before I approve it

status: implemented
requires: request
anchors: apps/gateway/src/server/requests/masked-arguments.ts, apps/gateway/tests/unit/server/requests/masked-arguments.test.ts, apps/gateway/tests/integration/execution/github-releases.test.ts
spec: ../spec/vaubaan-gateway-03-authority.md#35-approving-a-call

### Reset or extend a limit my agent reached

status: implemented
requires: request
anchors: apps/gateway/src/server/requests/claim.ts, apps/gateway/src/server/requests/claim.test.ts
spec: ../spec/vaubaan-gateway-07-workflows.md#76-reach-a-limit
