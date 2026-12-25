---
title: Decide once what an agent may risk on my account
status: proposed
actors: [developer, team-lead, consultant, teammate]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-23
---

# Decide once what an agent may risk on my account

As a person who holds accounts, I want to sort what an account holds into labels and say once, for
each label, what an agent may do there and how often, so that every mission only chooses which
labels it reaches, as a long-lived role, and no mission is trusted more than the label allows.

## Sort what my account holds into labels

status: implemented
requires: account, resource, label, rule
relieves: a-mission-on-production-i-know-nothing-about
anchors: apps/gateway/src/app/(app)/accounts/[id]/labels/sorting-editor.tsx, apps/gateway/src/app/(app)/accounts/[id]/labels/rule-parts.tsx, apps/gateway/src/app/(app)/accounts/[id]/labels/sorting-model.ts, apps/gateway/src/server/accounts/sorting-service.ts, apps/gateway/src/server/accounts/label-placement.ts, apps/gateway/src/server/accounts/level-scope.ts, packages/plugin-sdk/src/rule-declaration.ts, apps/gateway/src/app/(app)/accounts/[id]/labels/sorting-model.test.ts, apps/gateway/tests/integration/accounts/sorting-route.test.ts, apps/gateway/tests/integration/execution/pull-request-both-branches.test.ts, apps/gateway/tests/integration/execution/repository-wide-on-account.test.ts, apps/gateway/tests/e2e/labels-and-rules.spec.ts
acceptance:

