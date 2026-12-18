---
title: One place to authorize a service; the service's page guides to the simplest way, a pasted token whenever the service offers one
status: accepted
date: 2026-10-20
author: Renaud Pelissier (product owner), drafted with Claude
---

# One place to authorize a service, a pasted token whenever the service offers one

## Context

The gateway sends a key to a service on every call, however the account was connected. A company
app (GitHub App, OAuth clients) costs a registration form, a private key or client secret to copy,
settings to remember and a page to explain them; even the one-click GitHub manifest created an App
private to its owner, so a second organisation could not be connected. It is always a key; the
only difference is who makes it.

## Decision

Each plugin declares one way to connect, the simplest its service offers: a key a person can make
whenever one works, otherwise the service's sign-in with nothing for an administrator to declare (a
client the gateway registers itself, or the OAuth broker). There is no company app layer: no
GitHub App, no installation tokens, no administrator-declared OAuth client.

## Consequences

- One path per plugin: one credential, one execute, one discovery, one guide.
- The store holds long-lived keys; master-key encryption at rest is their protection.
- Actions are attributed at the service to the person who pasted the token; a neutral author is a
  dedicated account.
- A key with a lifetime (a fine-grained token: one year) is reconnected by hand when it expires.

## Rejected alternatives

### Keep the GitHub App, token first elsewhere

Short-lived scoped keys are real, but every administrator pays the registration at install, for a
protection the product does not claim for the other providers.

### Apps only, no pasted token (the v4 position)

Several apps to register before the first connection of a self-hosted instance.

### A shared app operated by Vaubaan

Its private key would mint tokens for every customer's installation from every instance; reserved
to a hosted offer whose keys never leave Vaubaan.

### Keep both ways and hide the app way

Two paths per plugin in code, tests and docs for a way no instance is expected to use.

## Amendment 2026-10-31: the breadth of the grant

### Context

