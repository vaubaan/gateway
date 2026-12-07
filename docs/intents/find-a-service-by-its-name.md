---
title: Find a service by its name
status: implemented
actors: [developer, team-lead]
spec: ../spec/vaubaan-gateway-04-surfaces.md
last_reviewed: 2026-12-07
---

# Find a service by its name

As a person who connects an account or reads what a service allows, I want to type part of its
name, or say how I connect it, so that I find it at once among dozens of services instead of
scrolling a grid.

## Find the service to connect

status: implemented
requires: service
delivers: my-first-governed-call-in-minutes
anchors: apps/gateway/src/components/ui/Finder.tsx, apps/gateway/src/components/accounts/ServicePicker.tsx, apps/gateway/tests/unit/components/finder.test.tsx, apps/gateway/tests/e2e/token-accounts.spec.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

## Find a service in the Reference

status: implemented
requires: service
anchors: apps/gateway/src/components/ui/Finder.tsx, apps/gateway/src/app/(app)/reference/page.tsx, apps/gateway/tests/unit/components/finder.test.tsx
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface
