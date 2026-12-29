/**
 * The cutover smoke: the whole path of the cutover acceptance scenario
 * (`docs/tests/e2e-tests.md`, ADR pivot-v4-to-v5 D7, spec §10 "End to end") on
 * an ephemeral instance, with the simulated IdP and a mocked GitHub.
 *
 *   sign in through the IdP → connect GitHub through the company's App →
 *   the user gives the account's labels their rights → issue a mission picking one label
 *   → an MCP client lists
 *   the tools and calls one over HTTP on `/mcp` with the mission token → a
 *   quota runs out → the refusal's claim URL → the creator grants → the replay
 *   passes → the calls show on the Audit page and on the mission log → the next
 *   claim, forwarded to someone else, tells them nothing (403) → the creator, signed
 *   in on the way, answers it from the home with "Reset the counter".
 *
 * What it is not: no real identity provider, no real service, no Claude Code.
 * Those three are the manual scenario's.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

import { connectAgent, kitToolsList, type Agent } from './agent';
import { routeToInstance, setAccountLabels, signInAs, upstreamLog } from './browser';
import {
  E2E_CUTOVER_USER,
  E2E_OTHER_USER,
  MOCK_GITHUB,
  mockBranchRef,
  PUBLIC_URL,
} from './instance';
import { addAccount, cardOf, createMission, labelTick, openCreatedMission } from './mission-pages';

/** The gateway's own tools, listed beside a plugin's. */
const GATEWAY_TOOLS = ['vaubaan__request', 'vaubaan__get_mission_catalog'];
const ACCOUNT = 'Cutover org';
const MISSION = 'Cutover — acme/app';
/** Listing the branches reads the repository as a whole: root's right (github 7.0.0). */
const READ_REPOSITORY = 'github.read-repository';
/** The quota the creator leaves on `github.read-repository`, so the smoke can spend it. */
const QUOTA = 2;
/** The account's one repository, and one the token also reads that is not the account's. */
const REPOSITORY = MOCK_GITHUB.repository;
const LEFT_OUT = 'acme/docs';
const [OWNER, REPO] = REPOSITORY.split('/');
/** The branch the mission holds (its label `main`), and one it leaves out (label `branches`). */
const HELD = mockBranchRef('main');
const NOT_HELD = mockBranchRef('feature/billing');
const AGENT_LABEL = 'cutover-agent';
/** A write on the default branch: a risk Read and Propose do not hold. */
const PROTECTED_WRITE = 'github__create_or_update_file';

/** Keeps a screenshot of a step when `E2E_V5_SCREENSHOT_DIR` names a folder (design review). */
async function snap(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_V5_SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

async function freshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  await routeToInstance(context);
  return context.newPage();
}

let agent: Agent | null = null;

test.beforeEach(async ({ context, request }) => {
  await routeToInstance(context);
  await signInAs(request, E2E_CUTOVER_USER);
});
test.afterEach(async () => {
  await agent?.close();
  agent = null;
});

test('cutover smoke: sign in, connect, issue, call through the door, exhaust, claim, replay, audit', async ({
  browser,
  page,
  request,
}) => {
  // ── 1. Sign in through the identity provider ──────────────────────────────
  await page.goto('/accounts');
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/auth/login?return_to=/accounts');
  await expect(page.getByRole('heading', { name: 'Accounts', level: 1 })).toBeVisible();
  await expect(page.getByText(E2E_CUTOVER_USER.email)).toBeVisible();
  // Nothing yet: one sentence, and the services to connect right under it.
  await expect(page.getByTestId('accounts-empty')).toContainText('No account yet.');

  // ── 2. Connect GitHub with a fine-grained token ───────────────────────────
  await page.getByRole('link', { name: 'Connect an account' }).click();
  await expect(page).toHaveURL(/\/accounts#connect$/);
  // Every service says how it is connected; none waits for an administrator
  // (Gmail takes an app password, ADR gmail-over-imap-with-an-app-password).
  await expect(page.getByTestId('service-gmail')).toContainText('paste:');
  await expect(page.getByTestId('service-railway')).toContainText('workspace token');
  // The mocked GitHub's log is shared with the specs run before this one (a seeded
  // account refreshed by auto-refresh.spec.ts lists its branches): read this step's calls only.
  const callsBefore = (await upstreamLog(request)).calls.length;
  await page.getByTestId('service-github').getByRole('link').click();
  await expect(
    page.getByRole('heading', { name: 'Connect a GitHub account', level: 1 }),
  ).toBeVisible();
  // The guide the plugin declares: where to create the token, the permissions to tick.
  await expect(page.getByTestId('token-guide')).toContainText('Create the token at GitHub');
  await expect(page.getByTestId('token-permissions')).toContainText('Contents');
  await page.getByLabel(/^Name/).fill(ACCOUNT);
  // The token is checked at the mocked GitHub, then stored; it is never shown again.
  await page.getByLabel(/Fine-grained personal access token/).fill(MOCK_GITHUB.token);
  // One account, one repository: the form names it.
  await page.getByLabel(/^Repository/).fill(REPOSITORY);
  await page.getByRole('button', { name: 'Check and connect' }).click();
  // A first account, no mission yet: the connect flow's two steps like any other account,
  // the labels then the rules (spec §7.2); the account's page itself.
  await expect(page).toHaveURL(/\/accounts\/[0-9a-f-]{36}\?connect=labels/);
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await snap(page, 'cutover-connect-labels');
  // One step since Lot 6: the account page itself on its labels, ending on a note, no button.
  await expect(page.getByTestId('connect-labels').getByRole('link')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: ACCOUNT, level: 1 })).toBeVisible();
  const accountId = /\/accounts\/([^/?#]+)/.exec(new URL(page.url()).pathname)?.[1] ?? '';
  // The normal state is not labelled; the header says who uses it.
  await expect(page.getByText('used by you', { exact: false }).first()).toBeVisible();
  // The account's one repository: its branches are its items; what else the token reads
  // is not listed.
  // They show in the labels: a card's resources, or the table's "in no label" line.
  const labels = page.getByTestId('sorting-editor');
  await expect(labels).toContainText('feature/billing');
  await expect(labels).not.toContainText(LEFT_OUT);
  // No mission uses it yet, and nobody else uses it.
  await expect(page.getByTestId('account-missions')).toContainText('No mission uses this account');
  await expect(page.getByTestId('users-table').getByRole('row')).toHaveCount(2);
  await snap(page, 'cutover-account');
  const connected = { calls: (await upstreamLog(request)).calls.slice(callsBefore) };
  expect(connected.calls.some((call) => call.url.endsWith('/user'))).toBe(true);
  expect(connected.calls.some((call) => call.url.endsWith(`/repos/${REPOSITORY}`))).toBe(true);
  // Its branches, never every repository the token reads.
  expect(connected.calls.some((call) => call.url.includes(`/repos/${REPOSITORY}/branches`))).toBe(
    true,
  );
  expect(connected.calls.some((call) => call.url.includes('/user/repos'))).toBe(false);
  expect(await page.content()).not.toContain(MOCK_GITHUB.token);

  // ── 3. The user sorts the account; a mission picks one label ──────────────
  // The default branch alone in `main` at Read Trusting (SDK 6: no write on it, branch-write is
  // one action), every other in `branches` at Read Trusting and Propose Careful. Root, the whole repository, at Read the repository Trusting and Discuss
  // Careful, with a limit small enough to be reached in this test on read-repository.
  const levels = {
    'github.read-code': 'trusting',
    'github.branch-write': 'careful',
    'github.git-push': 'careful',
    'github.bulk-file-write': 'careful',
    'github.create-pr': 'careful',
    'github.branch-delete': 'careful',
    'github.force-push': 'careful',
  } as const;
  await setAccountLabels(request, accountId, {
    labels: {
      main: { when: ['name main'], levels: { 'github.read-code': 'trusting' } },
      branches: { when: ['name *'], levels },
    },
    account: {
      'github.read-meta': 'trusting',
      'github.read-repository': 'trusting',
      'github.pr-write': 'careful',
      'github.comment-write': 'careful',
      'github.label-write': 'careful',
      'github.issue-write': 'careful',
    },
    quotas: { [READ_REPOSITORY]: QUOTA },
  });
  await page.goto('/missions/new');
  await page.getByLabel('Mission name').fill(MISSION);
  // One branch of the repository: the label holding the others is left out of the mission.
  const card = `GitHub · ${ACCOUNT}`;
  await addAccount(page, card, { labels: ['main', 'whole repository'] });
  await expect(labelTick(page, card, 'branches')).not.toBeChecked();
  await expect(
    cardOf(page, card).getByTestId('label-main').getByTestId('label-resources'),
  ).toContainText('main');
  await expect(page.getByTestId('summary')).toHaveText('1 account · 2 labels');

  // The key, shown once, with the kit: the client configuration and the instructions.
  const token = await createMission(page);
  const kit = page.getByTestId('created');
  await expect(kit.getByTestId('kit-mcp')).toContainText(`${PUBLIC_URL}/mcp`);
  await expect(kit.getByTestId('kit-mcp')).not.toContainText(token);
  // Each agent's own way in (ADR mission-key-reaches-an-agent-through-its-own-secret-store):
  // one line for Claude Code and for Codex, the key in it and never in a project file;
  // one file for Claude Desktop, with no key inside.
  await expect(kit.getByTestId('kit-claude-code')).toContainText(
    `claude mcp add --transport http vaubaan '${PUBLIC_URL}/mcp' --header 'Authorization: Bearer ${token}'`,
  );
  await expect(kit.getByTestId('kit-codex')).toContainText('~/.codex/config.toml');
  await expect(kit.getByTestId('kit-codex')).toContainText(`Bearer ${token}`);
  const bundleHref = await kit
    .getByTestId('kit-claude-desktop')
    .getByRole('link', { name: 'Download the file for Claude Desktop' })
    .getAttribute('href');
  // Fetched by the page itself: the browser reaches the instance through the test's route.
  const bundle = await page.evaluate(async (href) => {
    const response = await fetch(href);
    const bytes = new Uint8Array(await response.arrayBuffer());
    return {
      status: response.status,
      disposition: response.headers.get('content-disposition') ?? '',
      text: Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''),
    };
  }, bundleHref ?? '');
  expect(bundle.status).toBe(200);
  expect(bundle.disposition).toMatch(/filename="vaubaan-[a-z0-9-]+\.mcpb"/);
  expect(bundle.text).toContain('manifest.json');
  expect(bundle.text).not.toContain(token);
  await expect(kit.getByTestId('kit-verify')).toContainText('tools/list');
  await expect(kit.getByTestId('kit-instructions')).toContainText(`\`${HELD}\``);
  await expect(kit.getByTestId('kit-instructions')).not.toContainText(`\`${NOT_HELD}\``);
  await snap(page, 'cutover-bootstrap-kit');
  // The page waits for the first call made with the key and says what became of it, with
  // no reload (spec §7.4): connected once the agent listed its tools, then a first call
  // the mission does not allow is said as arrived and refused, with its reason.
  await expect(kit.getByTestId('first-call-waiting')).toBeVisible();
  expect((await kitToolsList(token)).status).toBe(200);
  await expect(kit.getByTestId('first-call-connected')).toBeVisible({ timeout: 15_000 });
  const stray = await connectAgent(token, AGENT_LABEL);
  const refused = await stray.call('github__create_release', {
    owner: OWNER,
    repo: REPO,
    tag_name: 'v0.0.0',
  });
  await stray.close();
  expect(refused.outcome).toBe('refused');
  // Two labels reached (create-release on the root, read-code on main): one request asks for
  // both actions, and the refusal carries its URL (intent "Ask for access when a call reaches
  // several labels").
  expect(refused.outcome === 'refused' && String(refused.refusal.request_url)).toMatch(
    new RegExp(`^${PUBLIC_URL}/r/[0-9a-f-]{36}$`),
  );
  await expect(kit.getByTestId('first-call-refused')).toContainText('was refused', {
    timeout: 15_000,
  });
  await snap(page, 'cutover-first-call');
  await openCreatedMission(page, MISSION);
  await expect(page).toHaveURL(/\/missions\/[0-9a-f-]{36}$/);
  const missionId = new URL(page.url()).pathname.split('/').pop() ?? '';

  // ── 4. The agent: tools/list and tools/call over HTTP on /mcp ─────────────
  // The kit's verification first, as plain JSON-RPC; without the token, nothing.
  expect((await kitToolsList(null)).status).toBe(401);
  const listed = await kitToolsList(token);
  expect(listed.status).toBe(200);
  expect(listed.tools).toContain('github__list_branches');
  expect(listed.tools).toContain('vaubaan__request');
  expect(
    listed.tools.every((name) => name.startsWith('github__') || GATEWAY_TOOLS.includes(name)),
  ).toBe(true);

  // Then an MCP client, as a coding agent's runtime connects.
  const executor = (agent = await connectAgent(token, AGENT_LABEL));
  expect(await executor.listTools()).toEqual(listed.tools);
  const listBranches = () => executor.call('github__list_branches', { owner: OWNER, repo: REPO });
  // The mocked GitHub's log is shared with every spec of this instance (first-call-path.spec.ts
  // lists the same repository's branches): count this spec's calls from here.
  const branchCallsFrom = (await upstreamLog(request)).calls.length;
  const branchCallsOf = (log: Awaited<ReturnType<typeof upstreamLog>>) =>
    log.calls
      .slice(branchCallsFrom)
      .filter((call) => call.url.includes(`/repos/${REPOSITORY}/branches`));

  const first = await listBranches();
  if (first.outcome !== 'allowed') throw new Error(`refused: ${first.refusal.code}`);
  expect(JSON.parse(first.text)).toEqual(MOCK_GITHUB.branches);
  // The gateway called the service with a credential of its own, which the agent never saw.
  const upstream = await upstreamLog(request);
  const branchCalls = branchCallsOf(upstream);
  expect(branchCalls).toHaveLength(1);
  expect(branchCalls[0]?.with_account_token).toBe(true);
  expect(first.text).not.toContain(upstream.account_token);

  // The two refusals a day of work may meet without anything being wrong:
  // a resource outside the mission, a risk the creator did not accept.
  // Another repository than the account's: a value no resource bears, answered like a
  // resource outside the mission, naming nothing of it (P852), with a request to reach it:
  // the same refusal, byte for byte (code, hint, text, link), as a repository that exists nowhere.
  const refusalOn = async (repository: string) => {
    const [owner, repo] = repository.split('/');
    const outcome = await executor.call('github__list_branches', { owner, repo });
    if (outcome.outcome !== 'refused') throw new Error(`a call on ${repository} was allowed`);
    const id = outcome.refusal.request_id;
    if (typeof id !== 'string') throw new Error(`no request raised for ${repository}`);
    const whole = JSON.stringify({ message: outcome.message, refusal: outcome.refusal });
    return whole.split(id).join('<request>');
  };
  const leftOut = await refusalOn(LEFT_OUT);
  expect(JSON.parse(leftOut)).toMatchObject({ refusal: { code: 'label-not-in-mission' } });
  expect(leftOut).not.toContain(LEFT_OUT);
  expect(await refusalOn('acme/exists-nowhere')).toBe(leftOut);
  const notAccepted = await executor.call(PROTECTED_WRITE, {
    owner: OWNER,
    repo: REPO,
    path: 'README.md',
    content: 'pushed straight to main',
    message: 'docs: straight to main',
    branch: 'main',
  });
  if (notAccepted.outcome !== 'refused') throw new Error('a write on main was allowed');
  expect(notAccepted.refusal.code).toBe('action-not-granted');
  expect((notAccepted.refusal.missing_risks as string[]).length).toBeGreaterThan(0);

  // ── 5. The quota runs out ─────────────────────────────────────────────────
  expect(await listBranches()).toMatchObject({ outcome: 'allowed' });
  const exhausted = await listBranches();
  if (exhausted.outcome !== 'refused') throw new Error('the budget never refused');
  expect(exhausted.refusal).toMatchObject({ code: 'limit-reached', risk_id: READ_REPOSITORY });
  const claimUrl = String(exhausted.refusal.request_url);
  expect(claimUrl).toMatch(new RegExp(`^${PUBLIC_URL}/r/[0-9a-f-]{36}$`));
  expect(exhausted.refusal.hint).toContain(claimUrl);
  // A refused call never reaches the service.
  const afterRefusal = await upstreamLog(request);
  expect(branchCallsOf(afterRefusal)).toHaveLength(QUOTA);

  // ── 6. The claim URL, opened by the creator ───────────────────────────────
  await expect(page.getByTestId('open-request-count')).toHaveCount(0);
  await page.goto(claimUrl);
  await expect(page).toHaveURL(/\/waiting\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('request-statement')).toContainText(
    `on ${MISSION} reached a limit`,
  );
  await expect(page.getByTestId('claim-budget')).toContainText(`${QUOTA} of ${QUOTA}`);
  // The claim, the request to grant an action the refused write on main raised (grant-action),
  // the two "reach this resource" raised by the refusals of LEFT_OUT and of
  // acme/exists-nowhere in step 4 (P852, B: every refusal of a resource raises one; the second
  // call is the one the byte-for-byte comparison makes), and the one request of the refused
  // release of step 3, whose parts reach two labels (create-release on the root, read-code on
  // main): one grant-action listing both (grant-ask.ts).
  await expect(page.getByTestId('open-request-count')).toHaveText('5');
  await snap(page, 'cutover-claim');
  // The creator resets the counter of this risk, for the current period; no number to choose.
  await expect(page.getByTestId('answer-extend-quota')).toHaveCount(0);
  await page.getByTestId('answer-reset-period').getByRole('radio').check();
  await page.getByRole('button', { name: 'Reset the counter' }).click();
  await expect(page.getByTestId('request-decided')).toBeVisible();
  await expect(page.getByTestId('request-state')).toHaveText('answered');
  // The claim answered, the two requests for actions (the write on main, the release) and the
  // two "reach this resource" of step 4 (LEFT_OUT, acme/exists-nowhere; P852, B) wait:
  // answering a claim closes no other.
  await expect(page.getByTestId('open-request-count')).toHaveText('4');

  // ── 7. The replay passes, with the same token ─────────────────────────────
  // The counter went back to zero: the quota again, not more; the refusal opens a claim of its own.
  for (let call = 0; call < QUOTA; call++) {
    expect(await listBranches()).toMatchObject({ outcome: 'allowed' });
  }
  const again = await listBranches();
  if (again.outcome !== 'refused') throw new Error('more than the quota was given back');
  expect(again.refusal.code).toBe('limit-reached');
  const secondClaimUrl = String(again.refusal.request_url);
  expect(secondClaimUrl).not.toBe(claimUrl);

  // ── 8. The calls on the Audit page ────────────────────────────────────────
  await page.goto(`/activity/record?mission=${missionId}`);
  await expect(page.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible();
  const entries = page.getByTestId('audit-table').locator('tbody tr[data-row]');
  const calls = entries.filter({ hasText: 'github__list_branches' });
  // Four allowed, two refused outside the mission (LEFT_OUT, and acme/exists-nowhere, the call
  // the byte-for-byte comparison of step 4 adds), two refused on the limit.
  await expect(calls).toHaveCount(8);
  await expect(calls.filter({ hasText: 'limit reached' })).toHaveCount(2);
  await expect(calls.filter({ hasText: AGENT_LABEL })).toHaveCount(8);
  await expect(entries.filter({ hasText: PROTECTED_WRITE })).toContainText(
    'action not granted to the label',
  );
  await expect(entries.filter({ hasText: 'created a mission' })).toHaveCount(1);
  // The fingerprint of the arguments is in the detail of a line, for who answers for the call.
  await calls.first().getByTestId('entry-detail-link').click();
  await expect(page.getByTestId('arguments-hash')).toHaveText(/^[0-9a-f]{64}$/);
  // Neither the mission token nor the service's credential is on the page.
  const auditHtml = await page.content();
  expect(auditHtml).not.toContain(token);
  expect(auditHtml).not.toContain(upstream.account_token);
  await snap(page, 'cutover-audit');

  // ── 9. …and in the record of the mission, from its page ───────────────────
  await page.goto(`/missions/${missionId}`);
  // The mission says its limit is reached on the gauge of the label the calls counted on:
  // listing the branches is a call on the whole repository, carried by root.
  await expect(cardOf(page, `GitHub · ${ACCOUNT}`).getByTestId('gauge-*root')).toContainText(
    'Limit reached',
  );
  await page.getByRole('link', { name: 'Everything this mission did' }).click();
  await expect(page).toHaveURL(new RegExp(`/activity/record\\?mission=${missionId}$`));
  // Its events only: the two refusals on the limit, each the line of the claim it opened,
  // and the creator's answer that reset the counter.
  await page.getByRole('button', { name: 'More filters' }).click();
  await page.getByLabel('Kind').selectOption('mission');
  await expect(page).toHaveURL(/[?&]kind=mission(&|$)/);
  await expect(entries.filter({ hasText: 'limit reached' })).toHaveCount(2);
  await expect(entries.filter({ hasText: 'reset the limits' })).toContainText(
    E2E_CUTOVER_USER.email,
  );
  await expect(entries.filter({ hasText: 'created a mission' })).toHaveCount(0);
  await snap(page, 'cutover-mission-events');

  // The activity of the mission: what each permission used, who called.
  await page.goto(`/missions/${missionId}/activity`);
  const permissions = page.getByTestId('session-permissions');
  await permissions.getByRole('button', { name: /^All \d+ permissions?/ }).click();
  // One row per label that carries the right: root alone carries read-repository (each label
  // decides its level), and the calls counted on it reached its limit.
  const readRepository = permissions.locator(`tr[data-permission="${READ_REPOSITORY}"]`);
  await expect(readRepository).toHaveCount(1);
  await expect(readRepository.filter({ hasText: 'Limit reached' })).toHaveCount(1);
  await expect(page.getByTestId('label-activity')).toContainText(AGENT_LABEL);
  await snap(page, 'cutover-activity');

  // ── 10. The open claim: someone else is told nothing; the creator resets the count ──
  // The forwarded URL, opened by another person: 403, one sentence, nothing of the mission.
  await signInAs(request, E2E_OTHER_USER);
  const other = await freshPage(browser);
  await other.goto('/auth/login?return_to=/waiting');
  await expect(other.getByTestId('waiting-empty')).toContainText('Nothing waits for you.');
  const forbidden = await other.goto(secondClaimUrl);
  expect(forbidden?.status()).toBe(403);
  await expect(
    other.getByText('Only the users of the account this request touches answer it.'),
  ).toBeVisible();
  const forbiddenHtml = await other.content();
  for (const detail of [MISSION, READ_REPOSITORY, E2E_CUTOVER_USER.email]) {
    expect(forbiddenHtml).not.toContain(detail);
  }
  await other.context().close();

  // The creator, not signed in in this browser: the sign-in on the way, then the request.
  await signInAs(request, E2E_CUTOVER_USER);
  const creator = await freshPage(browser);
  await creator.goto(secondClaimUrl);
  await expect(creator).toHaveURL(/\/waiting\/[0-9a-f-]{36}$/);
  await expect(creator.getByTestId('user-menu')).toContainText(E2E_CUTOVER_USER.email);
  // The home shows it too, beside the two requests for actions (the write on main, the
  // release of step 3) and the two "reach this resource" of step 4 (LEFT_OUT,
  // acme/exists-nowhere; P852, B), answerable from there.
  const secondClaimId = new URL(secondClaimUrl).pathname.split('/').pop() ?? '';
  await creator.goto('/');
  await expect(
    creator.getByTestId('now-waiting').locator('[data-testid^="now-waiting-"]'),
  ).toHaveCount(5);
  const secondClaimRow = creator.getByTestId(`now-waiting-${secondClaimId}`);
  await expect(secondClaimRow).toContainText(`${MISSION} reached its`);
  await secondClaimRow.getByRole('link', { name: 'Answer' }).click();
  await expect(creator).toHaveURL(
    new RegExp(`${new URL(secondClaimUrl).pathname.replace('/r/', '/waiting/')}$`),
  );
  // The ways of answering, each with what it does; the mission has no end date to extend.
  await expect(creator.getByTestId('answer-reset-period')).toContainText(
    'the other permissions keep their count',
  );
  await expect(creator.getByTestId('answer-refuse')).toContainText(
    'everything else it may do keeps working',
  );
  await expect(creator.getByTestId('answer-extend-expiry')).toHaveCount(0);
  // A limit for good is the label's, set by its users on the account's rules page.
  await expect(creator.getByTestId('claim-change-limit')).toContainText(
    "changes the rights of the label on the account's rules page",
  );
  await creator.getByTestId('answer-reset-period').getByRole('radio').check();
  await creator.getByRole('button', { name: 'Reset the counter' }).click();
  await expect(creator).toHaveURL(/\/waiting\/[0-9a-f-]{36}\?decided=1$/);
  await expect(creator.getByTestId('claim-outcome')).toContainText('You reset the counter');
  await expect(creator.getByTestId('limit-answer')).toHaveCount(0);
  // The same key goes on; the claim left the home, the two requests for actions and the two
  // "reach this resource" of step 4 (P852, B) wait.
  expect(await listBranches()).toMatchObject({ outcome: 'allowed' });
  await creator.goto('/');
  await expect(creator.getByTestId(`now-waiting-${secondClaimId}`)).toHaveCount(0);
  await expect(
    creator.getByTestId('now-waiting').locator('[data-testid^="now-waiting-"]'),
  ).toHaveCount(4);
  await expect(creator.getByTestId('now-waiting')).not.toContainText(`${MISSION} reached its`);
  await creator.context().close();
});
