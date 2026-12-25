/**
 * "Approve an action" in a browser, against an ephemeral instance with a
 * simulated IdP and a mocked GitHub (spec §7.7, §3.5, §4.1 `approval-required`,
 * §4.2 "Request inbox").
 *
 * The mission is composed from the GitHub plugin's macro-actions as they ship:
 * Administer at Careful gates writing a workflow file (row 3) `approval`, at
 * its base budget of 50; Propose at Trusting runs the branch write
 * freely, at three times its base budget of 50 (150). The
 * executor is an MCP client holding the mission token; its calls go over HTTP
 * on `/mcp`, through the real execution door.
 *
 *   the call is refused with the approval request's URL → someone else opens
 *   it (403, nothing) → the account's user reads the tool, the arguments in clear,
 *   the slices and the budget, and approves → the identical replay reaches the
 *   service → the same call again asks again → she refuses what is left. An
 *   approver has two answers: this one call, or no (ADR
 *   each-label-carries-its-rights-a-mission-picks-labels: "ask me first" is the label's,
 *   changed on the account, never opened from a request).
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

import { connectAgent, type Agent, type CallOutcome, type Refusal } from './agent';
import { issueDeveloperMission, routeToInstance, signInAs, upstreamLog } from './browser';
import { E2E_APPROVER_USER, E2E_OTHER_USER, MOCK_GITHUB, PUBLIC_URL } from './instance';
import { permissionRow } from './mission-pages';

const MISSION = 'Develop the app repository';
const TOOL = 'github__create_or_update_file';
const GATED = 'github.workflow-write-via-file';
/** The branch write of the developer levels. */
const UNGATED = 'github.branch-write';
/** In the arguments, and nowhere else once the request is decided. */
const MARKER = 'WORKFLOW-BODY-MARKER-3b9f';
const [OWNER, REPO] = MOCK_GITHUB.repository.split('/');
const WORKFLOW = {
  owner: OWNER,
  repo: REPO,
  branch: 'feature/billing',
  path: '.github/workflows/ci.yml',
  message: 'ci: add the pipeline',
  content: `name: ci\non: push\n# ${MARKER}\n`,
};
const REQUEST_URL = new RegExp(`^${PUBLIC_URL}/r/[0-9a-f-]{36}$`);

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

/** Opens "the fingerprint and what the call touches" of a request page, unless it is open already. */
async function showCallDetails(page: Page): Promise<void> {
  const fingerprint = page.getByTestId('approval-fingerprint');
  await page.waitForLoadState('networkidle');
  if (!(await fingerprint.isVisible())) {
    await page.getByRole('button', { name: /^Show the fingerprint/ }).click();
  }
  await expect(fingerprint).toBeVisible();
}

function approvalRequired(outcome: CallOutcome): Refusal {
  if (outcome.outcome !== 'refused') throw new Error('the gated call was allowed');
  expect(outcome.refusal.code).toBe('approval-required');
  return outcome.refusal;
}

let agent: Agent | null = null;

test.beforeEach(async ({ request }) => {
  // The scenario changes hands twice; it starts with nobody in particular.
  await signInAs(request, E2E_OTHER_USER);
});
test.afterEach(async () => {
  await agent?.close();
  agent = null;
});

