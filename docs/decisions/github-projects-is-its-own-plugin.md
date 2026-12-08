---
title: GitHub Projects is a plugin of its own, next to the GitHub plugin, and copies its token handling
status: accepted
date: 2026-11-16
author: drafted with Claude
---

# GitHub Projects is a plugin of its own, next to the GitHub plugin, and copies its token handling

## Context

Agents need to read and update an organization's GitHub Projects (v2) boards. The GitHub plugin
models one repository per account ([token first](one-place-to-authorize-services-token-first.md),
amendment 2026-11-16), and every slice of its data model is rooted at `repo`. A project belongs
to an organization, not to a repository: its items come from many repositories, and its
fine-grained token permission ("Projects") is an organization permission. A plugin imports
`@vaubaan/plugin-sdk` and nothing else, so two plugins cannot share code without a new package.

## Decision

GitHub Projects is the service `github-projects` (`plugins/github-projects`): its own account
(a fine-grained token over one organization's project), data model rooted at `project`, risk
catalog and macro-actions. Its token handling (fine-grained pattern, expiry header, `verify`,
guide) is a copy of the GitHub plugin's, adapted, with a comment naming the original; no package
is shared between the two plugins.

## Consequences

- A Projects tool is never added to the GitHub plugin, and a repository tool never to this one:
  each keeps one root entity and one kind of resource.
- A change to how GitHub tokens are checked (pattern, expiry, API version) is made in both
  plugins, in the same pull request.
- A mission that both changes code and moves its card on the board holds two accounts and
  accepts risks of both services.

## Rejected alternatives

### Projects tools inside the GitHub plugin

One account and one token for both, but a second root entity next to `repo`, a resource that is
not a repository on a one-repository account, and an organization permission on a token
guided as one repository's.

### A package shared by both plugins

Avoids the copy, but needs an exception to the plugin import rule (ADR
[plugin-contract-and-credential-spec](plugin-contract-and-credential-spec.md)) for a few dozen
lines that change rarely.

## Amendment 2026-12-08: an organization's Actions secrets and variables

### Context

Agents that release from several repositories of one organization need its Actions secrets and
variables, and which repositories read them. The GitHub plugin's account is one repository and a
mission holds its branches (risk model §7.4); these belong to the organization, and their
fine-grained token permissions are organization permissions, like Projects.

### Decision

An organization-level GitHub service is a plugin of its own, next to the GitHub plugin, as GitHub
Projects is: `github-org` (`plugins/github-org`) has its own account (a fine-grained token over one
organization, the account's top level), its own data model rooted at the organization, risk
catalog and verbs. Its token handling and its secret sealing are copies of the GitHub plugin's,
adapted, under the rules above.

### Consequences

- An organization act is never added to the GitHub plugin, and a repository act never to
  `github-org`; a later organization act that fits the same token joins `github-org`.
- A change to how GitHub tokens are checked or secrets sealed is made in every GitHub plugin, in
  the same pull request.

### Rejected alternatives

#### Widen the GitHub plugin's account to the organization

One token for both, but the account stops being one repository: the per-repository grant and the
branch slices of §7.4 no longer hold.

#### One plugin with two tokens, one per account kind

The SDK holds one token, one set of grants, one expiry and one top level per account; two keys
under one account mix what each may do and when each expires.
