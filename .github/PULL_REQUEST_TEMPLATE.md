<!--
Thank you for contributing. One feature or one fix per pull request.
The title follows Conventional Commits (feat(scope): …, fix(scope): …, docs: …): pull requests are squash merged.
A vulnerability is not fixed in a public pull request first: see SECURITY.md.
-->

## What and why

<!-- One paragraph: what changes and why. Link the issue ("Closes #123") if there is one. -->

## How it was tested

<!-- The tests added or changed, and anything you checked by hand (for the interface: `npm run demo`). -->

## Checklist

Tick what is done; explain under "Notes for the reviewer" what is not or does not apply.

- [ ] **Specification** — this does not change what the product does or why; or the change to `docs/spec/` was agreed in an issue first (link it).
- [ ] **Decision** — every non-trivial choice (a library, a public contract, a structural change, a renamed domain term) has an ADR under `docs/decisions/` with Context, Decision, Consequences and Rejected alternatives.
- [ ] **Handbook** — the handbook of every subsystem touched describes the code as it is now, and its `tracks:` list covers the files changed.
- [ ] **Tests** — unit tests beside the code; new integration or browser scenarios listed in `docs/tests/`; no test calls a real service.
- [ ] **English** — every new or modified file, comment and message.
- [ ] **No hard-coded configuration** — no instance URL, secret, project or account identifier; no second list of services; no wildcard in a list of rights.
- [ ] **Local gate** — `npm run ci` is green (type-check, lint, format check, build, tests).
- [ ] **Sign-off** — every commit carries a `Signed-off-by:` line (`git commit -s`, see CONTRIBUTING.md).
- [ ] **CHANGELOG** — an entry under `## [Unreleased]` when the change is visible to a user, an operator or a plugin author.

### For a plugin

Delete this section when the pull request touches nothing under `plugins/`.

- [ ] The split (`parts()` in `src/parts.ts`) was written from the service's documentation (link below), and every branch of it has a test, refusals included.
- [ ] The SDK test kit passes: `assertPluginWellFormed`, `assertPartsCoverage` (every action of every tool reached by a sample of `src/examples.ts`), `assertIdentifiersRefused`, `assertDeclinesTellNothing`, and `assertUseCases` on the demo of `src/demo.ts`; the executor calls its service through the SDK's transport (`httpJson` or the MCP client).
- [ ] Every action of `src/actions.yaml` sits on a type of `src/resource-types.ts` with its five facts and a `default_limit` (`rate_ceiling` is optional); each action a use case reaches has the `suggestedLimit` `assertUseCases` returns; no action id was renamed or deleted (`deprecated: true` instead, with `replaced_by` when a successor exists).
- [ ] The plugin `version` is bumped per the rule of `plugins/README.md` (a stricter split is a major, minor before 1.0) and equals the one in its `package.json`.
- [ ] `plugins/<service>/README.md` and `docs/handbook/services/<service>.md` (with its row in the index) are written or updated.
- [ ] A new plugin is reachable as `plugins/README.md` step 5 says (`apps/gateway/package.json` `devDependencies`, `apps/gateway/tests/support/plugins/repository.ts`, `AWAITING_FIRST_CATALOG_RELEASE` of `catalog-versions.test.ts`) and in no other list.

Service documentation used:

## Notes for the reviewer

<!-- What you decided alone, left out on purpose, or want a second opinion on. -->
