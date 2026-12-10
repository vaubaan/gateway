---
title: Connect a service with a key I make there
status: implemented
actors: [developer, team-lead]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-10
---

# Connect a service with a key I make there

As a person who connects an account, I want to make the key at the service the way its screens
offer, and paste it once, so that the gateway reaches what that key opens and nothing else, with no
second visit to the service because the guide described screens that no longer exist.

## Connect a Supabase token limited to chosen projects

status: implemented
requires: account, service, resource
creates: account
relieves: a-token-that-can-do-anything
anchors: plugins/supabase/src/credential.ts, plugins/supabase/src/execute.ts, plugins/supabase/tests/unit/credential.test.ts, plugins/supabase/tests/unit/transport.test.ts
spec: ../spec/vaubaan-gateway-07-workflows.md#72-connect-an-account

## Follow the token guide on the screens the service shows today

status: implemented
requires: service, plugin
delivers: my-first-governed-call-in-minutes
anchors: plugins/supabase/src/credential.ts, plugins/supabase/tests/unit/credential.test.ts
spec: ../spec/vaubaan-gateway-07-workflows.md#72-connect-an-account

## Choose the preset the service offers instead of ticking its permissions

status: implemented
requires: service, plugin
delivers: my-first-governed-call-in-minutes
anchors: packages/plugin-sdk/src/credential.ts, packages/plugin-sdk/src/credential-issues.ts, apps/gateway/src/components/accounts/TokenGuide.tsx, plugins/supabase/src/credential.ts, packages/plugin-sdk/tests/unit/token-guide.test.ts, apps/gateway/tests/unit/app/token-guide.test.tsx, plugins/supabase/tests/unit/credential.test.ts
spec: ../spec/vaubaan-gateway-07-workflows.md#72-connect-an-account

## See where to click at the service as a drawn path

status: implemented
requires: service, plugin
delivers: my-first-governed-call-in-minutes
anchors: apps/gateway/src/components/accounts/TokenGuide.tsx, packages/plugin-page/src/ServicePage.tsx, apps/gateway/tests/unit/app/token-guide.test.tsx, packages/plugin-page/tests/unit/service-page.test.tsx
spec: ../spec/vaubaan-gateway-07-workflows.md#72-connect-an-account

## Grant exactly the permissions the plugin's tools use

status: implemented
requires: service, plugin
relieves: a-token-that-can-do-anything
anchors: packages/plugin-sdk/src/credential-issues.ts, packages/plugin-sdk/src/define-plugin.ts, packages/plugin-sdk/tests/unit/token-guide.test.ts, packages/plugin-sdk/tests/unit/oauth-scopes.test.ts, plugins/supabase/src/credential.ts
