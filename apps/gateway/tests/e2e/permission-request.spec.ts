/**
 * One action for one call, answered in a browser (spec §3.3 bis): the request page says what
 * the agent wants and why, shows the refused call in clear, and a validator of the account
 * approves it. The identical replay runs once; the same call again asks again; the label is
 * unchanged. For good, an owner gives a label of the account the right and the creator picks
 * that label on the mission's edit: the same key is served at its next call. The edges of the
 * one-call yes (holder, fingerprint, concurrency, expiry, self resources, sealing) are
 * `tests/integration/requests/one-call-permission.test.ts`.
 */
import { expect, test } from '@playwright/test';

import { connectAgent, type Agent } from './agent';
import { routeToInstance, seedPermissionScenario, setAccountLabels, signInAs } from './browser';
import { labelTick } from './mission-pages';
import { E2E_USER } from './instance';

let agent: Agent | null = null;
test.afterEach(async () => {
  await agent?.close();
  agent = null;
});

test('an agent asks for one call; a validator approves it once; an owner then gives a label the right, the creator picks it, and the same agent key is served', async ({
  browser,
  request,
}) => {
  await signInAs(request, E2E_USER);
  const issued = await seedPermissionScenario(request, 'Write a forgotten file');
  const executor = (agent = await connectAgent(issued.token));
  const args = {
    owner: 'acme',
    repo: 'app',
    branch: 'feature/billing',
    path: 'example.txt',
    message: 'Add example',
    content: 'example',
  };
  const refused = await executor.call('github__create_or_update_file', args);
  if (refused.outcome !== 'refused') throw new Error('expected missing permission');
  expect(refused.refusal.code).toBe('risk-not-accepted');
  const asked = await executor.call('vaubaan__request_permission', {
    refusal_id: refused.refusal.refusal_id,
    reason: 'The assigned task needs a new example file.',
  });
  if (asked.outcome !== 'allowed') throw new Error('request refused');
  const response = JSON.parse(asked.text) as { request_url: string };
  const context = await browser.newContext();
  await routeToInstance(context);
  const page = await context.newPage();
  await page.goto('/auth/login?return_to=/missions');
  await page.goto(response.request_url);
  await expect(page.getByRole('heading', { name: 'The agent says' })).toBeVisible();
  await expect(page.getByText('The assigned task needs a new example file.')).toBeVisible();
  const risk = 'github.feature-branch-write';
  await expect(page.getByTestId('request-view')).toContainText(risk);
  // The refused call in clear, and what a yes does.
  await expect(page.getByTestId('approval-tool')).toContainText('github__create_or_update_file');
  await expect(page.getByTestId('approval-arguments')).toContainText('example.txt');
  await expect(page.getByTestId('permission-note')).toContainText(
    'A yes lets this one call run once, exactly as sent',
  );
  await page.getByRole('button', { name: 'Approve this call' }).click();
  await expect(page.getByTestId('request-state')).toHaveText('approved');
  await expect(page.getByTestId('approval-arguments-erased')).toBeVisible();

  // The identical replay runs once; the same call again asks again.
  expect(await executor.call('github__create_or_update_file', args)).toMatchObject({
    outcome: 'allowed',
  });
  const again = await executor.call('github__create_or_update_file', args);
  if (again.outcome !== 'refused') throw new Error('a one-call yes served twice');
  expect(again.refusal.code).toBe('risk-not-accepted');

  // An owner of the account puts the branch in a label of its own that may write there, before
  // the label every other branch is in (first match wins).
  await setAccountLabels(request, issued.account_id, {
    labels: {
      billing: { when: ['name feature/billing'], levels: { propose: 'autonomous' } },
      small: { when: ['name *'], levels: { read: 'careful' } },
    },
    account: { read: 'careful' },
  });
  // Still refused: the branch is now in a label the mission does not pick yet.
  const before = await executor.call('github__create_or_update_file', args);
  if (before.outcome !== 'refused')
    throw new Error('expected a refusal before the label is picked');
  expect(before.refusal.code).toBe('resource-not-in-mission');

  // The creator picks the label on the mission's edit.
  await page.goto(`/missions/${issued.mission_id}/edit`);
  const card = 'GitHub · Write a forgotten file';
  await expect(labelTick(page, card, 'billing')).not.toBeChecked();
  await labelTick(page, card, 'billing').check();
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/missions/${issued.mission_id}\\?edited=1$`));
  // The same key, at its next call.
  expect(await executor.call('github__create_or_update_file', args)).toMatchObject({
    outcome: 'allowed',
  });
  await context.close();
});
