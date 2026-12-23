/**
 * "Edit mission" in a browser (spec §3.2 "Editing a mission", §4.2, §7.4 bis; ADR
 * mission-editable-after-issuance). The user sorted an account's repository into two labels:
 * `main` (the default branch) and `branches` (every other one). The executor holds the key
 * of a mission picking both; the creator opens the mission, edits it on the creation screen
 * prefilled with it — a new name, the label `main` unticked on its card —, reads the bar
 * and the list of changes, saves, and the agent's next call, with the same key, is refused
 * on the branch that left the mission.
 *
 * Then the mission's History (spec §4.2 "History"): a second edit, three versions
 * newest first with what changed one click away; "Restore this version" on the first
 * brings it back at once, without a dialog, as version 4 — and the same key reads the
 * branch again.
 */
import { expect, test, type Page } from '@playwright/test';

import { connectAgent, type Agent } from './agent';
import { routeToInstance, seedOwnGithub, setAccountLabels, signInAs } from './browser';
import { E2E_USER } from './instance';
import { addAccount, createMission, labelTick, openCreatedMission } from './mission-pages';

let agent: Agent | null = null;

/** "Edit mission" → a new name → "Save changes", back on the mission page. */
async function rename(page: Page, missionId: string, name: string): Promise<void> {
  await page.getByTestId('edit-mission').click();
  await expect(page).toHaveURL(new RegExp(`/missions/${missionId}/edit$`));
  await page.getByLabel('Mission name').fill(name);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page).toHaveURL(new RegExp(`/missions/${missionId}\\?edited=1$`));
  await expect(page.getByRole('heading', { name })).toBeVisible();
}
test.afterEach(async () => {
  await agent?.close();
  agent = null;
});

test('the creator edits a running mission, the same key sees it at its next call; a restored version brings it back', async ({
  browser,
  request,
}) => {
  await signInAs(request, E2E_USER);
  const context = await browser.newContext();
  await routeToInstance(context);
  const page = await context.newPage();
  // The user sorts the account: the default branch alone in `main`, the others in
  // `branches`, both reading freely.
  const accountId = await seedOwnGithub(request, 'billing-org');
  await setAccountLabels(request, accountId, {
    labels: {
      main: { when: ['name main'], levels: { 'github.read-code': 'trusting' } },
      branches: { when: ['name *'], levels: { 'github.read-code': 'trusting' } },
    },
  });
  const card = 'GitHub · billing-org';
  await page.goto('/auth/login?return_to=/missions/new');
  // The sign-in redirects land first; the name is typed once the form answers clicks, so a
  // late render cannot wipe it (a wiped name left "Create mission" disabled until timeout).
  await expect(page).toHaveURL(/\/missions\/new$/);
  await addAccount(page, card);
  await page.getByLabel('Mission name').fill('Read the billing code');
  await expect(page.getByLabel('Mission name')).toHaveValue('Read the billing code');
  const token = await createMission(page);
  await openCreatedMission(page, 'Read the billing code');
  const missionId = page.url().split('/missions/')[1]?.split(/[?#]/)[0] ?? '';
  const issued = { mission_id: missionId, token };
  const executor = (agent = await connectAgent(issued.token));
  const readApp = () =>
    executor.call('github__get_file_contents', { owner: 'acme', repo: 'app', path: 'README.md' });
  expect(await readApp()).toMatchObject({ outcome: 'allowed' });

  await page.getByTestId('edit-mission').click();
  await expect(page).toHaveURL(new RegExp(`/missions/${issued.mission_id}/edit$`));

  // The creation screen, prefilled with the mission: both labels ticked.
  const name = page.getByLabel('Mission name');
  await expect(name).toHaveValue('Read the billing code');
  await expect(labelTick(page, card, 'main')).toBeChecked();
  await expect(labelTick(page, card, 'branches')).toBeChecked();
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();

  await name.fill('Read the billing code, web only');
  // The default branch leaves: a read naming no branch reads it.
  await labelTick(page, card, 'main').uncheck();
  // The bar says what changed, before anything is saved.
  await expect(page.getByTestId('summary')).toContainText('Name changed');
  await expect(page.getByTestId('summary')).toContainText(`${card}: main unticked`);
  // Saved at once, no confirmation: the mission page, with its "Saved" callout.
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page).toHaveURL(new RegExp(`/missions/${issued.mission_id}\\?edited=1$`));
  await expect(page.getByTestId('mission-edited')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Read the billing code, web only' }),
  ).toBeVisible();

  // Same key: the branch that left the mission is refused from the next call.
  const refused = await readApp();
  if (refused.outcome !== 'refused') throw new Error('the branch that left was still read');
  expect(refused.refusal.code).toBe('label-not-in-mission');
  const requestId = String(refused.refusal.request_id);
  const stateOfRequest = async () => {
    const answer = await executor.call('vaubaan__request', { request: requestId });
    if (answer.outcome !== 'allowed') throw new Error('vaubaan__request refused');
    return (JSON.parse(answer.text) as { state: string }).state;
  };
  expect(await stateOfRequest()).toBe('pending');

  // ── History: a second edit, three versions, newest first ───────────────
  await rename(page, issued.mission_id, 'Read the billing code, second edit');
  const history = page.getByTestId('mission-history');
  await expect(history.locator('li[data-testid^="mission-version-"]')).toHaveCount(3);
  const v3 = page.getByTestId('mission-version-3');
  await expect(v3).toContainText('Version 3 · Edited');
  await expect(v3).toContainText('Current');
  await expect(page.getByTestId('mission-version-2')).toContainText('Version 2 · Edited');
  await expect(page.getByTestId('mission-version-1')).toContainText('Version 1 · Created');
  // What changed, one click away.
  await v3.getByRole('button', { name: 'What changed' }).click();
  await expect(v3).toContainText(
    'Renamed from “Read the billing code, web only” to “Read the billing code, second edit”',
  );

  // Restored at once, no dialog: the callout, then version 4 restored from version 1.
  await page.getByTestId('restore-version-1').click();
  await expect(page.getByTestId('mission-restored')).toContainText(
    'Version 1 is the configuration again, as version 4.',
  );
  const v4 = page.getByTestId('mission-version-4');
  await expect(v4).toContainText('Version 4 · Restored from version 1');
  await expect(v4).toContainText('Current');
  await expect(history.locator('li[data-testid^="mission-version-"]')).toHaveCount(4);
  // Its first name again. The refused read raised a request to reach `main`; the restore puts
  // `main` back, and no edit closes a "reach this resource" (P852, option A): it still waits,
  // and its answerer will read "already reached by this mission".
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Read the billing code');
  await expect(page.getByTestId('mission-state')).toHaveText('Waiting for you');
  expect(await stateOfRequest()).toBe('pending');
  // Same key: a rollback replaces no key, and the branch is the mission's again.
  expect(await readApp()).toMatchObject({ outcome: 'allowed' });
  // Served, and still nobody answered it: the request waits for a person.
  expect(await stateOfRequest()).toBe('pending');

  // The mission's record says the change in words.
  await page.goto(`/activity/record?mission=${issued.mission_id}`);
  await expect(page.getByText('changed a mission').first()).toBeVisible();
  await context.close();
});
