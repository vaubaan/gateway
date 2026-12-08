/**
 * Labels and "Never in the same mission" rules in a browser (intent
 * scope-a-mission-with-my-own-labels). Hedwige owns a GitHub account of her own on the
 * mocked GitHub (`labels-scenario`):
 *
 * - its page reads it in the service's words: "Repositories", a Label column, a Missions
 *   count, one read-back line ending with "Change the rules"; a Label cell gives a label
 *   by hand;
 * - "+ New label" gives one by pattern, read back with today's matches before saving;
 * - a mission picks by label, now and later, its card reading what was ticked, then
 *   today's matches;
 * - a new rule that this mission breaks lists it and asks; written anyway, the picker
 *   greys what it excludes, with the rule in plain words;
 * - a new connection lands on the connect flow's two steps, the labels then the rules,
 *   nothing set in advance and no counter of steps.
 */
import { expect, test, type Page } from '@playwright/test';

import { passSecondFactor, routeToInstance, signInAs } from './browser';
import { controlUrl, E2E_LABELS_USER, MOCK_GITHUB } from './instance';
import { cardOf, createMission, pickTrustLevel } from './mission-pages';

const ACCOUNT = 'hedwige-repos';
const SECOND = 'hedwige-second';

async function signIn(page: Page, request: Parameters<typeof signInAs>[0], landing: string) {
  await signInAs(request, E2E_LABELS_USER);
  await page.goto(`/auth/login?return_to=${encodeURIComponent(landing)}`);
  await passSecondFactor(page, request, E2E_LABELS_USER.email);
  await expect(page.getByTestId('user-menu')).toContainText(E2E_LABELS_USER.email);
}

