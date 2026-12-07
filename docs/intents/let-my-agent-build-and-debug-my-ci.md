---
title: Let my agent build and debug my CI
status: implemented
actors: [developer]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-07
---

# Let my agent build and debug my CI

As a developer whose agent writes my workflows and release pipeline, I want it to read why a run
failed and act on it through its mission, so that it fixes the pipeline alone and asks me only for
what I kept.

Check runs and their annotations are not readable with a fine-grained token; reading them would need another way of connecting (a GitHub App).

## Debug a failing run without leaving the mission

status: implemented
requires: mission, service, plugin
relieves: an-agent-that-keeps-hitting-walls
delivers: my-agent-works-alone-on-real-things
anchors: plugins/github/src/tools.ts, plugins/github/src/ci-call.ts, plugins/github/src/octokit-dispatch.ts, plugins/github/src/permissions.ts, plugins/github/tests/unit/ci-reads.test.ts, plugins/github/tests/unit/risk-catalog.test.ts
