---
title: A plugin's account settings live outside the key, in clear on the account
status: accepted
date: 2026-12-03
---

# A plugin's account settings live outside the key, in clear on the account

## Context

Some of what an account allows is not part of its key: the images a Fly account's machines may run.
It sat in the key form, so it was sealed with the token, and changing it meant pasting a token
again through Reconnect. A copy put on every resource at discovery then needed a refresh before
the classifier saw the change. A rule of this kind is any user's to change at any time; the key
is only the key.

## Decision

A plugin declares its account settings (`ServicePlugin.accountSettings`) apart from its
`CredentialSpec`. The host keeps their values in clear on the account, outside the sealed
credential; any user edits them on the account's page, each change audited before and after. The
host hands the current values to `classify` (`ClassifyAccount.settings`) and to `execute`,
discovery and verification (`AccountContext.settings`) at each call; no plugin copies a setting
onto its resources.

## Consequences

- A key form holds only what identifies the key or what the key is bound to (an organization, a
  repository, a host and its fingerprint); a rule a user may change without a new key is a
  setting.
- A setting is never secret: it is shown to whoever may see the account and written in the audit.
- A setting is read where it is used, at call time; a plugin that wants it in `classify` reads
  `ClassifyAccount.settings`, never a resource's metadata.
- Changing a setting runs no key check; its shape is the plugin's `pattern`, checked on save. Saving
  runs the account's discovery, since a setting may shape what it finds (the folders of a drive,
  ADR [drive-folder-is-a-resource-proven-by-its-parents](drive-folder-is-a-resource-proven-by-its-parents.md)).

## Rejected alternatives

### A changeable flag on a key-form field

The field stays in the connect form and the sealed credential, and the host re-seals the key on
each edit. Simpler for the SDK, but the rule still lives with the secret and is asked at every
connect; the operator wants such lists out of the key form.

### An owner-editable list on each resource

What the owner sets on a resource is already editable (its display name, whether it is hidden). It needs no SDK change, but the
rule becomes one per resource: a new Fly app starts from the default, and the owner edits every
app instead of the account.
