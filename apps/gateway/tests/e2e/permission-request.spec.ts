/**
 * A permission an agent asks for, answered in a browser on the label model (spec §3.3 bis).
 * The request page shows the refused call, what no label of the mission gives and the
 * agent's words, with the answers above the arguments and no table of permissions. A yes
 * lets that exact call run once with the same key; neither the mission nor its labels change,
 * so a second send is refused again. For a lasting answer the page links to the mission's
 * edit, where the creator picks a label an owner gave the right. Until batch 5 the mission's
 * creator answers, not the account's validators. The rules of the request itself (who may
 * answer, deduplication by call, the daily cap, expiry) are
 * `tests/integration/missions/permissions.test.ts`.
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

const ARGS = {
  owner: 'acme',
  repo: 'app',
  branch: 'feature/billing',
  path: 'example.txt',
  message: 'Add example',
  content: 'example',
};

test('the creator approves a requested call once on one screen; the same key runs it once', async ({
  browser,
  request,
}) => {
  await signInAs(request, E2E_USER);
  const issued = await seedPermissionScenario(request, 'Approve a forgotten file');
  const executor = (agent = await connectAgent(issued.token));
  const refused = await executor.call('github__create_or_update_file', ARGS);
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
  await expect(page.getByTestId('permission-missing')).toContainText('so this call was refused');
  await expect(page.getByRole('heading', { name: 'The agent says' })).toBeVisible();
  await expect(page.getByText('The assigned task needs a new example file.')).toBeVisible();
  await expect(page.getByTestId('approval-arguments')).toContainText('feature/billing');
  // One screen: no table of permissions, and the answers come before the arguments.
  await expect(page.getByRole('table')).toHaveCount(0);
  const approve = page.getByRole('button', { name: 'Approve this call', exact: true });
  const answerTop = (await approve.boundingBox())?.y ?? Infinity;
  const argumentsTop = (await page.getByTestId('approval-arguments').boundingBox())?.y ?? 0;
  expect(answerTop).toBeLessThan(argumentsTop);
  await approve.click();
  await expect(page.getByTestId('request-decided')).toBeVisible();
  expect(await executor.call('github__create_or_update_file', ARGS)).toMatchObject({
    outcome: 'allowed',
  });
  const again = await executor.call('github__create_or_update_file', ARGS);
  expect(again).toMatchObject({ outcome: 'refused', refusal: { code: 'risk-not-accepted' } });
  await context.close();
});

test('for a lasting answer, an owner gives a label the right and the creator picks it from the request page; the same agent key is served', async ({
  browser,
  request,
}) => {
  await signInAs(request, E2E_USER);
  const issued = await seedPermissionScenario(request, 'Write a forgotten file');
  const executor = (agent = await connectAgent(issued.token));
  const args = ARGS;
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
  // Beside the answers for this one call, the way to a lasting one: pick a label.
  const note = page.getByTestId('permission-lasting');
  await expect(note).toContainText('pick the label that gives it');
  await expect(page.getByRole('button', { name: 'Refuse', exact: true })).toBeVisible();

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

  // The creator follows the request's link to the mission's edit and picks the label.
  await note.getByRole('link', { name: 'Edit mission' }).click();
  await expect(page).toHaveURL(new RegExp(`/missions/${issued.mission_id}/edit$`));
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
