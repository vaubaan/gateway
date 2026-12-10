---
title: Let my agent carry a pull request to its merge
status: implemented
actors: [developer]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-10
---

# Let my agent carry a pull request to its merge

As a developer whose mission lets my agent open and merge pull requests, I want it to take one
from draft to ready to merged on its own, so that I never have to click "Ready for review" for it
or rewrite its description by hand.

## Update a pull request it opened

### Change a pull request's title, description, base branch or draft state

status: implemented
requires: mission, resource
creates: event
relieves: an-agent-that-keeps-hitting-walls
delivers: my-agent-works-alone-on-real-things
anchors: plugins/github/src/tools.ts, plugins/github/src/pull-call.ts, plugins/github/src/classify.ts, plugins/github/src/octokit-dispatch.ts, plugins/github/src/risk-catalog.yaml, plugins/github/tests/unit/execute.test.ts, plugins/github/tests/unit/classify.test.ts, plugins/github/tests/unit/risk-catalog.test.ts
spec: ../spec/gateway-risk-model.md#4-the-risk-catalog
