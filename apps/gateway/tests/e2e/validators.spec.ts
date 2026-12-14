/**
 * "Who answers requests" in a browser (spec §3.6; intent "Choose who answers the requests on
 * my account"), against an ephemeral instance with a simulated IdP and a mocked GitHub.
 *
 * Emmy connected a GitHub account and shared it with Rosalind: both own it, so both answer
 * its requests. Emmy's mission at the developer trust levels gates writing a workflow file.
 *
 *   a gated call asks → Rosalind, a co-owner who did not create the mission, approves it →
 *   the identical replay runs → Emmy names Rosalind alone on the account page → the same
 *   call asks again → Emmy, narrowed out, reads one sentence and nothing of the request, and
 *   has nothing waiting → Rosalind refuses → Emmy reads who answered, and still nothing more.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

import { connectAgent, type Agent, type CallOutcome } from './agent';
import { routeToInstance, seedValidatorsScenario, signInAs, upstreamLog } from './browser';
import { E2E_VALIDATOR_COOWNER, E2E_VALIDATOR_OWNER, MOCK_GITHUB } from './instance';

const MISSION = 'Ship the billing pipeline';
const TOOL = 'github__create_or_update_file';
const SENTENCE = 'Only the validators of the account this request touches answer it.';
/** In the arguments, and never on a page of someone who does not answer the request. */
const MARKER = 'VALIDATORS-MARKER-7c21';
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

test('a co-owner answers a request of a mission she did not create; an owner narrowed out reads one sentence', async ({
  browser,
  request,
}) => {
  const seeded = await seedValidatorsScenario(request, MISSION);
  const executor = (agent = await connectAgent(seeded.token));
  const write = () => executor.call(TOOL, { ...WORKFLOW });
  const writes = async () =>
    (await upstreamLog(request)).calls.filter((call) => call.method === 'PUT').length;
  const writesBefore = await writes();

  // ── Rosalind, a co-owner, approves the first call ───────────────────────
  const firstUrl = approvalUrlOf(await write());
  await signInAs(request, E2E_VALIDATOR_COOWNER);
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

  // ── Emmy names Rosalind alone ───────────────────────────────────────────
  await signInAs(request, E2E_VALIDATOR_OWNER);
  const emmy = await freshPage(browser);
  await emmy.goto(`/auth/login?return_to=/accounts/${seeded.account_id}`);
  await expect(emmy).toHaveURL(new RegExp(`/accounts/${seeded.account_id}`));
  const section = emmy.getByTestId('account-validators');
  await expect(section).toContainText('Every owner receives and may answer');
  await expect(section.getByTestId('validator-choice')).toHaveCount(2);
  await section.getByLabel(E2E_VALIDATOR_OWNER.name).uncheck();
  await section.getByRole('button', { name: 'Save' }).click();
  await expect(emmy.getByTestId('account-validators')).toContainText(
    'Only the owners ticked receive and answer',
  );
  await expect(
    emmy.getByTestId('account-validators').getByLabel(E2E_VALIDATOR_OWNER.name),
  ).not.toBeChecked();
  await expect(
    emmy.getByTestId('account-validators').getByLabel(E2E_VALIDATOR_COOWNER.name),
  ).toBeChecked();

  // ── The same call asks again: Emmy is narrowed out ──────────────────────
  const secondUrl = approvalUrlOf(await write());
  expect(secondUrl).not.toBe(firstUrl);
  const refused = await emmy.goto(secondUrl);
  expect(refused?.status()).toBe(403);
  await expect(emmy.getByText(SENTENCE)).toBeVisible();
  const page = secondUrl.replace('/r/', '/waiting/');
  await emmy.goto(page);
  await expect(emmy.getByTestId('request-forbidden')).toContainText(SENTENCE);
  await expect(emmy.getByTestId('request-answered-by')).toHaveCount(0);
  for (const detail of [MARKER, TOOL, MISSION]) expect(await emmy.content()).not.toContain(detail);
  await emmy.goto('/waiting');
  await expect(emmy.getByTestId('waiting-empty')).toBeVisible();

  // ── Rosalind refuses; Emmy reads who answered, and nothing more ─────────
  await rosalind.goto(secondUrl);
  await expect(rosalind).toHaveURL(/\/waiting\/[0-9a-f-]{36}$/);
  await rosalind.getByRole('button', { name: 'Refuse' }).click();
  await expect(rosalind.getByTestId('request-state')).toHaveText('refused');
  await emmy.goto(page);
  await expect(emmy.getByTestId('request-answered-by')).toContainText(E2E_VALIDATOR_COOWNER.name);
  for (const detail of [MARKER, TOOL]) expect(await emmy.content()).not.toContain(detail);
  expect(await writes()).toBe(writesBefore + 1);
});
