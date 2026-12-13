/**
 * Labels and "Never in the same mission" rules in a browser (intent
 * scope-a-mission-with-my-own-labels). Hedwige owns a GitHub account of her own on the
 * mocked GitHub (`labels-scenario`):
 *
 * - its page reads it in the service's words: "Branches", a Label column, a Missions
 *   count, one read-back line ending with "Change the rules"; a Label cell gives a label
 *   by hand;
 * - "+ New label" gives one by pattern, read back with today's matches before saving;
 * - a mission picks those labels on the account's card, each read with today's branches;
 * - a new rule that this mission breaks lists it and asks; written anyway, the account
 *   page reads it back;
 * - deleting a label the mission holds lists the mission first, then takes it out of it;
 * - a new connection lands on the connect flow's two steps, the labels then the rules,
 *   nothing set in advance and no counter of steps; the labels step offers the branches
 *   GitHub protects as a suggested label, added only on "Add".
 */
import { expect, test, type Page } from '@playwright/test';

import { passSecondFactor, routeToInstance, signInAs } from './browser';
import { controlUrl, E2E_LABELS_USER, MOCK_GITHUB, mockBranchRef } from './instance';
import { addAccount, cardOf, createMission, labelTick } from './mission-pages';

const ACCOUNT = 'hedwige-repos';
const SECOND = 'hedwige-second';

async function signIn(page: Page, request: Parameters<typeof signInAs>[0], landing: string) {
  await signInAs(request, E2E_LABELS_USER);
  await page.goto(`/auth/login?return_to=${encodeURIComponent(landing)}`);
  await passSecondFactor(page, request, E2E_LABELS_USER.email);
  await expect(page.getByTestId('user-menu')).toContainText(E2E_LABELS_USER.email);
}

// FIXME(Lot 6): fails until the account's labels page writes the account's sorting. That page
// ("+ New label", labelling by hand, "+ Add a rule", deleting a label) still writes
// `store.labels`, while a mission card reads `store.accountSorting`: the labels made here never
// reach the card, which shows "account" alone. "N missions hold…" on adding a rule and deleting
// a label reads `mission.holdings` too (`holdersOf`, `missionsNaming`), never a mission that
// picks labels. Lot 6 rewrites the page rules-first and removes this fixme.
test.fixme('label an account, pick a mission by label, keep two labels apart, connect in two steps', async ({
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

  // ── A mission by label: the account's card lists its labels ─────────────
  await page.goto('/missions/new');
  await page.getByLabel('Mission name').fill('Hedwige’s stable and dev');
  const card = `GitHub · ${ACCOUNT}`;
  await addAccount(page, card, { labels: ['stable', 'dev'] });
  // Each label reads its branches today, in the service's word; the owner's labels grant
  // nothing until an owner sets their rights.
  const stable = cardOf(page, card).getByTestId('label-stable');
  await expect(stable.getByTestId('label-resources')).toContainText('main');
  await expect(stable.getByTestId('label-resources')).not.toContainText('feature/billing');
  await expect(stable.getByTestId('label-resources')).toContainText(/branch/);
  await expect(stable.getByTestId('label-rights')).toContainText('grants nothing yet');
  const dev = cardOf(page, card).getByTestId('label-dev');
  await expect(dev.getByTestId('label-resources')).toContainText('feature/billing');
  await expect(labelTick(page, card, 'stable')).toBeChecked();
  await expect(labelTick(page, card, 'dev')).toBeChecked();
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

  // ── Deleting a label the mission holds: listed first, then taken out of it ─
  await page.goto(`/accounts/${accountId}/labels`);
  await page.getByTestId('label-dev').getByRole('button', { name: 'Remove dev' }).click();
  const held = page.getByTestId('label-held');
  await expect(held).toContainText('1 mission holds dev');
  await expect(held).toContainText('Hedwige’s stable and dev');
  // It still picks stable, which reaches main: the mission does not reach nothing.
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