test('label an account, pick a mission by label, keep two labels apart, connect in two steps', async ({
  page,
  context,
  request,
}) => {
  await routeToInstance(context);
  const seeded = await request.post(controlUrl('/labels-scenario'), { data: { name: ACCOUNT } });
  expect(seeded.ok()).toBe(true);
  const { account_id: accountId } = (await seeded.json()) as { account_id: string };
  await signIn(page, request, `/accounts/${accountId}`);

  // ── The account page, in the service's words ─────────────────────────────
  const items = page.getByTestId('account-items');
  await expect(items.getByRole('heading', { name: /^Repositories/ })).toBeVisible();
  await expect(items.getByRole('columnheader')).toContainText(['Repository', 'Label', 'Missions']);
  await expect(page.getByTestId('labels-read-back')).toHaveText(
    'no label of yours · no rule · Change the rules',
  );
  await expect(page.locator('main')).not.toContainText(/\bresources?\b|\bplane\b|environment/i);

  // A Label cell gives the repository a label by hand.
  await page.getByRole('link', { name: 'Label acme/app' }).click();
  const form = page.getByTestId('item-label-form');
  await form.getByLabel(/^Label/).fill('stable');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('label-cell-acme/app')).toContainText('stable');
  await expect(page.getByTestId('labels-read-back')).toHaveText(
    'stable = by hand · no rule · Change the rules',
  );

  // ── "+ New label", by pattern, read back before it is saved ───────────────
  await page.getByRole('link', { name: 'Change the rules' }).click();
  await expect(page.getByRole('heading', { name: 'Labels and rules', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: '+ New label' }).click();
  const editor = page.getByTestId('label-editor');
  await editor.getByLabel(/^Name/).fill('dev');
  // Nothing is chosen in advance: the way it is given is the person's.
  await expect(editor.getByRole('radio')).toHaveCount(2);
  for (const radio of await editor.getByRole('radio').all()) await expect(radio).not.toBeChecked();
  await editor.getByRole('radio', { name: 'To every repository matching a pattern' }).check();
  await editor.getByLabel(/^Pattern/).fill('acme/d*');
  await expect(editor.getByTestId('label-read-back')).toHaveText(
    'Reads: dev = acme/d*: today acme/docs. A new repository matching it gets it.',
  );
  await editor.getByRole('button', { name: 'Save the label' }).click();
  await expect(page.getByTestId('label-dev')).toContainText('matching acme/d*');
  await expect(page.getByTestId('labels-today')).toContainText('acme/app → stable');
  await expect(page.getByTestId('labels-today')).toContainText('acme/docs → dev');

  // ── A mission by label, now and later ────────────────────────────────────
  await page.goto('/missions/new');
  await page.getByLabel('Mission name').fill('Hedwige’s stable and dev');
  for (const label of ['stable', 'dev']) {
    await page.getByTestId('add-account').click();
    await page
      .getByTestId('account-picker')
      .getByRole('button', { name: new RegExp(`^GitHub · ${ACCOUNT}`) })
      .click();
    const step = page.getByTestId('resource-picker');
    // Titled in the service's word; nothing ticked in advance.
    await expect(step.getByRole('heading')).toHaveText('Which repositories may the agent touch?');
    await expect(step.getByRole('checkbox', { checked: true })).toHaveCount(0);
    await expect(step.getByTestId('pick-rules')).toContainText(
      'No rule on this account: any repositories can go together',
    );
    await step
      .getByRole('checkbox', { name: new RegExp(`^Every ${label} repository, now and later`) })
      .check();
    await step.getByRole('button', { name: 'Add card' }).click();
    await pickTrustLevel(page, `GitHub · ${ACCOUNT} (${label})`, 'Read', 'Careful');
  }
  await expect(
    cardOf(page, `GitHub · ${ACCOUNT} (stable)`).getByTestId('card-resources'),
  ).toHaveText('every stable repository, now and later · today acme/app');
  await createMission(page);

  // ── A rule this mission breaks: listed, asked, nothing changed silently ───
  await page.goto(`/accounts/${accountId}/labels`);
  await page.getByRole('button', { name: '+ Add a rule' }).click();
  const rule = page.getByTestId('rule-editor');
  await expect(rule).toContainText(
    'What a rule can name, as the plugin declares it: one of your repository labels.',
  );
  await rule.getByLabel('The first label').selectOption('stable');
  await rule.getByLabel('The second label').selectOption('dev');
  await expect(rule.getByTestId('rule-read-back')).toHaveText(
    'Reads: you cannot mix dev and stable. Today: acme/docs on one side, acme/app on the other.',
  );
  await rule.getByRole('button', { name: 'Add the rule' }).click();
  await expect(rule.getByTestId('rule-breaks')).toContainText('1 mission holds both today');
  await expect(rule.getByTestId('rule-breaks')).toContainText('Hedwige’s stable and dev');
  await expect(page.getByTestId('rule')).toHaveCount(0);
  await rule.getByRole('button', { name: 'Add the rule anyway' }).click();
  await expect(page.getByTestId('rule')).toContainText('dev never with stable');

  // The account page reads it back.
  await page.goto(`/accounts/${accountId}`);
  await expect(page.getByTestId('labels-read-back')).toHaveText(
    'dev = acme/d* · stable = by hand · dev never with stable · Change the rules',
  );

  // The picker greys what the rule excludes, with the rule in plain words.
  await page.goto('/missions/new');
  await page.getByTestId('add-account').click();
  await page
    .getByTestId('account-picker')
    .getByRole('button', { name: new RegExp(`^GitHub · ${ACCOUNT}`) })
    .click();
  const step = page.getByTestId('resource-picker');
  await step.getByRole('checkbox', { name: /^Every stable repository, now and later/ }).check();
  await expect(step.locator('input[data-ref="acme/docs"]')).toBeDisabled();
  await expect(step.getByTestId('pick-items')).toContainText('you cannot mix dev and stable');
  await expect(step.getByTestId('pick-rules')).toHaveText(
    'Rule of this account: you cannot mix dev and stable · Change the rules',
  );
  await step.getByRole('button', { name: 'Back' }).click();
  await page.keyboard.press('Escape');

  // ── A new connection: the labels, then the rules ─────────────────────────
  await page.goto('/accounts/new/github');
  await page.getByLabel(/^Name/).fill(SECOND);
  await page.getByLabel(/Fine-grained personal access token/).fill(MOCK_GITHUB.token);
  await page.getByLabel(/^Repository/).fill(MOCK_GITHUB.repositories[0]);
  await page.getByRole('button', { name: 'Check and connect' }).click();
  await expect(page).toHaveURL(/\/accounts\/[0-9a-f-]{36}\/labels\?connect=labels/);
  await expect(
    page.getByRole('heading', { name: `Connect GitHub · ${SECOND}`, level: 1 }),
  ).toBeVisible();
  const labelsStep = page.getByTestId('connect-labels');
  await expect(labelsStep).toContainText('No label of yours yet.');
  await expect(page.locator('main')).not.toContainText(/\b\d+ of \d+\b/);
  await labelsStep.getByRole('link', { name: 'Next' }).click();
  const rulesStep = page.getByTestId('connect-rules');
  await expect(rulesStep).toContainText('No rule yet.');
  await expect(page.locator('main')).not.toContainText(/\b\d+ of \d+\b/);
  await rulesStep.getByRole('link', { name: 'Connect' }).click();
  await expect(page.getByRole('heading', { name: SECOND, level: 1 })).toBeVisible();
});