test('a gated action of the developer trust levels: refused, approved by a user of its account only, replayed once', async ({
  browser,
  request,
}) => {
  const issued = await issueDeveloperMission(request, MISSION);
  const executor = (agent = await connectAgent(issued.token));
  const write = (args: Record<string, unknown> = WORKFLOW) => executor.call(TOOL, args);
  const workflowWrites = async () =>
    (await upstreamLog(request)).calls.filter((call) => call.method === 'PUT');
  const writesBefore = (await workflowWrites()).length;

  // ── The refusal ─────────────────────────────────────────────────────────
  const refusal = approvalRequired(await write());
  expect(refusal.risk_id).toBe(GATED);
  expect(refusal.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  const approvalUrl = String(refusal.request_url);
  expect(approvalUrl).toMatch(REQUEST_URL);
  expect(refusal.approval_valid_seconds).toBe(600);
  expect(Date.parse(String(refusal.expires_at))).toBeGreaterThan(Date.now());
  expect(refusal.hint).toContain(approvalUrl);
  expect(refusal.hint).toContain('exactly the same arguments');
  expect(JSON.stringify(refusal)).not.toContain(MARKER);
  // Nothing was executed and nothing is held: the service saw no write.
  expect(await workflowWrites()).toHaveLength(writesBefore);
  // A replay before the decision points to the same request.
  expect(approvalRequired(await write()).request_url).toBe(approvalUrl);

  // ── Someone else opens the forwarded URL ────────────────────────────────
  await signInAs(request, E2E_OTHER_USER);
  const bob = await freshPage(browser);
  await bob.goto('/auth/login?return_to=/missions');
  await expect(bob.getByText(E2E_OTHER_USER.email)).toBeVisible();
  const refused = await bob.goto(approvalUrl);
  expect(refused?.status()).toBe(403);
  await expect(
    bob.getByText('Only the users of the account this request touches answer it.'),
  ).toBeVisible();
  for (const detail of [MARKER, TOOL, MISSION, GATED, WORKFLOW.path]) {
    expect(await bob.content()).not.toContain(detail);
  }
  await bob.goto(approvalUrl.replace('/r/', '/waiting/'));
  await expect(
    bob.getByText('Only the users of the account this request touches answer it.'),
  ).toBeVisible();
  for (const detail of [MARKER, TOOL, MISSION]) expect(await bob.content()).not.toContain(detail);
  await bob.goto('/waiting');
  await expect(bob.getByTestId('waiting-empty')).toContainText('Nothing waits for you.');
  await bob.context().close();

  // ── The account's user opens it, not signed in yet ──────────────────────
  await signInAs(request, E2E_APPROVER_USER);
  const hedy = await freshPage(browser);
  await hedy.goto(approvalUrl);
  await expect(hedy).toHaveURL(/\/waiting\/[0-9a-f-]{36}$/);
  await expect(hedy.getByRole('heading', { name: 'Waiting for you', level: 1 })).toBeVisible();
  await expect(hedy.getByTestId('user-menu')).toContainText(E2E_APPROVER_USER.email);

  // Who asks and on which mission, then the call: the tool, the arguments in clear.
  const statement = hedy.getByTestId('request-statement');
  await expect(statement).toContainText(`on ${MISSION} wants to`);
  // The key is a name: the mission's first one, named after the person who created it.
  await expect(statement).toContainText(`using the key of ${E2E_APPROVER_USER.email}`);
  await expect(hedy.getByTestId('approval-tool')).toContainText(TOOL);
  const shown = hedy.getByTestId('approval-arguments');
  await expect(shown).toContainText(MARKER);
  await expect(shown).toContainText('.github/workflows/ci.yml');
  await expect(shown).toContainText('feature/billing');
  // The permission it needs, with its id as the protocol spells it, and what it asks.
  const needed = hedy.getByTestId('approval-gated-risks');
  await expect(needed).toContainText(GATED);
  await expect(hedy.getByTestId('approval-gate')).toHaveText('ask me first');
  await expect(needed.locator('[data-row]')).toHaveCount(1);
  // What is left of every permission the call counts against, once it has run: the
  // whole call is what waits, so the one that runs freely is listed too. The branch write's
  // limit is its SDK 6 default_limit, 50 a day (plugins/github/src/actions.yaml,
  // github.branch-write), ×3 at Trusting: 150. It was 1,500 in 5.x, from feature-branch-write's
  // base quota of 500 (risk-catalog.yaml at 093ec8128, macro-action propose).
  await expect(hedy.getByTestId(`approval-room-${GATED}`)).toContainText('49 of 50 left');
  await expect(hedy.getByTestId(`approval-room-${UNGATED}`)).toContainText('149 of 150 left');
  // The fingerprint and what the call touches are one click away.
  await showCallDetails(hedy);
  await expect(hedy.getByTestId('approval-fingerprint')).toHaveText(String(refusal.fingerprint));
  // SDK 6: the call's parts, each an action by its label on a resource by its name
  // (plugins/github/src/actions.yaml), never an action id.
  const touches = hedy.getByTestId('approval-touches');
  await expect(touches).toContainText(
    'Modify a GitHub Actions workflow (.github/workflows/*.yml) · ',
  );
  await expect(touches).toContainText('Write on a branch (a commit, a file, a merge into it) · ');
  await expect(touches).toContainText('feature/billing');
  await expect(touches).not.toContainText(GATED);
  // Their technical form, action · ref, one click away.
  await hedy.getByRole('button', { name: 'Show the technical form' }).click();
  await expect(hedy.getByTestId('approval-slices')).toContainText(
    `${GATED} · ${OWNER}/${REPO}:feature/billing`,
  );
  await expect(hedy.getByTestId('approval-slices')).toContainText(
    `${UNGATED} · ${OWNER}/${REPO}:feature/billing`,
  );
  const led = hedy.getByTestId('request-events');
  await expect(led).toContainText('was stopped on');
  await expect(led).toContainText(TOOL);
  await expect(led).toContainText('approval-required');
  // What the agent holds meanwhile: the refusal, with the link.
  await expect(hedy.getByTestId('agent-sees')).toContainText(approvalUrl);

  // Two answers; what each one does is said before the buttons.
  await expect(hedy.getByTestId('consequence-grant')).toContainText(
    'Valid 10 minutes, for exactly this call',
  );
  await expect(hedy.getByTestId('consequence-refuse')).toContainText('Nothing runs');
  await expect(hedy.getByTestId('consequence-open-gate')).toHaveCount(0);
  const answerOrder = await hedy.evaluate(() => {
    const said = document.querySelector('[data-testid="consequence-grant"]');
    const button = document.querySelector('[data-testid="action-grant"] button');
    return said && button
      ? Boolean(said.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING)
      : false;
  });
  expect(answerOrder).toBe(true);
  await snap(hedy, 'approval-creator-view');

  // The home shows it too, without the arguments; a yes is given on the request's page.
  await expect(hedy.getByTestId('open-request-count')).toHaveText('1');
  await hedy.goto('/');
  const waiting = hedy.getByTestId('now-waiting');
  await expect(waiting).toContainText(MISSION);
  // The head of the row is what the agent wants to do and on what — the plugin's words for
  // the tool, the resource the call resolved to — and the permission it needs comes after.
  // The resource by its name when the call was decided, its ref beside it in small type.
  await expect(waiting.getByTestId('call-headline')).toHaveText(
    'Write a file on a branch · feature/billing acme/app:feature/billing',
  );
  await expect(waiting).toContainText('needs “Modify a GitHub Actions workflow');
  await expect(waiting).toContainText(`An agent with the key of ${E2E_APPROVER_USER.email}, on`);
  await expect(waiting.getByRole('button', { name: /Approve/ })).toHaveCount(0);
  expect(await hedy.content()).not.toContain(MARKER);
  await snap(hedy, 'approval-on-now');

  // The inbox shows it without any forwarded URL: one list, the request open beside it.
  await hedy
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: /Waiting for you/ })
    .click();
  const inboxItem = hedy
    .getByTestId('waiting-list')
    .getByRole('link', { name: new RegExp(MISSION) });
  await expect(inboxItem).toHaveAttribute('aria-current', 'page');
  // The list never carries the arguments: they are in the open request only.
  expect(await hedy.getByTestId('waiting-list').innerHTML()).not.toContain(MARKER);
  await expect(hedy.getByTestId('approval-arguments')).toContainText(MARKER);
  await snap(hedy, 'approval-inbox');
  await inboxItem.click();
  await expect(hedy).toHaveURL(/\/waiting\/[0-9a-f-]{36}$/);
  await expect(hedy.getByTestId('request-statement')).toContainText(MISSION);

  // ── The grant ───────────────────────────────────────────────────────────
  await hedy.getByRole('button', { name: 'Approve this call' }).click();
  await expect(hedy.getByTestId('request-decided')).toBeVisible();
  await expect(hedy.getByTestId('request-state')).toHaveText('approved');
  await expect(hedy.getByRole('button', { name: 'Approve this call' })).toHaveCount(0);
  await expect(hedy.getByTestId('approval-outcome')).toContainText('Your yes is valid until');
  // Decided: the arguments are erased, only their fingerprint remains.
  await expect(hedy.getByTestId('approval-arguments-erased')).toBeVisible();
  await expect(hedy.getByTestId('approval-arguments')).toHaveCount(0);
  await showCallDetails(hedy);
  await expect(hedy.getByTestId('approval-fingerprint')).toHaveText(String(refusal.fingerprint));
  expect(await hedy.content()).not.toContain(MARKER);
  await expect(hedy.getByTestId('open-request-count')).toHaveCount(0);
  await snap(hedy, 'approval-granted');

  // ── The identical replay passes, once ───────────────────────────────────
  const replay = await write({ ...WORKFLOW });
  if (replay.outcome !== 'allowed') throw new Error(`refused: ${replay.refusal.code}`);
  const afterReplay = await workflowWrites();
  expect(afterReplay).toHaveLength(writesBefore + 1);
  expect(afterReplay.at(-1)?.url).toContain(`/repos/${OWNER}/${REPO}/contents/`);
  expect(afterReplay.at(-1)?.with_account_token).toBe(true);

  await hedy.reload();
  await expect(hedy.getByTestId('approval-outcome')).toContainText('The agent ran it on');
  // The approved action counted against both permissions it touches (150: see above).
  await expect(hedy.getByTestId(`approval-room-${GATED}`)).toContainText('49 of 50 left');
  await expect(hedy.getByTestId(`approval-room-${UNGATED}`)).toContainText('149 of 150 left');

  // The same call again: the approval was single-use, a new request is dropped.
  const second = approvalRequired(await write());
  expect(second.request_url).not.toBe(approvalUrl);
  expect(second.fingerprint).toBe(refusal.fingerprint);
  // One byte changed: another call, another fingerprint, another request.
  const changed = { ...WORKFLOW, content: `${WORKFLOW.content} ` };
  const third = approvalRequired(await write(changed));
  expect(third.fingerprint).not.toBe(refusal.fingerprint);
  expect(third.request_url).not.toBe(second.request_url);
  expect(await workflowWrites()).toHaveLength(writesBefore + 1);
  await hedy.reload();
  await expect(hedy.getByTestId('open-request-count')).toHaveText('2');

  // ── She refuses what is left: nothing more runs ─────────────────────────
  for (const left of [third, second]) {
    await hedy.goto(String(left.request_url));
    await expect(hedy).toHaveURL(/\/waiting\/[0-9a-f-]{36}$/);
    await hedy.getByRole('button', { name: 'Refuse' }).click();
    await expect(hedy.getByTestId('request-state')).toHaveText('refused');
    await expect(hedy.getByTestId('approval-outcome')).toContainText('Nothing ran');
    await expect(hedy.getByTestId('approval-arguments-erased')).toBeVisible();
  }
  await expect(hedy.getByTestId('open-request-count')).toHaveCount(0);
  // A refusal opens nothing: the same call asks again.
  approvalRequired(await write(changed));
  expect(await workflowWrites()).toHaveLength(writesBefore + 1);
  await snap(hedy, 'approval-refused');

  // ── The mission's activity reads "ask me first", and changes nothing ────
  await hedy.goto(`/missions/${issued.mission_id}/activity`);
  const sessionPermissions = hedy.getByTestId('session-permissions');
  await sessionPermissions.getByRole('button', { name: /^All \d+ permissions?/ }).click();
  // The risk is a right of the branch label the mission picks, "develop", which counted the
  // one approved write (it names a branch), and asks first. A workflow file sits on a branch:
  // root ("whole repository" on GitHub) does not carry it (each label decides its level).
  const groupOf = (word: string) =>
    sessionPermissions
      .locator('tbody')
      .filter({ has: hedy.locator('th[scope="rowgroup"]', { hasText: `· ${word}` }) });
  await expect(permissionRow(groupOf('develop'), GATED)).toContainText('ask me first');
  await expect(permissionRow(groupOf('develop'), GATED)).toContainText('1 / 50');
  await expect(groupOf('whole repository')).not.toHaveCount(0);
  await expect(permissionRow(groupOf('whole repository'), GATED)).toHaveCount(0);
  // Nobody changes "ask me first" from the activity: it is the label's, on the account.
  await expect(sessionPermissions.getByRole('switch')).toHaveCount(0);

  // ── The mission page: the label's gauge, with the use of the period ─────
  await hedy.goto(`/missions/${issued.mission_id}`);
  // The gauge of the label follows its right closest to its limit: the workflow writes.
  const develop = hedy.getByTestId('gauge-develop');
  await develop.getByRole('button').first().hover();
  const gatedLine = develop.locator(`[data-permission="${GATED}"]`);
  await expect(gatedLine).toContainText('1 / 50');
  await expect(gatedLine).toContainText('Asks first');
  await snap(hedy, 'mission-label-gauge');

  // ── What the audit keeps: the acts and the fingerprint, never the arguments ──
  await hedy.goto(`/activity/record?mission=${issued.mission_id}`);
  await expect(hedy.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible();
  // One line per call and per change, in words; the protocol's names are in a line's detail.
  const entries = hedy.getByTestId('audit-table').locator('tbody tr[data-row]');
  await expect(entries.filter({ hasText: 'approved a call' })).toHaveCount(1);
  await expect(entries.filter({ hasText: 'refused a request' })).toHaveCount(2);
  // The one call that used her yes says so on its line.
  await expect(entries.filter({ hasText: 'after a yes' })).toHaveCount(1);
  // A call that had to ask is not "refused" in red: it asked her.
  const asked = entries.filter({ hasText: 'asked you' });
  await expect(asked.first()).toContainText(TOOL);
  await asked.first().getByTestId('entry-detail-link').click();
  await expect(hedy.getByTestId('entry-detail')).toContainText('approval-required');
  expect(await hedy.content()).not.toContain(MARKER);
  await snap(hedy, 'approval-audit');

  // …and the activity of the mission, the permissions still unfolded (it remembered): the
  // label's right still asks first, nothing changed it.
  await hedy.goto(`/missions/${issued.mission_id}/activity`);
  await expect(permissionRow(groupOf('develop'), GATED)).toContainText('ask me first');
  await expect(permissionRow(groupOf('whole repository'), GATED)).toHaveCount(0);
  // The decisions are in the Record of the mission, without the arguments.
  await hedy.getByRole('link', { name: 'Full record', exact: true }).click();
  await expect(hedy).toHaveURL(new RegExp(`/activity/record\\?mission=${issued.mission_id}$`));
  const lines = hedy.getByTestId('audit-table').locator('tbody tr[data-row]');
  await expect(lines.filter({ hasText: 'approved a call' })).toHaveCount(1);
  await expect(lines.filter({ hasText: 'refused a request' })).toHaveCount(2);
  // The widest lines of a mission are on this one: the last column is on screen.
  const table = await hedy
    .getByTestId('audit-table')
    .locator('table')
    .evaluate((el) => ({ content: el.scrollWidth, box: (el.parentElement ?? el).clientWidth }));
  expect(table.content).toBeLessThanOrEqual(table.box);
  expect(await hedy.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);
  await snap(hedy, 'activity-record-events');
  expect(await hedy.content()).not.toContain(MARKER);
  await hedy.context().close();
});
