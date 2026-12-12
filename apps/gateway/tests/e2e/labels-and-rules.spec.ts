/**
 * Labels and "Never in the same mission" rules in a browser (intent
 * scope-a-mission-with-my-own-labels). Hedwige owns a GitHub account of her own on the
 * mocked GitHub (`labels-scenario`):
 *
 * - its page reads it in the service's words: "Branches", a Label column, a Missions
 *   count, one read-back line ending with "Change the rules"; a Label cell gives a label
 *   by hand;
 * - "+ New label" gives one by pattern, read back with today's matches before saving;
 * - a mission picks by label, now and later, its card reading what was ticked, then
 *   today's matches;
 * - a new rule that this mission breaks lists it and asks; written anyway, the picker
 *   greys what it excludes, with the rule in plain words;
 * - deleting a label the mission holds lists the mission first, then takes it out of it;
 * - a new connection lands on the connect flow's two steps, the labels then the rules,
 *   nothing set in advance and no counter of steps; the labels step offers the branches
 *   GitHub protects as a suggested label, added only on "Add".
 */
import { expect, test, type Page } from '@playwright/test';

import { passSecondFactor, routeToInstance, signInAs } from './browser';
import { controlUrl, E2E_LABELS_USER, MOCK_GITHUB, mockBranchRef } from './instance';
import { cardOf, createMission, pickTrustLevel, UNLABELLED_CHOICE } from './mission-pages';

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
  await expect(items.getByRole('heading', { name: /^Branches/ })).toBeVisible();
  await expect(items.getByRole('columnheader')).toContainText(['Branch', 'Label', 'Missions']);
  await expect(page.getByTestId('labels-read-back')).toHaveText(
    'no label of yours · no rule · Change the rules',
  );
  await expect(page.locator('main')).not.toContainText(/\bresources?\b|\bplane\b|environment/i);

  // A Label cell gives the branch a label by hand.
  await page.getByRole('link', { name: `Label ${mockBranchRef('main')}` }).click();
  const form = page.getByTestId('item-label-form');
  await form.getByLabel(/^Label/).fill('stable');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId(`label-cell-${mockBranchRef('main')}`)).toContainText('stable');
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
  await editor.getByRole('radio', { name: 'To every branch matching a pattern' }).check();
  await editor.getByLabel(/^Pattern/).fill('feature/*');
  await expect(editor.getByTestId('label-read-back')).toHaveText(
    'Reads: dev = feature/*: today feature/billing. A new branch matching it gets it.',
  );
  await editor.getByRole('button', { name: 'Save the label' }).click();
  await expect(page.getByTestId('label-dev')).toContainText('matching feature/*');
  await expect(page.getByTestId('labels-today')).toContainText('main → stable');
  await expect(page.getByTestId('labels-today')).toContainText('feature/billing → dev');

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
    // Titled in the service's word; the branches with no label of the owner ticked in
    // advance on the account's first card only, read without repeating the level's word,
    // counted today.
    await expect(step.getByRole('heading')).toHaveText('Which branches may the agent touch?');
    const unlabelled = step.getByRole('checkbox', { name: UNLABELLED_CHOICE });
    if (label === 'stable') await expect(unlabelled).toBeChecked();
    else await expect(unlabelled).not.toBeChecked();
    await expect(step.getByTestId('pick-labels')).toContainText(
      /Every unlabelled branch, now and later · \d+ today/,
    );
    await expect(step.getByTestId('pick-rules')).toContainText(
      'No rule on this account: any branches can go together',
    );
    await step
      .getByRole('checkbox', { name: new RegExp(`^Every ${label} branch, now and later`) })
      .check();
    await step.getByRole('button', { name: 'Add card' }).click();
    await pickTrustLevel(page, `GitHub · ${ACCOUNT} (${label})`, 'Read', 'Careful');
  }
  await expect(
    cardOf(page, `GitHub · ${ACCOUNT} (stable)`).getByTestId('card-resources'),
  ).toHaveText('every stable branch, now and later · today main');
  await createMission(page);

  // ── A rule this mission breaks: listed, asked, nothing changed silently ───
  await page.goto(`/accounts/${accountId}/labels`);
  await page.getByRole('button', { name: '+ Add a rule' }).click();
  const rule = page.getByTestId('rule-editor');
  await expect(rule).toContainText(
    'What a rule can name, as the plugin declares it: one of your branch labels.',
  );
  await rule.getByLabel('The first label').selectOption('stable');
  await rule.getByLabel('The second label').selectOption('dev');
  await expect(rule.getByTestId('rule-read-back')).toHaveText(
    'Reads: you cannot mix dev and stable. Today: feature/billing on one side, main on the other.',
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
    'dev = feature/* · stable = by hand · dev never with stable · Change the rules',
  );

  // The picker greys what the rule excludes, with the rule in plain words.
  await page.goto('/missions/new');
  await page.getByTestId('add-account').click();
  await page
    .getByTestId('account-picker')
    .getByRole('button', { name: new RegExp(`^GitHub · ${ACCOUNT}`) })
    .click();
  const step = page.getByTestId('resource-picker');
  await step.getByRole('checkbox', { name: /^Every stable branch, now and later/ }).check();
  await expect(
    step.locator(`input[data-ref="${mockBranchRef('feature/billing')}"]`),
  ).toBeDisabled();
  await expect(step.getByTestId('pick-items')).toContainText('you cannot mix dev and stable');
  await expect(step.getByTestId('pick-rules')).toHaveText(
    'Rule of this account: you cannot mix dev and stable · Change the rules',
  );
  await step.getByRole('button', { name: 'Back' }).click();
  await page.keyboard.press('Escape');

  // ── Deleting a label the mission holds: listed first, then taken out of it ─
  await page.goto(`/accounts/${accountId}/labels`);
  await page.getByTestId('label-dev').getByRole('button', { name: 'Remove dev' }).click();
  const held = page.getByTestId('label-held');
  await expect(held).toContainText('1 mission holds dev');
  await expect(held).toContainText('Hedwige’s stable and dev');
  // Its stable card still reaches main: the mission does not reach nothing.
  await expect(held).not.toContainText('then reaches nothing on this account');
  await expect(page.getByTestId('label-dev')).toHaveCount(1);
  await held.getByRole('button', { name: 'Delete it and take it out of them' }).click();
  await expect(page.getByTestId('label-dev')).toHaveCount(0);
  await expect(page.getByTestId('rule')).toHaveCount(0);

  // ── A new connection: the labels, then the rules ─────────────────────────
  await page.goto('/accounts/new/github');
  await page.getByLabel(/^Name/).fill(SECOND);
  await page.getByLabel(/Fine-grained personal access token/).fill(MOCK_GITHUB.token);
  await page.getByLabel(/^Repository/).fill(MOCK_GITHUB.repository);
  await page.getByRole('button', { name: 'Check and connect' }).click();
  await expect(page).toHaveURL(/\/accounts\/[0-9a-f-]{36}\/labels\?connect=labels/);
  await expect(
    page.getByRole('heading', { name: `Connect GitHub · ${SECOND}`, level: 1 }),
  ).toBeVisible();
  const labelsStep = page.getByTestId('connect-labels');
  await expect(labelsStep).toContainText('No label of yours yet.');
  await expect(page.locator('main')).not.toContainText(/\b\d+ of \d+\b/);
  // GitHub's branch protection, offered as a label: the branches it protects today,
  // nothing given until "Add".
  const protectedSuggestion = labelsStep.getByTestId('label-suggestion-protected');
  await expect(protectedSuggestion).toContainText('Today: main, release-1.');
  await expect(labelsStep.getByTestId('labels-today')).not.toContainText('protected');
  await protectedSuggestion.getByRole('button', { name: 'Add protected' }).click();
  await expect(labelsStep.getByTestId('label-suggestion-protected')).toHaveCount(0);
  await expect(labelsStep.getByTestId('labels-today')).toContainText(
    'main, release-1 → protected · feature/billing unlabelled',
  );
  await labelsStep.getByRole('link', { name: 'Next' }).click();
  const rulesStep = page.getByTestId('connect-rules');
  await expect(rulesStep).toContainText('No rule yet.');
  await expect(page.locator('main')).not.toContainText(/\b\d+ of \d+\b/);
  await rulesStep.getByRole('link', { name: 'Connect' }).click();
  await expect(page.getByRole('heading', { name: SECOND, level: 1 })).toBeVisible();
});
