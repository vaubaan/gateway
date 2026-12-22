---
title: E2E test plan
tracks:
  - apps/gateway/tests/e2e/playwright.config.ts
  - apps/gateway/tests/e2e/ephemeral-instance.ts
  - apps/gateway/tests/e2e/instance.ts
  - apps/gateway/tests/e2e/browser.ts
  - apps/gateway/tests/e2e/agent.ts
  - apps/gateway/tests/e2e/mission-pages.ts
  - apps/gateway/tests/e2e/overflow.ts
  - apps/gateway/tests/manual/
  - deploy/docker/smoke.sh
  - .github/workflows/ci.yml
  - .github/workflows/release.yml
last_reviewed: 2026-12-21
---

# E2E test plan

## Scope

- The acceptance criterion is manual: the instance owner, on their own instance behind TLS with their own IdP, services and Claude Code, connects every service, issues one mission per code project and works a day with **no unexpected refusal** (spec [§10](../spec/vaubaan-gateway-10-tests.md#10-tests) "End to end"; checklist in handbook [first-install](../handbook/first-install.md)). Everything automated exists to make that run boring.
- Automated, and never touching a real IdP, service or coding agent: the browser specs (`npm run test:e2e`), among them `cutover-smoke.spec.ts` walking the acceptance path in-process; and the container smoke (`deploy/docker/smoke.sh <image>`, `npm run docker:smoke`), which proves the image boots from configuration, runs as non-root and ships no test file.
- Nothing automated runs the application path inside the image: the browser suite runs the shipped standalone `server.js`, the container smoke stops at boot, configuration and operator commands.
- Cross-module behaviour without a browser is in [integration-tests.md](./integration-tests.md).

## Stack

- Playwright, one config (`apps/gateway/tests/e2e/playwright.config.ts`); not part of `npm run ci`. In CI the `e2e` job runs weekly, on a manual run (the one before a tag), in the release gates, and on a pull request only when it carries the label `e2e` (put it on a change to pages, components, styles, the mission form or a plugin's catalog).
- `webServer` is `ephemeral-instance.ts`: the real composition root (`testRootDeps`, `:memory:` store, shipped plugins) served by the shipped standalone `server.js` as the Dockerfile runs it, so a file the build fails to trace fails the suite.
- Fakes enter through `RootDeps` only: `FakeIdp` as the relying party's `fetch`, a mocked GitHub (`mockFetch`) as `serviceFetch`, `FakeGithubHost` for the git remote spec's repository. Any other outbound request rejects.
- `public_url` is `https://gateway.e2e.test`, routed by `browser.ts` to the local listener so cookies stay `Secure` and the origin check sees the public origin; redirects are answered as navigating pages (Playwright does not route redirect hops).
- Listeners keep idle sockets 180 s (`IDLE_SOCKET_MS`): Playwright reuses connections without retrying a reset, and Node's 5 s default gave `socket hang up`.
- Manual scripts live in `apps/gateway/tests/manual/`: `seed-demo.ts` (a throw-away instance with a kit) and `streaming-check.ts` (`serve` then `probe`; exits non-zero when progress frames arrive together). Rerun the streaming check after a change of Next.js, the MCP SDK, `next.config.ts` or the proxy configuration, also behind the pinned Caddy of `deploy/caddy/`.

## Conventions

- Specs are `apps/gateway/tests/e2e/*.spec.ts`; the helpers beside them (`agent.ts`, `browser.ts`, `instance.ts`, `mission-pages.ts`) are shared by every spec.
- A spec proves what only a browser shows: a journey across pages, a dialog or a form a script drives, focus and keyboard, layout at a width, the theme, client-side state. What a page says is a component test in `apps/gateway/tests/unit/app/` (the page called as the async function it is over the real root, `guard-harness.ts`), and a server rule an integration test; a spec does not repeat either. A step is added to the journey that already has the setup (`cutover-smoke.spec.ts` holds the claim, `edit-mission.spec.ts` the History) rather than a new spec signing in again.
- The mission screen is driven through `mission-pages.ts`: `addAccount` / `includeWithTrustLevels` ("+ Add an account", then step 2), `pickTrustLevel`, `openCustom` / `allowOnly` (the Custom modal). A card is named as its controls name it — `GitHub · acme-org`, with the label it holds in brackets when it holds one (`Supabase · Acme Supabase (staging)`), and found with `cardOf`.
- The app listens on `E2E_V5_PORT` (default 3105) and the control endpoints on the next port only (`controlUrl()`, under `/__e2e`; the app port answers 404 as the image does). Pick another pair when several checkouts run at once.
- The IdP has no default user: each spec names its user with `signInAs` in `beforeEach`, never relies on nor restores another spec's user. Seeded users (`E2E_USER`, `E2E_AUDIT_USER`, `E2E_ACCOUNT_USER`, …) are declared in `instance.ts`; a spec that connects accounts gets a user of its own there.
- CI runs the specs in four shards (`--shard=i/4`), each against its own instance, one worker each: a spec file may land in any shard, after any other. So no test reads what another test left: it seeds what it reads (`seedDay`), and it counts calls in the mocked services' cumulative log from a count taken before its own calls (`upstreamLog(request).calls.length`). Several workers on one instance are not supported: `sign-in-accounts`, `sign-in-providers` and `recovery` change instance-wide settings.
- Every executor call is HTTP on `/mcp` with a mission token through `agent.ts`, so it crosses the real door and budget. Only the `seed-day` and `long-data` control endpoints record below the door (calls no mock answers).
- Layout is checked with long data, never with the short data of the other specs (`acme/app`, `Ada`), with which every page holds. `layout-long-data.spec.ts` signs in as `E2E_LAYOUT_USER`, whose data is `LONG_DATA` (`instance.ts`): a 100-character mission, an account name of 75, a repository whose name is an identifier of 48 characters with no break, a long agent label, a long name and address. The `long-data` endpoint seeds it once per instance (a mission, a call, two open approvals) and hands back the same ids to every later call. Each page is opened at 1440, 1024 and 390 px and checked with `expectNoOverflow` (`overflow.ts`): the innermost element whose content is wider than its box while its overflow is visible, or that scrolls with its scroll bar hidden, and the page's sideways scroll. The document's width alone (`shell.spec.ts`) misses a text pushed over its neighbour inside a grid. A new page of the console joins the spec's list; a new kind of free-length datum joins `LONG_DATA`. The check is soft: one run names every page that breaks. It failed on the code of 2026-12-03 before the layout fixes (Waiting for you, Reference on a phone, the setup kit, the path bar, the activity tables, the gallery) and passes after them.
- No spec creates state in a real cloud: there is no dedicated test org and no sweeper; the state dies with the `:memory:` store.
- The ephemeral instance reads no versions feed (`VAUBAAN_UPDATES_CHECK=false`, set in `ephemeral-instance.ts`): no spec reaches vaubaan.com, and Administration › Plugins shows no feed notice there; the notices are a unit test of the view.
- `E2E_V5_SCREENSHOT_DIR=<folder>` keeps a screenshot per step.
- Push in a browser is stubbed at the service worker container (`notifications.spec.ts`): a headless browser on a closed network reaches no push service, so the spec checks the pages and the subscription they post; Chromium is granted the `notifications` permission. The service worker itself is a unit test. The messaging services are a stand-in `RootDeps.notificationFetch` of the ephemeral instance (it answers the status a path ends with, `…/status-404`, 200 otherwise) and mail notifications a `notificationMailer` that sends nothing, while `mail.*` stays unconfigured for the sign-in accounts.
- The container smoke takes `SMOKE_EXPECT_VERSION`, `SMOKE_EXPECT_COMMIT`, `SMOKE_EXPECT_ARCH`; the release sets all three, per architecture, on the built image and again on the pushed digest.
- Manual acceptance: an expected refusal is a limit answered or waited out, a permission a daily-work mission should not hold unattended, an `approval-required` on a gated permission, or a resource left out on purpose. Unexpected (blocks the cutover): a refusal on an action the day needs, an unplaceable call, `action-not-granted` on `uncategorized-write`, `account-unavailable` or `mission-inactive` on a healthy account, a v4 tool v5 does not list. Each is fixed in the macro-actions, catalog or code, and the day is run again.

## Known gaps

- ⚠️ **The first-call path is walked from the home, not from the download** (`first-call-path.spec.ts`): the install and the two setup screens of a local instance, a service that signs in instead of taking a pasted key, and the real agents (Claude Code, Codex, Claude Desktop) are walked by hand on a Mac (handbook desktop-app, "Test the first-call path"). The spec stands in for the agent with an MCP client built from the line the page gives.
- ⚠️ **The manual acceptance run** (spec [§10](../spec/vaubaan-gateway-10-tests.md#10-tests)) — not run yet; it is the instance owner's.
- ⚠️ **Claude Code against a running instance behind TLS** (spec [§4.4](../spec/vaubaan-gateway-04-surfaces.md#44-bootstrap-kit-after-issuance)) — never done; the official MCP client stands in. Part of the manual run.
- ⚠️ **Bootstrap, Settings → Sign-in and the instance name in a browser** (spec [§7.1](../spec/vaubaan-gateway-07-workflows.md#71-install-an-instance)) — integration (`FakeIdp`) and by hand only.
- ⚠️ **Real sign-in providers** (spec [§4.2](../spec/vaubaan-gateway-04-surfaces.md#42-human-surface)) — Google, Entra, Microsoft personal, a GitHub org restricting OAuth Apps: by hand only, when the feature changes.
- ⚠️ **The account's rules in a browser** — `labels-and-rules.spec.ts` drives the account page (a rule edited in place, a resource put by hand, "no label", the catch-all's suggested name) and Gmail's Correspondents section, reached from the connection's last step; "reach this resource" answered by sorting a resource found in Unsorted is integration only (`reach-resource-unsorted.test.ts`); `reach-request.spec.ts` covers the four places' identical answers, the screen of a user who does not see the account, and a yes adding a label.
- ⚠️ **The hourly refresh in a browser** (spec [§0](../spec/vaubaan-gateway.md#0-vocabulary) Resource) — `auto-refresh.spec.ts` opens a stale account (control endpoint `stale-account`) and sees a repository appear; the tick, its slots and back-off, the key's check again and the audit rule are unit and integration only (`account-refresh.test.ts`, `auto-refresh.test.ts`). The ephemeral instance sets `accounts.refresh_interval: 24h` and seeded accounts have no last refresh, so no tick and no other spec's page refreshes them.
- ⚠️ **Sharing an account with a team, approving a registered app, deactivating a person in a browser** (spec [§7.3](../spec/vaubaan-gateway-07-workflows.md#73-add-a-user-to-an-account)) — integration only.
- ⚠️ **A drive limited to folders in a browser** (ADR [drive-folder-is-a-resource-proven-by-its-parents](../decisions/drive-folder-is-a-resource-proven-by-its-parents.md)) — the Folders setting of a Google Drive or OneDrive account and its folders in the mission picker: no spec, as these accounts connect by OAuth only (next gap); the Folders field the page draws is a component test (`drive-folders-setting.test.tsx`, its pattern checked as a browser checks it), saving then refreshing an integration test (`connect-flow.test.ts`), the folders in the picker are the generic resources of the account, and the proof is the plugins' unit tests (`folders.test.ts`).
- ⚠️ **OAuth and SSH connect flows in a browser** (spec [§7.2](../spec/vaubaan-gateway-07-workflows.md#72-connect-an-account)) — only the pasted-token flow runs in a browser; the others are integration-only, and real accounts are checked by hand.
- ⚠️ **A notification on a real phone** (spec [§4.2 bis](../spec/vaubaan-gateway-04-surfaces.md#42-bis-notifications)) — installing the interface on an iPhone or Android, the lock-screen notification and its click: by hand only, behind TLS.
- ⚠️ **Layout beyond overflow** (`layout-long-data.spec.ts`) — the check measures what runs over its box, not what overlaps without overflowing, nor alignment: no screenshot is compared (a proposed intent). The dark theme, Firefox and Safari are not checked; the sign-in and first-install pages (`/login*`, `/welcome`, `/admin/bootstrap`, `/admin/recover`) and the dialogs other than the setup kit are not in its list.
- ⚠️ **`approve-action.spec.ts` fails now and then in a full local run** (2026-12-10, twice on a loaded 7 GB machine; it passed alone twice and in CI): clicking "Close" on a gauge's opening, the next row (`macro-github-anything-else`) intercepts the pointer, then the button is no longer visible until the timeout. Not yet understood (a row moving under the click while the page settles is the guess); a retry or a wait on the row's position is not added until it is.
- ⚠️ **The application path inside the image** (spec [§4.3](../spec/vaubaan-gateway-04-surfaces.md#43-instance-configuration)) — covered only by the manual run.
