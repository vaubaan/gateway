---
title: Change an account setting without a new key
status: implemented
actors: [team-lead, developer, plugin-author]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-16
---

# Change an account setting without a new key

As the owner of an account, I want to change what the account allows that is not part of its key
(the images a Fly account's machines may run) on the account's page, so that widening or narrowing
it never sends me back to the service for a new key, through Reconnect or to a refresh.

## Change the images a Fly account's machines may run

status: implemented
requires: owner, account
anchors: apps/gateway/src/app/(app)/accounts/[id]/account-edit-forms.tsx, apps/gateway/src/app/(app)/accounts/[id]/settings/route.ts, apps/gateway/src/server/accounts/account-settings.ts, plugins/fly/src/settings.ts, plugins/fly/tests/unit/execute.test.ts, apps/gateway/src/server/accounts/service.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

## Declare which Gmail labels are sensitive

status: implemented
requires: owner, account
anchors: plugins/gmail/src/settings.ts, plugins/gmail/src/parts.ts, plugins/gmail/src/actions.yaml, plugins/gmail/tests/unit/settings.test.ts, apps/gateway/migrations/0068_gmail_sensitive_labels_setting.sql, apps/gateway/tests/integration/store/gmail-sensitive-labels-migration.test.ts, apps/gateway/tests/unit/structural/plugin-metadata-settable.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

## Reconnect an account without typing again what has not changed

status: implemented
requires: owner, account
delivers: one-command-then-forget
anchors: apps/gateway/src/app/(app)/accounts/new/[service]/page.tsx, apps/gateway/src/server/accounts/stored-secrets.ts, apps/gateway/src/components/accounts/parts.tsx, apps/gateway/src/server/accounts/shipped-services.test.ts, apps/gateway/tests/integration/accounts/token-connect.test.ts, apps/gateway/tests/unit/app/field.test.tsx
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

## Declare the settings of an account apart from its key

status: implemented
requires: plugin, account
anchors: packages/plugin-sdk/src/account-settings.ts, apps/gateway/migrations/0045_account_settings.sql, apps/gateway/src/server/execution/resource-stage.ts, apps/gateway/src/server/accounts/credentials.ts, packages/plugin-sdk/tests/unit/account-settings.test.ts, apps/gateway/src/server/execution/classify-account.test.ts
spec: ../spec/vaubaan-gateway-05-composition.md#5-composition

## Read and set an ad account's ceilings where it is listed

status: proposed
requires: owner, account, resource, plugin
relieves: a-permission-that-silently-needs-a-label
acceptance:

- On a Meta Ads account page, each ad account row of the items list shows its two ceilings with their unit, or "not set": "Max daily budget per ad set: not set · Max bid: not set", "… 80 EUR"
- The form behind that row's Edit names each ceiling with the plugin's label and says its unit and role ("in EUR, the most an ad set may spend a day; empty refuses every budget"), instead of the bare key and the generic list hint
- A ceiling saved there is read by the next call, with no refresh; the refusal of a budget or bid over an empty or lower ceiling no longer asks for a refresh, and says the owner sets it on the ad account's row of the account page, under Edit
- Any plugin may declare the label and the help of the metadata lists its owner fills; a list it does not declare is shown as today
