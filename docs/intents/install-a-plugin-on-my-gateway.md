---
title: Install a plugin on my gateway
status: proposed
actors: [team-lead, developer, consultant]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-19
---

# Install a plugin on my gateway

As an administrator, I want to add, update and roll back a plugin from the gateway itself, so
that a new service or a fix reaches my instance without a new image and never without my choice.

## Get a plugin version onto the instance

### Upload a plugin archive

status: implemented
requires: archive
creates: plugin
anchors: apps/gateway/src/server/plugins/install-service.ts, apps/gateway/src/app/admin/(guarded)/plugins/upload/route.ts, apps/gateway/tests/integration/plugins/install-over-http.test.ts, apps/gateway/tests/integration/plugins/signatures.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

### Hand over a plugin from an agent

status: implemented
requires: mission, archive
creates: plugin
anchors: apps/gateway/src/server/vaubaan/plugin-acts.ts, apps/gateway/tests/integration/plugins/deploy-from-cli.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-bis-management-surface-the-vaubaan-plugin

### Install a plugin when I first connect its service

status: implemented
requires: plugin
anchors: apps/gateway/src/app/(app)/accounts/new/[service]/install/route.ts, apps/gateway/src/app/(app)/accounts/new/[service]/install-first.tsx, apps/gateway/tests/integration/plugins/install-when-first-connected.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

### Install the newest catalog version my gateway can run

status: implemented
requires: plugin
anchors: packages/shared/src/catalog-index.ts, packages/shared/src/versions-feed.ts, apps/gateway/src/server/plugins/catalog-floor.ts, apps/gateway/src/server/compose/wire-plugins.ts, apps/gateway/src/server/plugins/install-service.ts, apps/gateway/src/server/updates/compare.ts, apps/gateway/src/app/(app)/accounts/new/[service]/install-first.tsx, apps/gateway/src/app/admin/(guarded)/plugins/catalog/catalog-view.tsx, apps/website/src/content/versions-feed.ts, scripts/release-lib.mjs, packages/shared/src/catalog-index.test.ts, apps/gateway/src/server/plugins/catalog-floor.test.ts, apps/gateway/src/server/updates/compare.test.ts, apps/gateway/tests/integration/plugins/install-when-first-connected.test.ts, apps/gateway/tests/integration/plugins/install-from-catalog.test.ts, apps/gateway/tests/unit/app/admin-plugins.test.tsx, apps/gateway/tests/unit/components/service-picker-catalog.test.tsx, scripts/release-lib.test.mjs
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

### See every catalog service in the connect picker

status: proposed
requires: plugin
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface
acceptance:

- A plugin the catalog published after this release is offered by its service's name, never its id
- The versions feed names each catalog plugin with its service's name, and an older gateway still reads the feed

### Recognise a catalog service by its mark before installing it

status: implemented
requires: plugin
anchors: packages/plugin-cli/src/archive.ts, packages/shared/src/catalog-index.ts, apps/gateway/src/server/updates/compare.ts, apps/gateway/src/server/compose/wire-plugins.ts, apps/gateway/src/components/accounts/ServicePicker.tsx, apps/gateway/src/app/admin/(guarded)/plugins/catalog/catalog-view.tsx, scripts/release-lib.mjs, packages/plugin-cli/tests/unit/archive.test.ts, packages/shared/src/catalog-index.test.ts, apps/gateway/tests/unit/components/service-picker-catalog.test.tsx, apps/gateway/tests/unit/app/admin-plugins.test.tsx, apps/gateway/tests/integration/plugins/install-when-first-connected.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

### Browse the catalog apart from what runs

status: implemented
requires: plugin
anchors: apps/gateway/src/app/admin/(guarded)/plugins/catalog/page.tsx, apps/gateway/src/app/admin/(guarded)/plugins/catalog/catalog-view.tsx, apps/gateway/tests/unit/app/admin-plugins.test.tsx, apps/gateway/tests/unit/app/settings-pages.test.tsx
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

### Install a catalog plugin in one click

status: implemented
requires: plugin
anchors: apps/gateway/src/server/plugins/catalog.ts, apps/gateway/src/app/admin/(guarded)/plugins/install-catalog/route.ts, apps/gateway/tests/integration/plugins/install-from-catalog.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

## Run a version I chose

### Activate a pending plugin version

status: implemented
relieves: an-update-that-breaks-on-a-monday
requires: plugin, administrator
anchors: apps/gateway/src/server/plugins/install-service.ts, apps/gateway/src/app/admin/(guarded)/plugins/install-view.tsx, apps/gateway/tests/integration/plugins/install-on-trial.test.ts, apps/gateway/tests/unit/app/admin-plugins-install.test.tsx
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

### Update a plugin without restarting the gateway

status: implemented
requires: plugin, administrator
anchors: apps/gateway/src/server/plugins/install-service.ts, apps/gateway/src/server/plugins/call-gate.ts, apps/gateway/src/server/compose/wire-plugins.ts, apps/gateway/tests/integration/plugins/install-on-trial.test.ts, apps/gateway/tests/integration/plugins/swap-during-call.test.ts, apps/gateway/tests/integration/plugins/install-over-http.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

### Update my installed plugins in a few clicks

