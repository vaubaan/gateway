/**
 * One more label, answered in a browser (spec §3.3 bis; intent "Answer a request for one more
 * label"), against an ephemeral instance with a simulated IdP and a mocked GitHub.
 *
 * Emmy's GitHub account, Rosalind added as a user, is sorted into `feature` (feature/billing) and
 * `release` (release-1), each accepting reads; the validators are Rosalind alone. Emmy's
 * mission picks `feature`.
 *
 *   a read on release-1 is refused, with a reference → the agent asks with it → Emmy, the
 *   creator but narrowed out, reads one sentence and nothing of the request → Rosalind reads
 *   the label it would add and adds it → the same read is served, with the same key.
 *
 * The edges (the label read off the resource, "no label", self resources, exactly that label,
 * the creator's edit judgement, a refusal writing nothing) are
 * `tests/integration/requests/label-request.test.ts`.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

import { connectAgent, type Agent } from './agent';
import { routeToInstance, seedLabelRequestScenario, signInAs } from './browser';
import { E2E_VALIDATOR_ADDED, E2E_VALIDATOR_CREATOR, MOCK_GITHUB } from './instance';

const MISSION = 'Read the release notes';
const SENTENCE = 'Only the validators of the account this request touches answer it.';
const REASON = 'The release notes live on release-1 only.';
const [OWNER, REPO] = MOCK_GITHUB.repository.split('/');
const READ = { owner: OWNER, repo: REPO, path: 'README.md', ref: 'release-1' };

async function freshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  await routeToInstance(context);
  return context.newPage();
}

let agent: Agent | null = null;

test.afterEach(async () => {
  await agent?.close();
  agent = null;
});

test('an agent asks for one more label; the creator narrowed out cannot answer; another user adds it and the same key is served', async ({
  browser,
  request,
}) => {
  const seeded = await seedLabelRequestScenario(request, MISSION);
  const executor = (agent = await connectAgent(seeded.token));

  const refused = await executor.call('github__get_file_contents', READ);
  if (refused.outcome !== 'refused') throw new Error('the read on release-1 was allowed');
  expect(refused.refusal.code).toBe('resource-not-in-mission');
  expect(refused.refusal.label).toBe('release');
  const asked = await executor.call('vaubaan__request_permission', {
    refusal_id: refused.refusal.refusal_id,
    reason: REASON,
  });
  if (asked.outcome !== 'allowed') throw new Error('the request was refused');
  const { request_url: url } = JSON.parse(asked.text) as { request_url: string };

  // ── Emmy created the mission but is no validator: one sentence ──────────
  await signInAs(request, E2E_VALIDATOR_CREATOR);
  const emmy = await freshPage(browser);
  await emmy.goto('/auth/login?return_to=/missions');
  // The sign-in redirects land first: a visit racing them is not Emmy's yet.
  await expect(emmy).toHaveURL(/\/missions$/);
  const forbidden = await emmy.goto(url);
  expect(new URL(url).pathname).toMatch(/^\/r\//);
  expect(forbidden?.status()).toBe(403);
  await expect(emmy.getByRole('heading', { name: 'Not yours to answer' })).toBeVisible();
  await expect(emmy.getByText(SENTENCE)).toBeVisible();
  await expect(emmy.getByTestId('label-asked')).toHaveCount(0);
  await expect(emmy.getByRole('button', { name: /Add “release”/ })).toHaveCount(0);
  for (const detail of [REASON, 'release-1']) expect(await emmy.content()).not.toContain(detail);

  // ── Rosalind, a user, adds the label ────────────────────────────────────
  await signInAs(request, E2E_VALIDATOR_ADDED);
  const rosalind = await freshPage(browser);
  await rosalind.goto('/auth/login?return_to=/missions');
  await expect(rosalind).toHaveURL(/\/missions$/);
  await rosalind.goto(url);
  await expect(rosalind).toHaveURL(/\/waiting\/[0-9a-f-]{36}$/);
  await expect(rosalind.getByTestId('label-asked')).toContainText('release');
  await expect(rosalind.getByTestId('permission-reason')).toContainText(REASON);
  await expect(rosalind.getByTestId('approval-arguments')).toContainText('release-1');
  await expect(rosalind.getByTestId('label-note')).toContainText('A yes adds this label');
  await rosalind.getByRole('button', { name: 'Add “release” to the mission' }).click();
  await expect(rosalind.getByTestId('label-outcome')).toBeVisible();

  // ── The same read, the same key: served ─────────────────────────────────
  expect(await executor.call('github__get_file_contents', READ)).toMatchObject({
    outcome: 'allowed',
  });
});
