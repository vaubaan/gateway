/**
 * "Edit mission" in a browser (spec §3.2 "Editing a mission", §4.2, §7.4 bis; ADR
 * mission-editable-after-issuance). The executor holds the key of a mission on the
 * three branches of an account's repository; the creator opens the mission, edits it on
 * the creation screen prefilled with it — a new name, the default branch less through
 * "Change" on its card —, reads the bar and the list of changes with what each
 * means, saves, and the agent's next call, with the
 * same key, is refused on the branch that left the mission.
 *
 * Then the mission's History (spec §4.2 "History"): a second edit, three versions
 * newest first with what changed one click away; "Restore this version" on the first
 * brings it back at once, without a dialog, as version 4 — and the same key reads the
 * branch again.
 */
import { expect, test, type Page } from '@playwright/test';

import { connectAgent, type Agent } from './agent';
import { issueSmallMission, routeToInstance, signInAs } from './browser';
import { E2E_USER, mockBranchRef } from './instance';
import { pickResources } from './mission-pages';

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
  const issued = await issueSmallMission(request, 'Read the billing code');
  const executor = (agent = await connectAgent(issued.token));
  const readApp = () =>
    executor.call('github__get_file_contents', { owner: 'acme', repo: 'app', path: 'README.md' });
  expect(await readApp()).toMatchObject({ outcome: 'allowed' });

  await page.goto(`/auth/login?return_to=/missions/${issued.mission_id}`);
  await expect(page).toHaveURL(new RegExp(`/missions/${issued.mission_id}$`));
  await page.getByTestId('edit-mission').click();
  await expect(page).toHaveURL(new RegExp(`/missions/${issued.mission_id}/edit$`));

  // The creation screen, prefilled with the mission; the period is fixed.
  const name = page.getByLabel('Mission name');
  await expect(name).toHaveValue('Read the billing code');
  await expect(page.locator('#mission-period')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();

  await name.fill('Read the billing code, web only');
  await page.getByRole('button', { name: /^Change what GitHub .* holds/ }).click();
  // The default branch leaves: a read naming no branch reads it.
  await pickResources(
    page,
    { resources: [mockBranchRef('feature/billing'), mockBranchRef('release-1')] },
    'Apply',
  );
  // The bar says what changed, before anything is saved.
  await expect(page.getByTestId('summary')).toContainText('Name changed');
  await expect(page.getByTestId('summary')).toContainText('branches changed');
  // Saved at once, no confirmation: the mission page, with its "Saved" callout.
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page).toHaveURL(new RegExp(`/missions/${issued.mission_id}\\?edited=1$`));
  await expect(page.getByTestId('mission-edited')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Read the billing code, web only' }),
  ).toBeVisible();

  // Same key: the branch that left the mission is refused from the next call.
  const refused = await readApp();
  expect(refused).toMatchObject({ outcome: 'refused' });
  if (refused.outcome === 'refused') expect(refused.refusal.code).toBe('resource-not-in-mission');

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
  await expect(
    page.getByRole('heading', { name: 'Read the billing code', exact: true }),
  ).toBeVisible();
  // Same key: a rollback replaces no key, and the branch is the mission's again.
  expect(await readApp()).toMatchObject({ outcome: 'allowed' });

  // The mission's record says the change in words.
  await page.goto(`/activity/record?mission=${issued.mission_id}`);
  await expect(page.getByText('changed a mission').first()).toBeVisible();
  await context.close();
});