status: implemented
requires: plugin, administrator
anchors: apps/gateway/src/app/admin/(guarded)/plugins/plugins-view.tsx, apps/gateway/src/app/admin/(guarded)/plugins/update/route.ts, apps/gateway/src/server/plugins/install-service.ts, apps/gateway/tests/integration/plugins/install-from-catalog.test.ts, apps/gateway/tests/integration/plugins/install-over-http.test.ts, apps/gateway/tests/unit/app/admin-plugins.test.tsx, apps/gateway/tests/unit/app/admin-plugins-install.test.tsx
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

### See at a glance what runs, what updates and what the catalog offers

status: implemented
delivers: one-command-then-forget
requires: plugin, administrator
anchors: apps/gateway/src/app/admin/(guarded)/plugins/plugins-view.tsx, apps/gateway/src/app/admin/(guarded)/plugins/outgrown-notices.tsx, apps/gateway/src/app/admin/(guarded)/plugins/page.tsx, apps/gateway/tests/unit/app/admin-plugins.test.tsx
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

### Keep no replaced plugin version

status: implemented
delivers: one-command-then-forget
requires: plugin
anchors: apps/gateway/src/server/plugins/install-service.ts, apps/gateway/src/server/store/repositories/plugin-versions.ts, apps/gateway/src/server/compose/outgrown-plugins.ts, apps/gateway/src/server/compose/root.ts, apps/gateway/tests/integration/plugins/keep-no-replaced-version.test.ts, apps/gateway/src/server/compose/outgrown-plugins.test.ts, apps/gateway/tests/integration/plugins/outgrown-before-labels.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

### Keep my services served when a gateway update outgrows an installed plugin

status: implemented
relieves: an-update-that-breaks-on-a-monday
requires: plugin, account
anchors: apps/gateway/src/server/compose/outgrown-plugins.ts, apps/gateway/src/server/compose/root.ts, apps/gateway/src/server/plugins/loader.ts, apps/gateway/src/server/plugins/installed.ts, apps/gateway/src/server/plugins/install-service.ts, apps/gateway/src/server/execution/resource-stage.ts, apps/gateway/src/app/admin/(guarded)/plugins/outgrown-notices.tsx, apps/gateway/src/app/(app)/accounts/[id]/not-served.tsx, apps/gateway/src/app/(app)/_now/now-view.tsx, apps/gateway/tests/integration/plugins/outgrown-at-start.test.ts, apps/gateway/tests/integration/plugins/outgrown-before-labels.test.ts, apps/gateway/tests/integration/plugins/restore-at-start.test.ts, apps/gateway/src/server/compose/outgrown-plugins.test.ts, apps/gateway/tests/unit/app/admin-plugins.test.tsx
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

### Keep my gateway starting when it refuses a plugin version

status: proposed
relieves: an-update-that-breaks-on-a-monday
requires: plugin, account
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface
acceptance:

- An installed version the gateway refuses at a start for its definition, even though its SDK range fits, is handled like an outgrown one. Example: brevo 1.0.0 under SDK 5.1, a preset rule without the type its label holds. The start replaces it with the catalog version this release knows when that version loads; otherwise the plugin's service is set aside. The start goes on and every other service serves.
- A version the start installs for the accounts it holds, and then refuses, sets its service aside too: it never stops the start.
- A pin refused for its definition is left out like a pin refused for its range; its accounts read the version and why. A pin whose package name gives no id still stops the start.
- A service set aside says why on the account page, on Now and in Administration › Plugins, with the plugin, its version and the SDK's first complaint. Each call of that service is refused with that sentence, and the start logs it at level error.

### Roll back a plugin to a kept version

status: implemented
relieves: an-update-that-breaks-on-a-monday
requires: plugin, mission
anchors: apps/gateway/src/app/admin/(guarded)/plugins/plugins-view.tsx, apps/gateway/src/server/plugins/install-service.ts, apps/gateway/src/server/compose/registry.ts, apps/gateway/tests/unit/app/admin-plugins.test.tsx, apps/gateway/tests/integration/plugins/install-on-trial.test.ts, apps/gateway/tests/unit/server/compose/kept-catalog-index.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

### Uninstall a plugin installed here, knowing what serves after

status: implemented
requires: plugin, account
anchors: apps/gateway/src/app/admin/(guarded)/plugins/plugins-view.tsx, apps/gateway/src/components/ui/ConfirmSubmit.tsx, apps/gateway/tests/unit/app/admin-plugins.test.tsx
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

### Receive security patches automatically

status: proposed
delivers: one-command-then-forget
requires: plugin, administrator
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface
acceptance:

- An administrator opts a plugin into automatic security patches; nothing updates by itself otherwise
- A Vaubaan-signed patch version that fixes an advisory of the active version is installed and started on trial without anyone acting
- Every administrator is notified of the patch applied, or of the trial that failed and the version kept

### Trust a signer

status: implemented
requires: signer
anchors: apps/gateway/src/app/admin/(guarded)/plugins/signers/add/route.ts, apps/gateway/tests/integration/plugins/signatures.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

### Start without what was installed here

status: implemented
requires: plugin
anchors: apps/gateway/src/server/compose/installed-plugins.ts, apps/gateway/tests/integration/plugins/install-on-trial.test.ts, apps/gateway/tests/unit/app/admin-plugins-install.test.tsx
spec: ../spec/vaubaan-gateway-04-surfaces.md#43-instance-configuration