- The account page opens on the ordered rule list, before labels and rights; the order is shown and a rule is moved by dragging it.
- Each rule shows, live, how many resources it catches; "no label" shows its count prominently, with a button that opens a new rule to catch them.
- The account's rules are an ordered list; the first rule whose conditions match a resource's name puts it in that rule's label, and later rules are ignored for it.
- A condition tests one field the plugin declares, with a glob: the name field always (its word in the service: name, path, domain…), plus the typed fields the plugin offers, such as a Supabase project's `type`; the editor lists only these fields, and `type` = `preview` catches every preview branch whatever its name.
- Each rule has one operator, AND or OR, over its conditions, and any condition may be negated with `!`: `feat/*` AND `!feat/legacy` catches `feat/billing` and not `feat/legacy`. The editor offers no parentheses; a resource ticked by hand is saved as an exact-name rule.
- From the list of resources, an owner puts any one of them in a label by hand: the editor writes an exact-name rule at the top of the list, which catches that resource alone (by its identifier when its name holds a `*`), and the preview shows the move before saving.
- The editor reads each rule back as a sentence ("branches matching feat/* and not feat/legacy") before saving.
- Each resource shows the rule that caught it, and a rule that catches nothing because earlier rules take all it matches is flagged as shadowed.
- Moving a rule up or down changes the label of the resources it then catches from the next call, and the editor shows which resources move before saving.
- An owner edits one rule in place: a condition, AND or OR, a `!`, what becomes of resources it matches later. Before saving, the editor reads the rule back and lists the resources that would move into and out of each label, and the missions that reaches.
- An edit in place keeps the label: every mission picking it still picks it after the save, its next call is placed on the new rules, and nothing warns that missions break. Only deleting a label asks for a confirmation with the list of the missions that pick it.
- An owner renames a label in place: the missions picking it keep it and show the new name at once; the label's rights and counters are unchanged.
- In a browser, an owner edits the condition of a rule a mission's label depends on, reads the preview naming the branch that moves in, saves, and the mission's agent reaches that branch on its next call; renaming the label keeps the mission's pick.
- On a GitHub account, one repository, the labels sort its branches; a pull request from `feat/x` into `main` is judged slice by slice: the pull request itself by root, each branch by its own label. A mission missing one of them is refused with a sentence naming the label it lacks (root, `main`'s "prod", or `feat/x`'s "dev"), and nothing reaches GitHub.
- On an account with a single resource (a Gmail mailbox), a call naming nothing goes to that resource's label, and root is not shown.
- On such an account, root is absent from the account page, the mission form and a request's label choices, and a draft picking it is refused as an unknown label.
- The instance's own resource never counts as that single resource: a call naming nothing on an account whose one resource hosts the instance goes to root, as on any account.
- An account whose service declares a single resource but that holds a second one follows the general rule (a call naming nothing goes to root, which is shown again); opening its pages writes nothing.
- A resource no rule reaches is shown in "no label", and every call on it is refused, reads included.
- A freshly connected account shows every resource in "no label" and allows no call until a label exists.
- Creating a resource, the lists that span several labels, the tools touching no data of the account (Miro's format guide, the list of regions, "who am I") and, on GitHub, the repository-wide tools (pull requests, issues, CI, releases) are in the built-in label root, shown under the plugin's word for the account itself ("account", "whole repository", "team") and closed until an owner opens it.
- Each macro-action declares its level, root or a grant level, and the plugin's examples prove it: a plugin with a permission off its group's level is refused when it is built, published to the catalog or loaded.
- On a service whose grant has two levels (Brevo, Resend, GitHub organisation), the rule editor offers the `level` field, read from the level discovery gives each resource: `level` = list AND `newsletter-*` catches lists only, on the page and at the call. A label holds domains or lists, never both: its resource type is set when it is made ([Keep each label to one resource type](hold-one-simple-model-of-who-may-do-what.md#keep-each-label-to-one-resource-type)).
- A typed field (Supabase `type`, Stripe `mode`) is read where the plugin declares it, and a resource whose value is missing there takes the plugin's stated default, never another field's value.

## Start from a preset the plugin offers

status: implemented
requires: account, plugin, rule, label
anchors: apps/gateway/src/server/accounts/sorting-service.ts, apps/gateway/src/app/(app)/accounts/[id]/labels/sorting-editor.tsx, apps/gateway/src/app/(app)/accounts/[id]/labels/sorting-model.ts, apps/gateway/src/app/(app)/accounts/[id]/labels/sorting-model.test.ts, apps/gateway/tests/integration/execution/closed-label.test.ts, apps/gateway/tests/e2e/labels-and-rules.spec.ts
relieves: a-mission-on-production-i-know-nothing-about
acceptance:

- Connecting an account offers its plugin's presets by name (GitHub: "main and release/* → prod, everything else → dev"), and none ticked by default.
- Picking a preset shows the rules it writes, in order, the labels it creates and the resources each label would catch, before anything is saved.
- After saving, the rules and labels are ordinary ones: every rule can be edited, moved or deleted, and the account remembers no link to the preset.
- The labels a preset creates grant nothing until an owner opens rights on them; a call on them is refused like a call on a label with no rights.

## Choose what becomes of a resource a rule will match later

status: deprecated
requires: rule, resource, label, request
acceptance:

- Each rule offers three choices for resources it matches later: auto, never, ask a user of the account.
- Under auto, a branch the agent creates is in the label as soon as the creating call returns; under never, it stays in "no label" and its calls are refused, naming the rule.
- Under ask, the account's users get a request "put staging-api in staging?"; until a yes, the resource is in "no label".
- The choice is stored per rule and read back as stored: a rule saved with never or ask shows that choice when reopened and acts on it; none falls back to auto.
- The request names the rule and the resource; a no leaves the resource in "no label" naming the rule, and a later discovery does not ask again for it.

## Create a resource where the rules place it

status: implemented
requires: rule, resource, label, request
anchors: packages/gateway-core/src/parts-gateway.ts, packages/gateway-core/src/call-arguments.ts, apps/gateway/src/server/execution/label-holdings.ts, apps/gateway/src/server/execution/reach-ask.ts, apps/gateway/src/server/accounts/discovery-after-call.ts, apps/gateway/src/server/execution/created-resources.ts, plugins/github/src/created.ts, apps/gateway/tests/integration/execution/creation-outside-mission.test.ts, apps/gateway/tests/integration/execution/unlisted-unknown-field.test.ts
relieves: an-agent-that-keeps-hitting-walls
acceptance:

- Before a creating call, an action on the parent's resource type, the gateway runs the requested name through the rules of the new resource's type; `api-staging`, caught by `*-staging` → staging, a label the mission holds, is created and reached at once with staging's rights.
- A name that lands in a label the mission does not hold, or in Unsorted (`foo`), first gets a warning that the mission will lose reach of it once created; nobody is asked, and resending the same call with the explicit confirmation flag creates it.
- The warning is answered `creation-outside-mission`, which names the new resource and the label that will hold it, or Unsorted; it counts nothing and raises no request. The confirmation flag is the reserved argument `vaubaan_confirm_create: true`, offered only on creating tools and taken out of the arguments before the plugin, like `vaubaan_account`; it grants nothing, the parent's right, limit and approval being judged and counted as without it.
- The next call on `foo` is refused and raises one request: add this label, or sort this resource when it is in Unsorted. Until the discovery that follows the creation has read the new resource's facts, the refusal says it was just created and to retry in a few seconds, and raises none (risk model §6).
- A resource the gateway first meets in a call, created or not, is written to the account's resources at that call, placed by the rules on the fields the call gives, so its sort-this-resource request has a resource to name; the request then closes like any other, moot once a label edit sorts the resource, and an add-label moot once a mission edit or a restore puts the label in the mission, a yes on a label already there writing nothing.
- The creating action stays subject to the right and limit of its parent's label: a creation that label does not allow or whose limit is spent is refused, confirmed or not.
- No sandbox or welcome label exists; a resource whose name the service picks is placed by the rules once created.
- The name and resource type come from the plugin's own reading of the creating call, the same reading that gives the call's parts, never a second one; a call whose name the plugin cannot read is a call whose name the service picks.

## Copy into a new resource only what the mission reads

status: proposed
requires: resource, part, label, mission
spec: ../spec/gateway-risk-model.md#21-what-a-plugin-says-about-each-type
acceptance:

- A GitHub `create_branch` is split into the creation on the repository and a `read-code` part on the branch it copies: `from_branch` when given, else the branch discovery marks as the default one.
- A mission that holds the repository's creation but not the source branch is refused (`label-not-in-mission`), with `from_branch` given and without it, and raises a request to reach the source; nothing is created.
- The branch created is the one the parts judged: the call sends that base to GitHub, never one GitHub answers at the time of the call.
- A GitHub `merge_pull_request` names its `head`, read like any source (`read-code`); a call without it is declined, its hint saying to add `head`, and the merge is refused when the pull request's real head is another branch, or a fork's.
- A GitHub `create_release` reads the branch `target_commitish` names, or the default branch discovery marks when it is absent; a `target_commitish` that is no known branch (a commit SHA) is declined.
- An Outlook `create_reply_draft` reads the message it quotes as `get_message` does (`read-any-sender`).
- A Supabase `reset_branch` reads the schema of the parent project discovery records; a parent outside the mission is refused, one discovery does not know is declined.
- A GitHub Projects `add_project_item` adds a draft only; an existing issue or pull request, whose repository the plugin cannot judge, is declined (P924, the owner's choice: drafts only until the next intent).
- A copy from a branch the mission reads goes on as before: created, placed by the rules.

## Add an existing issue or pull request to a project, judged on its repository

status: proposed
requires: resource, part, label, mission
spec: ../spec/gateway-risk-model.md#21-what-a-plugin-says-about-each-type
acceptance:

- A GitHub Projects `add_project_item` naming an existing issue or pull request carries a part on the repository that holds it, besides the part on the project; a mission that does not read that repository is refused, and raises a request to reach it.
- The repository judged is the one GitHub holds the item in, read before the call, never one the agent names.
- A draft is added as before, judged on the project alone.
- Planned after R3; until then, an existing issue or pull request is declined.

## Say what an agent may do on each label

status: implemented
requires: label, gate, quota
anchors: apps/gateway/src/lib/labels/rights.ts, apps/gateway/src/app/(app)/accounts/[id]/labels/label-rights.tsx, apps/gateway/src/server/accounts/sorting-service.ts, apps/gateway/src/server/execution/label-holdings.ts, apps/gateway/src/server/requests/approval.ts, apps/gateway/src/lib/labels/rights.test.ts, apps/gateway/tests/integration/accounts/sorting-route.test.ts, apps/gateway/tests/integration/accounts/sorting-open.test.ts, apps/gateway/tests/integration/execution/correspondent-labels.test.ts, apps/gateway/tests/e2e/token-accounts.spec.ts
relieves: interrupted-all-the-time-or-not-when-it-mattered
delivers: stopped-at-the-right-place
acceptance:

- Each label lists the actions of the service, each off, auto or ask first, with a quota and its period.
- Where the service says more than the resource, an action is set per qualifier inside the label: a service label (Vercel's environment, Stripe's mode, Supabase's preview), a Gmail correspondent label.
- A call naming resources of several labels (a pull request from dev into prod) passes only if each label accepts its action; the strictest gate applies, and the call counts against the quota of each label.
- A call on an action set to ask first is answered by a user of the account with one of two answers: approve this call (single-use, bound to the tool and its arguments) or refuse. No answer opens the action for the rest of a period or for other calls; only an owner changing the label's right does.
- Any owner edits a label; the change applies from the next call to every mission that holds it, and the audit holds before and after and the missions it reached.
- Each action the editor names links to its card in the service's Reference, `/reference/<service>#action-<id>`.

## Have a label edit close the requests it makes moot

status: proposed
requires: label, request, mission, rule
spec: ../spec/vaubaan-gateway-03-authority.md#32-the-labels-rights-and-limits
relieves: interrupted-all-the-time-or-not-when-it-mattered
acceptance:

- An edit to a label closes, in the same act, every open request it leaves without object: a grant-action for an action the label now grants, an approve-call for an action the label no longer sets to ask first, a reset-counter for a limit now above what the mission consumed or removed, a sort-resource for a resource a rule of the edit now sorts out of Unsorted.
- Each closed request is refused with the reason "moot", like the requests a mission edit makes moot; the request page and the mission's activity say it is no longer needed, never that someone refused it.
- Closing is not answering: the edit grants nothing a request asked, the bell does not ring again, and an agent reading the request learns it may resend its call.
- The label edit's audit record names the requests it closed, beside the missions it reached.

## Read on the account page which action a git clone needs

status: proposed
requires: label, action, account
spec: ../spec/vaubaan-gateway-03-authority.md#32-the-labels-rights-and-limits
relieves: a-permission-that-silently-needs-a-label
acceptance:

- On a GitHub account's label editor, the action "read the code" (`github.read-code`) says it reads branches only, and that a git clone or fetch needs "read the repository" (`github.read-repository`) on the root label, the whole repository.
- On the root label, "read the repository" says it is the action a git clone or fetch needs.
- When a label of branches grants "read the code" and root does not grant "read the repository", the account page says a git clone by a mission on this account will be refused, and links to root's rights.

## Hold a campaign to the label of its sending domain too

status: proposed
requires: label, resource, action, mission
relieves: a-mission-on-production-i-know-nothing-about
acceptance:

- A Brevo campaign created on a list from an address on a sending domain is a call of two parts: the campaign action on the list, and the send-from action on the sending domain. It is refused, naming the domain's label, when that label does not allow sending from the domain, even if the list's label allows campaigns
- A Resend broadcast created or updated with a `from` address has the same two parts, on its segment and on its sending domain
- A mission whose domain label allows sending and whose list label allows campaigns creates the campaign as before, and each label's limit counts its own part once

## Read on the service's page which action each tool needs

status: implemented
requires: plugin, resource-type, action, rule-field, part
anchors: packages/plugin-page/src/info.ts, packages/plugin-page/src/page-data.ts, packages/plugin-page/src/ServicePage.tsx, packages/plugin-page/src/anchors.ts, apps/website/src/content/plugins.ts, apps/website/src/content/plugin-pages.ts, apps/gateway/src/server/plugins/service-page.ts, apps/gateway/src/lib/services/links.ts, apps/gateway/src/components/labels/rights-groups.tsx, packages/plugin-page/tests/unit/service-page.test.tsx, apps/website/tests/unit/site/plugins.test.ts, apps/gateway/tests/unit/app/reference-page.test.tsx
spec: ../spec/website.md#23-plugins--plugins-pluginsid
acceptance:

- On a service's page, the site's `/plugins/<id>` and the gateway's `/reference/<id>`, the model shows the plugin's resource types from the root, each with its rule fields, whether it is listed or named by calls, and the default rules it is connected with: GitHub's branch shows `protection` and its default rule placing `main` in `protected`.
- The actions are grouped by resource type, the root first; each card gives its row and reason, the plugin's reason, its default limit a day, its rate ceiling when declared, and the tools that may carry it: GitHub's "Write on a branch" (`github.branch-write`) names `github__push_files`.
- The map has one column per resource type and one toggle, the template; no service-label toggle, no macro-action and no permission word is left on the page.
- "A few calls" shows each declared example split by the plugin's parts (type, resource, action) and what a Careful label does with each; an example the plugin declines shows its reason.
- Section 6 is "Use cases and default limits": on the site, each use case with how often a busy day runs it and the calls a busy day makes per action; on the gateway, which never loads a plugin's demo, the default limits and the tools left out only. Retired actions name their replacement; a plugin without resource types, actions and parts has no page.
- Following a link from the gateway — a request, an Activity row, a label's rights line — lands on the action's card (`#action-<id>`) or its type (`#type-<id>`), scrolled into view.

## Write a mission as a role by picking accounts and labels

status: implemented
requires: account, label, mission, mission-token
delivers: each-mission-gets-less
anchors: apps/gateway/src/server/missions/draft-schema.ts, apps/gateway/src/server/missions/mission-tokens.ts, apps/gateway/src/server/missions/named-token.ts, apps/gateway/src/server/execution/admission.ts, apps/gateway/src/lib/services/links.ts, plugins/vaubaan/src/tools.ts, apps/gateway/tests/integration/missions/edit.test.ts, apps/gateway/tests/integration/execution/key-expiry.test.ts, apps/gateway/tests/integration/missions/label-rights-at-the-call.test.ts
acceptance:

- The mission form picks accounts, then labels within each (all by default); it shows no action, gate or quota to set.
- Each label reads its rights, read-only, in one line per action: the template its owners gave it (Careful, Trusting, Autonomous), or "set by hand" when its lines match none, and the actions that ask first; `vaubaan__list_my_accounts` gives an agent the same, per label.
- On an account card, on the mission form and on the mission page, each action a label's rights line names links to its card in the service's Reference, `/reference/<service>#action-<id>` (in a new tab on the form, so the mission being written is kept).
- «Build new features outside finance» is written by not adding the payment account, or by unticking its `finance` label; the mission page reads the role back as its accounts and labels.
- A mission has no end by default; "Set an end" is there for a truly one-off role.
- A mission has as many tokens as it needs, each under its own name, and each token may be given its own expiry, replaced or revoked without changing the mission; the mission page lists each token's expiry.
- An expired token is refused at the door with a sentence naming when it expired, and nothing runs; replacing it gives a new token with its own expiry, the mission unchanged.
- A draft carrying a gate, a trust level or a quota, from the form or from `vaubaan__issue_mission`, is refused by the server.

## Keep my mission's count against the label's quotas

status: implemented
anchors: apps/gateway/src/server/budget/refusal-requests.ts, apps/gateway/src/server/requests/apply-claim.ts, apps/gateway/tests/integration/requests/four-refusals.test.ts, apps/gateway/tests/integration/requests/request-handlers.test.ts
requires: mission, quota, request
acceptance:

- Two missions on one label each count their own calls against the label's limit.
- A mission at its limit raises the request "reset the counter"; any user of the account resets this mission's counter for the current period or refuses, and the label's limit does not change.
- The answer to that request offers no "give back some calls": the counter is reset for the current period, or the request is refused (no amount to choose).

## Answer a request for one more label

status: implemented
requires: request, mission, label, account
anchors: apps/gateway/src/server/execution/reach-ask.ts, apps/gateway/src/server/requests/reach-decision.ts, apps/gateway/src/server/requests/label-decision.ts, apps/gateway/src/server/missions/mission-edits.ts, apps/gateway/src/server/store/repositories/label-requests.ts, apps/gateway/src/app/(app)/waiting/reach-view.tsx, apps/gateway/src/app/(app)/waiting/label-view.tsx, apps/gateway/tests/integration/requests/reach-resource.test.ts, apps/gateway/tests/e2e/reach-request.spec.ts
relieves: an-agent-that-keeps-hitting-walls
acceptance:

- A call refused because its resource is in a label the mission does not pick carries a reference the agent can ask with; the request page names the label, which the gateway reads off the resource on the answering user's own accounts, never off the agent's words, and the refusal never names it (see "Ask for a resource my agent's mission does not reach without telling it whether the resource exists").
- A resource in "no label", or one of the instance's own, gets the same refusal and the same request; its page offers to sort the first, and only to refuse the second.
- A user of that account answers yes or no. A yes adds exactly that label, judged as the mission's creator's own edit would be, and the mission's history shows it under the name of the user who answered; a no changes nothing.
- The request page fits on one screen: the refused call, the agent's words, and what a yes adds, named by the label, never as a list of permission ids; yes and no sit right under it.
- No table of the mission's permissions is on the page.

## Answer a request for one more account

status: deprecated
requires: request, mission, account
relieves: an-agent-that-keeps-hitting-walls
acceptance:

- The shape leaks nothing: the agent asks by service name ("github") and a reason, never by account, and always reads the same answer, "request sent", whatever exists.
- The request goes to the users of that service's accounts the mission's creator can use (the yes is judged as the creator's own edit, under the creator's authority, so no other account could be added). With no such account nobody receives it, and the agent still reads "request sent".
- A user of one of those accounts answers yes or no; a yes adds that account with the label they pick, judged as the creator's edit and recorded in the mission's history under the name of the user who answered; a no changes nothing.
- The answer is byte-identical whether the service has no usable account, one, several, or one already in the mission; with none, no request anyone can see is written and nobody is told. "No label" and the instance's own resources are never offered to pick.
- The agent cannot flood the account's users: the reuse of an open request for the same service and the ten new requests per mission per 24 hours apply, whether or not anyone receives it.

## Allow one action the label does not grant, for one call

status: deprecated
requires: request, approval, label
delivers: stopped-at-the-right-place
spec: ../spec/vaubaan-gateway-03-authority.md#33-bis-asking-for-more-one-request
acceptance:

- A call refused because its label does not grant the action (a force push on prod) carries a reference; the agent asks with it and a reason, and a user of the account sees the tool and its arguments in clear.
- A yes gives a single-use approval bound to the mission, the holder of the token that asked, the tool and the arguments' fingerprint; the agent replays the same call and it runs once. The same call with one byte changed, or from another holder, is refused again.
- The label's rights are unchanged after the approval.

## Read what the move to labels left open

status: implemented
requires: account, label, rule
anchors: apps/gateway/src/server/migrate-labels/plan.ts, apps/gateway/src/server/migrate-labels/report.ts, apps/gateway/src/lib/labels/catch-all-name.ts, apps/gateway/src/server/accounts/sorting-service.ts, apps/gateway/tests/integration/store/migrate-labels-command.test.ts, apps/gateway/tests/integration/accounts/sorting-route.test.ts, apps/gateway/tests/e2e/labels-and-rules.spec.ts
acceptance:

- After the migration, each label carries the most permissive gate and the highest quota the missions holding it had, every existing rule takes auto, and GitHub's repository-wide tools are open in "account".
- The operator who runs the move reads, in the command's report, what was left open per account and per mission: actions running freely that cannot be repaired or are costly to undo, open "account" labels, rules on auto, rights a merge raised, the fallback accepted; tightening any of it is an owner's edit on the account page.
- Each gateway is moved by hand, as often as needed, before the engine reads the labels: a dry run prints that report for the gateway and writes nothing; a run copies the store first and writes only when every call that passes today still passes, at least as freely.
- A catch-all label the migration named "unlabelled" that holds rights shows, on the account page, a suggested name made from what it holds: its single resource's name (`telemetry`), else the account's name (`vaubaan-app`), else `all-` and the resources' word (`all-branches`).
- Nothing is renamed until an owner saves the suggestion, as any rename: the label keeps its rights and the missions that pick it; opening the page writes nothing, and a label with no rights or another name gets no suggestion.

## Count what the next releases will move, on a copy of my store

status: proposed
requires: operator, account, label, mission, request, mission-token
acceptance:

- The operator runs one command from the image on a copy of a gateway's store, never as root; it opens the copy read-only, applies no migration and writes nothing, beside the copy or elsewhere.
- Its report holds only counts, never a name, an identifier, an address or a secret: the old tables still holding rows and whether the labels move ran; accounts without a user, held by a group or by an empty group; labels without a resource type and labels whose rules catch two types; the forms of the holders a one-call approval names; expired missions, open requests by sort and tokens by sort.
- A table or column the store does not have yet, or no longer has, reads "absent", not an error; the same command answers on the three gateways whatever release they are at.

## Rehearse a release's migrations on a copy of my store

status: proposed
requires: operator, account, mission, mission-token
acceptance:

- The operator runs one command from the new image on a copy of a gateway's store, never as root; it applies that image's pending migrations to a private copy it then deletes, and writes nothing to the store it was given.
- Its report names each migration it applied and, for those that move people, tokens or requests, the counts before and after, with the ids of accounts and missions at most, never a name, a resource identifier, an address or a secret; a reason to stop is one line per account and cause.
- A right the migration drops that let calls pass before is counted per mission and account, so the owner decides on a loss with the numbers of the run.
- A migration that would widen an access (a person reaching an account or a mission they did not reach) or lose a working key marks the report STOPPED and the command exits non-zero, so the release does not go on that gateway.
- What a migration takes away by design (rights it drops as decided before the release) is listed apart, above the verdict, as decided losses: never a reason to stop, and the verdict says it goes on with them.

## See on a copy which plugins a release would load

status: proposed
requires: operator, account, plugin
relieves: an-update-that-breaks-on-a-monday
acceptance:

- The rehearsal of a release's migrations also reads, for each service that has accounts on the copy, the plugin version the new image's start would take. That is the compiled one, a pin, the version installed in the copy's data directory, or the catalog version the release knows. For each service it prints the version, how many accounts hold it, and one of: loads, replaced by the version the release knows, or set aside, with the SDK's first complaint. It never prints an account's name, an identifier or a secret.
- It checks the installed archives with the new image's loader, offline. A version the start would have to download is checked against the release's pin only, and reads "downloaded at the start, assumed to load": its SDK range is read only at the start.
- A service the start would set aside marks the report STOPPED and the command exits non-zero, so the release does not go on that gateway before its plugin is published.
- When a migration stops the rehearsal, the plugins are still read, on the schema the copy reached, and the section says so.

## Tighten what the move to labels left open, on a large account

status: proposed
requires: account, label, rule, resource
relieves: a-mission-on-production-i-know-nothing-about
acceptance:

- The account page holds the labels: no separate rules page. Its sections come in this order: the labels and the rules that fill them, what an agent may do on each label, the missions using the account, then access and credential.
- The labels section is one table, one row per label (the root label last): the label, the rule that fills it with no rule number (the row order is the order the rules are checked, top to bottom), the resources in it now and the missions that pick it; a rule is edited in place from its row, and "+ New label and rule", "Reorder rules" and the count of resources in Unsorted sit under the table.
- Each label's rights are one card that folds, a row per action group: a tick, the group and what it covers, and a template (Careful, Trusting, Autonomous) that fills the group's rights and is not kept; each action opens in place with its behaviour (runs freely, asks first, left out) and its limit per day; the card's foot gives the counts and "Set every row to".
- From a line of the move's report ("not-main" runs force-push without asking), a user of the account sets that action to ask first and lowers its daily limit on that label, then saves from a bar that stays in view, with the count of changes and the missions it reaches.
- Each mission using the account reads in one line: its name and each label it picks with what it holds ("prod · 1 project"); "account", "open", "no label" and "now and later" are not written there.
- No select or field of the page spans the whole width; at masterclass's size (four labels, thirty rights each) one label's rights are edited without scrolling past the others'.
- The hand-tightening lists left by the move of dalae (`masterclass-hand-tightening.md`) and fiabilis-ai-dev (`fiabilis-hand-tightening.md`) can each be applied step by step on that page.

## Read what each picked label lets a mission do, before picking it

status: implemented
requires: account, label, mission
relieves: a-mission-on-production-i-know-nothing-about
anchors: apps/gateway/src/app/(app)/missions/cards/account-card.tsx, apps/gateway/src/app/(app)/missions/cards/card-model.ts, apps/gateway/src/server/missions/mission-views.ts, apps/gateway/src/app/(app)/missions/cards/card-model.test.ts, apps/gateway/tests/unit/app/account-card-rights.test.tsx, apps/gateway/tests/e2e/labels-screens.spec.ts

## Read and set a label's rights in one component, the same on the account and the mission

status: implemented
requires: account, label, macro-action, trust-level, mission
relieves: a-mission-on-production-i-know-nothing-about
anchors: apps/gateway/src/components/labels/rights-groups.tsx, apps/gateway/src/lib/labels/rights-groups.ts, apps/gateway/src/app/(app)/accounts/[id]/labels/label-rights.tsx, apps/gateway/src/app/(app)/missions/cards/account-card.tsx, apps/gateway/src/server/accounts/level-scope.ts, apps/gateway/tests/unit/app/rights-groups.test.tsx, apps/gateway/src/lib/labels/rights-groups.test.ts, apps/gateway/tests/e2e/labels-screens.spec.ts

## Read on the root label only what an agent does on the account itself

status: proposed
requires: account, label, macro-action, plugin, mission
relieves: a-mission-on-production-i-know-nothing-about
acceptance:

- Each account's built-in label is shown under its plugin's root name: "account" on Supabase and Stripe, "whole repository" on GitHub, "team" on Vercel. It shows only the action groups the plugin declares at root, and every other label shows only the groups of its own level, the same on the account page and in a mission's Details. On Supabase the root label offers "List projects" and never "Read data and schema".
- A plugin whose examples land an action at another level than its group declares fails its own test, and the catalog refuses to publish it.
- No account shows an "open" label. Vercel's documentation search, Fly's regions and Miro's format guide are root groups. An account where nothing reaches root (Stripe) shows its root label with one line saying so.
- At the first start of the release, "account" becomes root, and every mission that held "open" with rights holds root. Where both labels set the same action, root carries the wider right. No mission is refused a call it made before, and a second start changes nothing.
- A gateway on 2.0.0-alpha.47 that never ran the labels migration moves in one start, and so does one on 2.0.0-alpha.50. Their missions' calls pass as before.

## Leave unticked in a new mission a label that grants nothing

status: proposed
requires: account, label, mission
relieves: a-mission-on-production-i-know-nothing-about
acceptance:

- In the mission editor, a label that grants nothing is listed but not ticked by default, the same as on the account's Labels page, where it stays listed too.
- Stripe's root label, where nothing reaches root, says "nothing to allow here" in place of "its owners set what it allows"; vaubaan's "held" label, with no account today, says "no account today" and stays unticked.
- A label that grants something keeps its default tick as before.
- A label with nothing to allow shows no "Details" in the mission editor: there is nothing to read.
- An account whose every label has nothing to allow says "Nothing on this account can be allowed until its owners sort its resources into labels." and does not block the mission: it is issued, and reaches nothing there.
- A mission whose every account reaches nothing that way is refused with "This mission reaches nothing: add an account with a label that allows something.", like a mission with no ticked label.

## Name each root label by its plugin's root word

status: proposed
requires: account, label, plugin, mission
relieves: a-mission-on-production-i-know-nothing-about
acceptance:

- A root label's subtitle names the calls it decides with the plugin's own words, e.g. "calls that name no branch: the whole repository" on GitHub, "… : the gateway account" on vaubaan, on the account's Labels page and in the mission editor alike.
- No screen shows the fixed text "the account itself".

## Read the same words for a request on the account and the mission

status: proposed
requires: account, label, mission
relieves: a-mission-on-production-i-know-nothing-about
acceptance:

- The count of actions that ask before they run reads "N ask first" on the account's Labels page and in the mission editor alike; no screen reads "ask you".

## Read a group's trust level in a mission's label Details

status: deprecated
requires: account, label, macro-action, trust-level, mission
relieves: a-mission-on-production-i-know-nothing-about
acceptance:

- In the mission editor, the read-only Details of a picked label show each allowed group's trust level (Careful, Trusting, Autonomous, or custom) beside its permissions and limits, as the account's Labels page shows it.

## Count only active missions where a label's change reaches

status: implemented
requires: account, label, mission
relieves: a-mission-on-production-i-know-nothing-about
anchors: apps/gateway/src/server/accounts/sorting-service.ts, apps/gateway/src/server/store/repositories/account-sorting.ts, apps/gateway/src/app/(app)/accounts/[id]/account-missions.tsx, apps/gateway/tests/integration/accounts/sorting-route.test.ts

## See the rights model drawn on one GitHub account

status: proposed
requires: account, resource, rule, label, mission
relieves: a-mission-on-production-i-know-nothing-about
acceptance:

- The next version of the user docs explains the rights model with the GitHub example of [the ideal model](../research/2026-12-16-ideal-model.html) (section "GitHub, worked"): two repositories as two accounts, each a tree from root, ordered rules → disjoint labels of one resource type with their rights → a mission picking labels from both accounts.
- The drawing shows Unsorted granting nothing, the root label under GitHub's word "whole repository", one call split into parts, and one request that any user of the account answers.
- Its words are the twelve words of [the ideal model](../decisions/the-ideal-model-is-the-reference-target.md); a word of the model as built is redrawn, not explained in a caption.
- It is drawn in English for the docs, in light and dark, from one source; the French drawing of 2026-12-13 stays in docs/research.
