---
title: Let an agent prepare missions for me
status: proposed
actors: [developer]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-01
---

# Let an agent prepare missions for me

As a user, I want an agent holding a mission on my Vaubaan account to issue and manage missions
for other agents in my name, so that I delegate the set-up without ever giving it more than I hold,
nor anything that outlives my control of it.

## Issue missions through an agent

### Issue a mission in my name from an agent

status: implemented
delivers: my-agent-works-alone-on-real-things
requires: mission
creates: mission
anchors: apps/gateway/src/server/vaubaan/acts.ts, apps/gateway/src/server/vaubaan/acts.test.ts, apps/gateway/src/server/vaubaan/hard-deny.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-bis-management-surface-the-vaubaan-plugin

### Keep a prepared mission within the life of the mission that prepared it

status: implemented
requires: mission
anchors: apps/gateway/src/server/vaubaan/acts.ts, apps/gateway/src/server/vaubaan/acts.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-bis-management-surface-the-vaubaan-plugin

### Edit a mission from an agent without its cards being split again

status: deprecated
requires: mission, account
acceptance:

- An edit sent with an account in the flat shape (no `holdings`) on a mission that holds that account in one card keeps that card and its counters, even when the account's rules tell its items apart: the edit's changes list no holding added or removed.
- Such an edit of an account whose items a rule added since keeps apart saves when it moves only permissions, as the edit form's does, and the account stays refused at the call.

## Connect my accounts through an agent

### Connect an account of a service by giving its key, from an agent

status: implemented
requires: vaubaan-account, mission
creates: account
anchors: apps/gateway/src/server/account-import/index.ts, apps/gateway/src/server/execution/connect-guide.ts, apps/gateway/tests/integration/accounts/account-import.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-quater-account-import--a-key-handed-in-by-an-agent

### Let an agent connect an account only at the level I set on its mission

status: implemented
requires: vaubaan-account, mission
creates: account
anchors: plugins/vaubaan/src/risk-catalog.yaml, plugins/vaubaan/src/classify.ts, apps/gateway/src/server/account-import/index.ts, apps/gateway/tests/integration/accounts/account-import.test.ts, plugins/vaubaan/tests/unit/plugin.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-quater-account-import--a-key-handed-in-by-an-agent

### Offer the vaubaan root card's "Install plugins" only to administrators

status: proposed
requires: vaubaan-account, mission
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-bis-management-surface-the-vaubaan-plugin
acceptance:

- On a non-administrator's vaubaan account, the root card does not show the "Install plugins" group.
- On an administrator's vaubaan account, the root card shows it as today.
- A call of that group by a non-administrator's mission is still refused, as it is today.

## Take back what an agent prepared

### Revoke the missions a revoked mission prepared

status: implemented
requires: mission
anchors: apps/gateway/src/server/missions/mission-closing.ts, apps/gateway/src/server/missions/handlers.ts, apps/gateway/src/server/missions/token-service.ts, apps/gateway/src/app/(app)/missions/[id]/mission-actions.tsx, apps/gateway/tests/integration/vaubaan/acts-characterization.test.ts, apps/gateway/tests/integration/missions/tokens.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-bis-management-surface-the-vaubaan-plugin
acceptance:

- Stopping a mission that prepared missions offers, in the same dialog, to stop them too, and says how many are not stopped yet; left unticked, they keep serving
- Revoking from the agent's side (`vaubaan__revoke_mission`) stops only the mission it names, never what that mission prepared
- The audit records each revocation of the cascade with the mission whose stop triggered it

### Change only the missions this mission prepared

status: implemented
requires: mission
anchors: apps/gateway/src/server/vaubaan/acts.ts, apps/gateway/src/server/vaubaan/acts.test.ts, apps/gateway/tests/integration/vaubaan/acts-characterization.test.ts, apps/gateway/tests/integration/vaubaan/vaubaan-plugin.test.ts, plugins/vaubaan/src/tools.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-bis-management-surface-the-vaubaan-plugin
acceptance:

- `vaubaan__edit_mission`, `vaubaan__rename_mission` and `vaubaan__revoke_mission` refuse a mission the calling mission did not prepare — the human's own, another mission's, a sibling platform mission — as rotation already does, and write nothing
- The refusal names the mission and says that a user who reaches it changes it in the web interface
- An edit never sets a prepared mission's end past the calling mission's end, as issuance already refuses
