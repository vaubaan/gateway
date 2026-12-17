---
title: Find why my gateway failed
status: implemented
actors: [team-lead]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-16
---

# Find why my gateway failed

As the person who runs the team's gateway, I want its logs to say which request failed and why,
in lines a log console can read, so that I can tell what broke after an update without guessing,
and without any secret of my accounts reaching those logs.

## Read in the logs every request the gateway answered

status: implemented
relieves: an-update-that-breaks-on-a-monday
anchors: apps/gateway/src/server/logging/request-log.ts, apps/gateway/src/server/compose/boot.ts, apps/gateway/src/instrumentation.ts, apps/gateway/src/server/logging/request-log.test.ts

## Read why a request failed

status: implemented
relieves: an-update-that-breaks-on-a-monday
anchors: apps/gateway/src/server/logging/gateway-error.ts, apps/gateway/src/server/logging/error-fields.ts, apps/gateway/src/server/logging/console-guard.ts, apps/gateway/src/server/store/errors.ts, apps/gateway/src/instrumentation.ts, apps/gateway/src/server/logging/request-log.test.ts, apps/gateway/src/server/logging/console-guard.test.ts

## Read in the logs why an account did not refresh

status: implemented
relieves: an-update-that-breaks-on-a-monday
anchors: apps/gateway/src/server/accounts/account-refresh.ts, apps/gateway/src/server/accounts/discovery.ts, apps/gateway/src/server/accounts/failure-reason.ts, packages/shared/src/mcp.ts, plugins/ssh/src/transport.ts, apps/gateway/src/server/accounts/account-refresh.test.ts, apps/gateway/src/server/accounts/token-accounts.test.ts, apps/gateway/src/server/accounts/failure-reason.test.ts, plugins/ssh/tests/unit/connection-failure.test.ts
