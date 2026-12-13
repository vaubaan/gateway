/**
 * A permission an agent asks for, answered in a browser on the label model: the request page
 * says what the agent wants and why, that rights are set on the account's labels, and links to
 * the mission's edit. An owner gives a label of the account the right; the creator follows the
 * link, picks that label, and the same key is served at its next call. Per-mission rights are
 * gone (ADR each-label-carries-its-rights-a-mission-picks-labels): the page adds no permission
 * to the mission any more; the request's validators come with batch 5. The rules of the
 * request itself (who may answer, deduplication, the daily cap) are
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

test('an agent asks for a permission; an owner gives a label the right, the creator picks it from the request page, and the same agent key is served', async ({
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
  // What answers it now: rights are the labels'; refuse, or edit the mission to pick a label.
  const note = page.getByTestId('permission-note');
  await expect(note).toContainText("Rights are set on the account's labels now.");
  await expect(page.getByRole('button', { name: 'Refuse permission request' })).toBeVisible();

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
