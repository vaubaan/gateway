---
title: Give my agent some of my Drive folders
status: implemented
actors: [developer, consultant, team-lead]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-04
---

# Give my agent some of my Drive folders

As a person who connected Google Drive or OneDrive, I want to name the folders the account
reaches and give a mission some of them, so that my agent works in a client's or a project's tree
without reaching everything my account can open. Connecting the drive itself: "Reach my Google
Drive" and "Reach my OneDrive" in [Run Vaubaan on my computer](run-vaubaan-on-my-computer.md); the model, in ADR
[drive-folder-is-a-resource-proven-by-its-parents](../decisions/drive-folder-is-a-resource-proven-by-its-parents.md).

## Name the folders a Drive account reaches

status: implemented
anchors: plugins/google-drive/src/folders.ts, plugins/onedrive/src/folders.ts, apps/gateway/src/server/accounts/handlers.ts, apps/gateway/tests/integration/accounts/connect-flow.test.ts, plugins/google-drive/tests/unit/folders.test.ts, plugins/onedrive/tests/unit/folders.test.ts
requires: account
creates: resource
delivers: each-mission-gets-less
spec: ../spec/vaubaan-gateway-02-domain.md#22-definitions

## Choose a mission's Drive folders

status: implemented
anchors: plugins/google-drive/src/execute.ts, plugins/onedrive/src/execute.ts, apps/gateway/src/app/(app)/missions/cards/account-picker.tsx
requires: mission, account, resource
delivers: each-mission-gets-less
spec: ../spec/vaubaan-gateway-02-domain.md#22-definitions

## Let my agent work only under the mission's folders

status: implemented
anchors: plugins/google-drive/src/place.ts, plugins/onedrive/src/place.ts, plugins/google-drive/tests/unit/folders.test.ts, plugins/onedrive/tests/unit/folders.test.ts
requires: mission, resource
creates: event
spec: ../spec/gateway-risk-model.md#73-a-resource-placed-by-a-filter
