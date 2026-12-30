---
title: Run a dev gateway that follows main
status: proposed
actors: [plugin-author]
spec: [../spec/vaubaan-gateway.md, ../spec/plugin-authoring.md]
last_reviewed: 2026-12-30
---

# Run a dev gateway that follows main

As the maintainer who tries every change on gateways used every day, I want a gateway that runs
the repository's main, its plugins, its image and its migrations, without a release of the SDK, of
the catalog or of the gateway, so that a merge is in use within minutes instead of after a release
day.

## Run main's plugins on my dev gateway

### Write every plugin of the repository as pins in one command

status: implemented
relieves: no-way-to-try-or-submit-in-one-command
delivers: my-plugin-runs-on-a-real-instance
requires: plugin, archive
anchors: package.json, scripts/build-plugin-bundle.mjs, scripts/build-plugin-bundle.test.mjs, apps/gateway/tests/integration/plugins/pin-over-catalog.test.ts
spec: ../spec/vaubaan-gateway-05-composition.md#5-composition

### Keep the catalog's updates off a pinned plugin

status: implemented
delivers: my-plugin-runs-on-a-real-instance
requires: plugin, catalog
anchors: apps/gateway/src/server/updates/compare.ts, apps/gateway/src/app/admin/(guarded)/plugins/plugins-view.tsx, apps/gateway/src/server/updates/compare.test.ts, apps/gateway/tests/unit/app/admin-plugins.test.tsx
spec: ../spec/vaubaan-gateway-07-workflows.md#711-update-a-plugin

## Follow main's gateway and migrations

### Start main's image on my store, again at every merge

status: proposed
delivers: my-plugin-runs-on-a-real-instance
requires: instance
spec: ../spec/vaubaan-gateway-07-workflows.md#71-install-an-instance
acceptance:

- The repository's dev compose starts the gateway from an image built of the checked-out commit, with the plugins directory mounted read-only, and starts it again after any exit
- Its healthcheck answers only once the gateway serves, so that whoever restarts instances one at a time waits on it
- `/healthz` of the dev gateway names the commit of main it runs

### Bring my dev gateway back after a refused migration

status: proposed
requires: instance
spec: ../spec/vaubaan-gateway-07-workflows.md#71-install-an-instance
acceptance:

- A start refused because an applied migration changed, or because the store carries one main no longer ships, stops before serving, leaves the store untouched and writes no copy, so that starts again and again under a restart policy keep the copies written before
- The handbook's procedure, run on that gateway, restores the copy written before the migration and the next start on main serves