Every guide asked for the narrowest token ("only the repositories the missions need", "tick these
and nothing else"). The person then came back to the service each time a mission needed one more
repository or permission, while the gateway already narrows every call: a mission reaches only its
resources and its accepted risks. Five token plugins shipped with no guide at all.

### Decision

The person grants once the widest the service offers for what the account connects (every
repository, every zone, every permission the plugin's tools use, a secret key rather than a
restricted one); each mission is the narrowing. The guide says so and gives this reason. A key
pasted once is the way whenever it does the job: no integration, OAuth app or service account to
create for it. A plugin with a token way is accepted only with a complete guide: the token page
itself, imperative steps, how wide to grant and why, the permissions mapped to the tools they
unlock, who knows the expiry, the service's documentation, and a check at paste naming the account.

### Consequences

- `definePlugin` refuses an `api-key` way without `label`, `createUrl`, `guide` (`steps`, `reach`,
  `permissions`, `expiry`, `docsUrl`) or `verify`: the instructions are part of the contract.
- A leaked token reaches more at the service; its protection stays the master-key encryption at
  rest, the service's own revocation and an expiry the person chose or the service reports.
- Where the service lists no permission choice, the guide says what the token opens instead.

### Rejected alternatives

#### Least privilege at the service, as each service advises

Each new need of a mission is a new token and a reconnect; the narrowing already happens, call by
call, in the gateway.

#### Optional guides, checked by review

Five plugins shipped without one; only a rule at definition keeps a new plugin from doing the same.

## Amendment 2026-11-11: a token scoped to one project is accepted too

### Context

On 2026-10-31 (PR #159) the Vercel way refused a token scoped to one project: grant wide at the
service, the mission narrows. Some owners will not hand a team-wide token to a gateway, and the
refusal blamed the Team ID for what was the token's scope.

### Decision

The owner (Renaud Pelissier) reverses that refusal: where a service makes a key either wide or
confined to one resource, the plugin offers both as alternatives of its one way (amendment
2026-11-11 of [plugin-contract-and-credential-spec](plugin-contract-and-credential-spec.md)). The
guide still recommends the wide grant first and says why; the narrow alternative confines the
account to that resource, and the missions narrow inside it. Vercel is the first: "Team" (token +
Team ID) or "One project" (token + Project ID).

### Consequences

- One way per plugin still holds: one credential spec, one `verify`, one execute; the plugin reads
  the mode from the field the host kept, so connections made before need no migration.
- A narrow account discovers its one resource only; a mission needing another one needs another
  account (or a wide one).
- `verify` tells the two failures apart: a token that does not cover the whole team is told to
  choose the narrow alternative, a team id the service does not know is said so.

### Rejected alternatives

#### Keep refusing narrow tokens

Blocks owners whose policy forbids a team-wide token, for a breadth the gateway does not need.

#### A second plugin (`vercel-project`)

Two catalogs, two pages and two sets of tests for one service.

## Amendment 2026-11-13: the repositories the missions will use

### Context

GitHub's guide asked for "All repositories" of the resource owner. A token over every repository of
an organisation is wider than any mission, and the person creating it hesitates or refuses.

### Decision

The owner (Renaud Pelissier) reverses the wide grant where the token lets the person pick the
resources it reaches: the guide says to pick the ones the missions will use, not everything; the
permissions are still all ticked, and each mission narrows further. GitHub applies it now ("Only
select repositories"); the other guides keep their wide grant until each is reviewed.

### Consequences

- Discovery lists only what the token reaches, so a repository left out is not a resource of the
  account; a mission needing it means a new token (or an edited one at GitHub) and a reconnect.
- The connect page lists each permission by name and access only, without the tools it serves:
  the person is configuring a service there, not reading the detail of each permission.

### Rejected alternatives

#### Keep "All repositories"

A token over every repository of an organisation is wider than any mission and frightens the
person who creates it; the second visit it saves is rare next to the token it costs.

## Amendment 2026-11-14: the narrowest key that fits the missions first

### Context

Where a service makes a key either wide or confined (Vercel: a team, or one project), the guide
recommended the wide key first (amendment 2026-11-11). That ordering invites one giant key that
every mission of every project points to: a leak or a mistake there reaches everything, and every
mission depends on that one key.

### Decision

The owner (Renaud Pelissier) keeps both keys and forbids neither, but reverses the order: where a
plugin declares alternatives, it lists **the narrowest key that fits the person's missions first**
and the wide key after it, and the guide's reach says why in one sentence on the connect page: a key
per project keeps a leak or a mistake inside that project; one key for everything makes every
mission depend on it. Vercel applies it now ("One project", then "Team"). Nothing is enforced: the
person chooses, and the first alternative is only the one checked when the page opens.

### Consequences

- The connect page and the site's plugin page show the alternatives in the plugin's order; the
  first one is checked by default. Connections made before need nothing: the mode is still read
  from the field the host kept.
- A person with several projects connects several narrow accounts (one per project) or chooses
  the wide key knowingly; a mission still takes one account per service.
- The 2026-10-31 wide grant still holds where the service offers no such choice (the permissions of
  one key); the 2026-11-13 rule still holds where the token picks its resources.

### Rejected alternatives

#### Forbid the wide key

Blocks the owner who runs one team for one product, for whom the wide key is the narrowest that
fits.

#### Keep the wide key first

The default a person accepts without reading becomes the key every mission depends on.

## Amendment 2026-11-16: one GitHub repository per account

### Context

A fine-grained GitHub token always reads every public repository, and GitHub gives it no way to
list the repositories it was granted: discovery (`GET /user/repos`) listed every repository of the
user, a dozen where the token was made for one. Hiding the public ones by default (2026-11-14) left
a page full of repositories the account cannot act on.

### Decision

The owner (Renaud Pelissier) makes **one GitHub account one repository**: the connect form asks
the token and the repository (`owner/repo`), the check at paste opens it, and that repository is
the account's one resource. Another repository is another account, with its own token. Accounts
made before keep the former listing until reconnected; no migration.

### Consequences

- A mission takes one account per service, so it reaches **one GitHub repository**: an agent
  working on two repositories needs two missions. Accepted knowingly.
- A leaked or misused token reaches one repository.
- A call naming a repository of no account of the mission is rejected by the plugin's reader
  (audited, no `resource-not-in-mission` refusal, since the ref is no resource of the account).
- The git remote keeps one URL per repository (`/git/github/<owner>/<repo>.git`).

### Rejected alternatives

#### A list of repositories on the form

Fixes the listing and keeps several repositories per mission, but keeps one token over several
repositories; the owner prefers one key per repository.

#### Keep `/user/repos` and hide public repositories

The page still lists what the token cannot act on, and a public repository in the grant must be
shown by hand.

## Amendment 2026-11-22: several accounts of one service in a mission

### Context

With one repository per GitHub account (2026-11-16) and one account per service per mission, an
agent working on two repositories needed two missions, two tokens in its configuration and two
budgets. The same held for a narrow Vercel key per project (2026-11-14). The rule was not a choice
of the product but of the routing: the gateway found a call's account by its service alone.

### Decision

The owner (Renaud Pelissier) lets **a mission carry several accounts of one service**. A call runs
with the account holding the resource it names; the gateway never picks one for the agent: a call
that names no resource, or resources of two accounts, is refused `account-ambiguous`, naming the
candidate accounts and their resources. The agent may name the account instead, with the optional
argument `vaubaan_account` (its id or name), which the gateway takes out before the plugin: a tool
that can name no resource (a list, a search, a creation) needs it, and without it would never run.
Tools are listed once per service; with several accounts, each takes that argument. The git remote
needs nothing: its path names the repository.

### Consequences

- One key per repository and one mission per piece of work hold together: the 2026-11-16
  consequence "an agent working on two repositories needs two missions" no longer holds.
- Each account keeps its own resources, labels and counters; nothing is shared between two accounts
  of one service.
- A new refusal code, `account-ambiguous`, documented for agents like every other.
- `vaubaan_account` is reserved: a plugin tool never declares an argument of that name, since the
  door takes it out of every call.
- A mission's counters are keyed by label, whose account is known (amended 2026-12-18: the policy
  lines and gate openings by set are gone with labels carrying their rights); what found an account by its service (the resource stage, the attribution of old lines by
  the risk's service prefix) finds it by resource.

### Rejected alternatives

#### Several repositories per GitHub account

The quicker fix, rejected on 2026-11-16 already: one token over several repositories.

#### Tools named per account (`github_<account>__…`)

Routing is explicit, but the list grows with every account and a tool's name changes when an
account is reconnected; an agent's instructions would name accounts instead of resources.

#### A tool that names no resource runs on every account, results merged

Each account would be judged, charged, gated and audited apart for one call, with a partial answer
when one of them waits for an approval, and a creation still needs one account. `vaubaan_account`
covers every such tool with one call per account; the merge stays a proposed intent.

#### The first account of the service by default

An agent would act on the wrong repository without being told.

## Amendment 2026-12-02: a Supabase token over chosen projects

### Context

Supabase's token screen offers Resource access › Project: the organization, then the projects the
token reaches, with a permission preset (Full access) and an expiry (Expires in). The guide asked
for the whole organization, and the check at paste read `GET /v1/organizations`, which needs the
Organizations permission. A token limited to two projects was refused there with Supabase's own
403, as the operator reported on 2026-12-01.

### Decision

The owner (Renaud Pelissier) accepts it: the Supabase guide applies the 2026-11-13 amendment, as
GitHub does. It asks for Resource access › Project with the projects the missions will use, the Full
access preset (each mission narrows) and Projects (account-wide) at Read only. The check at paste
lists the projects the token reaches and names the account after them, or after its organizations
when Supabase lets it read them; a token that reaches no project is refused, saying what to choose.
Discovery names a project's organization when it can and leaves it out on a 403.

### Consequences

- No new alternative and no new field: an account over the whole organization keeps working, and
  its account name stays the organizations'.
- A project left out of the token is not a resource; a mission needing it means an edited token at
  Supabase (or a new one) and a reconnect.
- A project's display name loses its `Organization / ` prefix when the organizations cannot be
  read: `project_ref` then matches the bare project name.
- Confirmed on 2026-12-03 with a real token limited to two projects (plugin 6.5.0):
  `GET /v1/projects` lists the chosen projects to a token without Organizations, so no project ref
  is typed at connect.

### Rejected alternatives

#### Keep the whole organization

The token covers every project of the organization, production included, wider than any mission;
the person who limits it to two projects is refused for being careful.

#### Ask for Organizations at Read only too

One more permission for a name on the account page, and Supabase may refuse it to a token limited
to projects: the projects already name the account.

## Amendment 2026-12-03: Notion signs in as the person, through Notion MCP

### Context

Notion's internal connection is a key a Workspace Owner makes, and it reaches only the pages
someone shared with it, one by one. The operator wants a mission to take whole teamspaces, or the
person's private pages. Notion's REST API cannot say which teamspace a page is in, for any kind of
token: a page at the top of a teamspace and a private page both have a `workspace` parent. Only
Notion's MCP server (`mcp.notion.com`) knows teamspaces, and it serves a person who signed in with
OAuth, not a key.

### Decision

The Notion plugin has one way to connect: the person signs in at Notion MCP with a client the
gateway registers itself
([oauth-client-registered-by-the-gateway](oauth-client-registered-by-the-gateway.md)), and the
plugin rewraps that server ([rewrap-official-mcps](rewrap-official-mcps.md)). The internal
connection token is dropped, even though it still works: this is the one exception to "a key
whenever one works". The owner (Renaud Pelissier) decided it on 2026-12-03: « go mcp, si c'est
eventually secure ça suffit je pense ».

### Consequences

- Every action is the person's at Notion. Notion no longer limits what the account reaches to a few
  pages; the gateway's filter does
  ([notion-resource-is-a-teamspace-filtered-not-proven](notion-resource-is-a-teamspace-filtered-not-proven.md)).
- Notion accounts connected with an internal connection token are deleted and connected again; no
  alias, no migration of their roots.
- Notion caps a refresh token at 180 days: the person signs in again at least twice a year.
- A workspace administrator can block the gateway's client, or limit its tools, in Notion's
  settings.

### Rejected alternatives

#### Keep the internal connection, one top-level page per group

Provable with the ancestry walk, at no code cost, but the person sorts their Notion around the
gateway, and a Workspace Owner still shares each page.

#### A public OAuth connection or a personal access token on the REST API

They act as the person, as MCP does, and still cannot tell a teamspace from Private.

## Amendment 2026-12-07: exactly the permissions the tools use

The 2026-10-31 amendment asked for the widest grant, permissions included ("every permission the
plugin's tools use, a secret key rather than a restricted one"). The owner narrows it: breadth over
what the account reaches (every repository, zone or project the person picks) stays whole, each
mission being the narrowing; a plugin asks no permission its tools do not use, read or read-write
as the tools' samples classify. Best effort, never a chore for the person who connects: where the
narrow grant means ticking permissions one by one (a Stripe restricted key, Supabase's rows), the
guide asks the coarser grant the service offers and says why in one line, and a creation link the
service can pre-fill is used. `definePlugin` refuses a permission or scope no tool uses, a tool no
permission serves, a `read-write` no writing tool needs, and an empty list: a service without choice
says so (`noPermissionChoice`); an OAuth scope the sign-in alone needs gives its reason (`signIn`). These rules bind a
build, and a host holds every build it loads to them: the catalog is rebuilt on SDK 3.0, and the
tolerance once kept for installed 1.x plugins is gone.
