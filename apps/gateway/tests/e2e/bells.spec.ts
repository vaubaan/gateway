/**
 * The bells of an account in a browser (spec §2.3, §3.6; intent "Choose which accounts ring my
 * bell"), against an ephemeral instance with a simulated IdP and a mocked GitHub.
 *
 * Emmy connected a GitHub account and added Rosalind as a user: both are its users, so both
 * answer its requests, and both bells are lit. Emmy's mission at the developer trust levels
 * gates writing a workflow file.
 *
 *   a gated call asks → Rosalind, a user who did not create the mission, approves it →
 *   the identical replay runs → Emmy turns her bell off on the account page → Rosalind's,
 *   the last one lit, offers no switch → the same call asks again → Emmy, her bell off,
 *   still finds it waiting and refuses it → nothing more ran.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

import { connectAgent, type Agent, type CallOutcome } from './agent';
import { routeToInstance, seedBellsScenario, signInAs, upstreamLog } from './browser';
import { E2E_BELL_ADDED, E2E_BELL_CREATOR, MOCK_GITHUB } from './instance';

const MISSION = 'Ship the billing pipeline';
const TOOL = 'github__create_or_update_file';
/** In the arguments, shown to every user of the account. */
const MARKER = 'BELLS-MARKER-7c21';
const [OWNER, REPO] = MOCK_GITHUB.repository.split('/');
const WORKFLOW = {
  owner: OWNER,
  repo: REPO,
  branch: 'feature/billing',
  path: '.github/workflows/billing.yml',
  message: 'ci: billing',
  content: `name: billing\non: push\n# ${MARKER}\n`,
};

async function freshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  await routeToInstance(context);
  return context.newPage();
}

function approvalUrlOf(outcome: CallOutcome): string {
  if (outcome.outcome !== 'refused') throw new Error('the gated call was allowed');
  expect(outcome.refusal.code).toBe('approval-required');
  return String(outcome.refusal.approval_url);
}

let agent: Agent | null = null;

test.afterEach(async () => {
  await agent?.close();
  agent = null;
});

test('any user answers a request, bell on or off; the last bell lit cannot be turned off', async ({
  browser,
  request,
}) => {
  const seeded = await seedBellsScenario(request, MISSION);
  const executor = (agent = await connectAgent(seeded.token));
  const write = () => executor.call(TOOL, { ...WORKFLOW });
  const writes = async () =>
    (await upstreamLog(request)).calls.filter((call) => call.method === 'PUT').length;
  const writesBefore = await writes();

  // ── Rosalind, a user, approves the first call ───────────────────────────
  const firstUrl = approvalUrlOf(await write());
  await signInAs(request, E2E_BELL_ADDED);
  const rosalind = await freshPage(browser);
  await rosalind.goto(firstUrl);
  await expect(rosalind).toHaveURL(/\/waiting\/[0-9a-f-]{36}$/);
  await expect(rosalind.getByTestId('request-statement')).toContainText(MISSION);
  await expect(rosalind.getByTestId('approval-arguments')).toContainText(MARKER);
  await rosalind.getByRole('button', { name: 'Approve this call' }).click();
  await expect(rosalind.getByTestId('request-state')).toHaveText('approved');

  const replay = await write();
  expect(replay.outcome).toBe('allowed');
  expect(await writes()).toBe(writesBefore + 1);

  // ── Emmy turns her bell off; Rosalind's is the last one lit ─────────────
  await signInAs(request, E2E_BELL_CREATOR);
  const emmy = await freshPage(browser);
  await emmy.goto(`/auth/login?return_to=/accounts/${seeded.account_id}`);
  await expect(emmy).toHaveURL(new RegExp(`/accounts/${seeded.account_id}`));
  const section = emmy.getByTestId('account-bells');
  await expect(section.getByTestId('bell-row')).toHaveCount(2);
  await section
    .getByTestId('bell-row')
    .filter({ hasText: E2E_BELL_CREATOR.name })
    .getByRole('button', { name: 'Turn my bell off' })
    .click();
  const rows = emmy.getByTestId('account-bells').getByTestId('bell-row');
  await expect(rows.filter({ hasText: E2E_BELL_CREATOR.name })).toHaveAttribute('data-bell', 'off');
  const hers = rows.filter({ hasText: E2E_BELL_ADDED.name });
  await expect(hers).toHaveAttribute('data-bell', 'on');
  await expect(hers.getByTestId('bell-switch')).toHaveCount(0);

  await rosalind.goto(`/accounts/${seeded.account_id}`);
  const own = rosalind
    .getByTestId('account-bells')
    .getByTestId('bell-row')
    .filter({ hasText: E2E_BELL_ADDED.name });
  await expect(own).toHaveAttribute('data-bell', 'on');
  await expect(own.getByTestId('bell-switch')).toHaveCount(0);

  // ── The same call asks again: Emmy, her bell off, still answers ────────
  const secondUrl = approvalUrlOf(await write());
  expect(secondUrl).not.toBe(firstUrl);
  await emmy.goto(secondUrl);
  await expect(emmy).toHaveURL(/\/waiting\/[0-9a-f-]{36}$/);
  await expect(emmy.getByTestId('approval-arguments')).toContainText(MARKER);
  await emmy.getByRole('button', { name: 'Refuse' }).click();
  await expect(emmy.getByTestId('request-state')).toHaveText('refused');
  expect(await writes()).toBe(writesBefore + 1);
});
