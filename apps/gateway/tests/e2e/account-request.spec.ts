/**
 * One more account, answered in a browser (spec §3.3 bis; intent "Answer a request for one
 * more account"), against an ephemeral instance with a simulated IdP and a mocked GitHub.
 *
 * Emmy's mission holds her first GitHub account; her second, Rosalind added as a user and
 * sorted into `release`, is not in it; Rosalind's own GitHub account Emmy cannot use.
 *
 *   the agent asks for one more `github` account and reads "request sent" → Rosalind finds
 *   it on her home, reads the one account it may add (never her own), picks `release` and
 *   adds it → the page says the account joined the mission.
 *
 * The edges (the agent's answer whatever exists, nobody reading a request that reaches no
 * account, who answers, the creator's edit judgement, a no, the cap) are
 * `tests/integration/requests/account-request.test.ts`.
 */
import { expect, test } from '@playwright/test';

import { connectAgent, type Agent } from './agent';
import { routeToInstance, seedAccountRequestScenario, signInAs } from './browser';
import { E2E_VALIDATOR_ADDED } from './instance';

const MISSION = 'Ship the release';
const REASON = 'The release branch lives on the second account.';

let agent: Agent | null = null;

test.afterEach(async () => {
  await agent?.close();
  agent = null;
});

test('an agent asks for one more account by service; another user picks its label and adds it', async ({
  browser,
  request,
}) => {
  const seeded = await seedAccountRequestScenario(request, MISSION);
  const executor = (agent = await connectAgent(seeded.token));
  const asked = await executor.call('vaubaan__request_account', {
    service: 'github',
    reason: REASON,
  });
  if (asked.outcome !== 'allowed') throw new Error('the request was refused');
  expect(JSON.parse(asked.text)).toMatchObject({ status: 'request sent' });
  expect(asked.text).not.toContain('request_id');

  await signInAs(request, E2E_VALIDATOR_ADDED);
  const context = await browser.newContext();
  await routeToInstance(context);
  const rosalind = await context.newPage();
  await rosalind.goto('/auth/login?return_to=/');
  await expect(rosalind).toHaveURL(/\/$/);
  const row = rosalind.locator('[data-testid^="now-waiting-"]', {
    hasText: 'Account requested: GitHub',
  });
  await row.getByRole('link', { name: 'Answer' }).click();
  await expect(rosalind).toHaveURL(/\/waiting\/[0-9a-f-]{36}$/);
  await expect(rosalind.getByTestId('account-asked')).toContainText('GitHub');
  await expect(rosalind.getByTestId('permission-reason')).toContainText(REASON);
  // The one account the request may add: Emmy's second, never Rosalind's own.
  const grant = rosalind.getByTestId('action-grant');
  await expect(grant).toHaveCount(1);
  await expect(grant).toHaveAttribute('data-account', `${MISSION} second`);
  await grant.getByTestId('account-label').selectOption({ label: 'release' });
  await grant.getByRole('button', { name: `Add ${MISSION} second to the mission` }).click();
  await expect(rosalind.getByTestId('account-outcome')).toContainText(`${MISSION} second`);
});
