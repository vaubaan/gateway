/**
 * An account's rules edited in place in a browser (risk model §4.7, "A label edited in
 * place"; intent "Sort what my account holds into labels"). Hedwige owns a GitHub account on
 * the mocked GitHub (`labels-scenario`: main, feature/billing, release-1), sorted by one rule,
 * `main` → stable, whose label accepts reads; her mission picks stable.
 *
 * - the account page opens on its labels: one row per label in the order of its rules, the
 *   rule with what it catches (never a number), what each holds and the missions picking it;
 * - she widens the rule in place: the preview names feature/billing moving into stable and the
 *   mission it reaches; saved, the mission still picks stable and its agent reads that branch;
 * - she narrows it: the preview names main leaving stable; saved, the agent's next read on main
 *   is refused;
 * - she renames stable: nothing moves, the mission keeps its pick under the new name, and the
 *   agent still reads feature/billing;
 * - the list of branches puts each in its label;
 * - a new connection lands on the same page, on its plugin's presets: picking one shows what
 *   each rule catches before saving, the rules are ordinary ones after, the labels closed;
 * - a rule added to a label catches what was in no label; a branch is put in a label by hand,
 *   found by name (an exact rule on top); a rule moved down by keyboard and one dragged change
 *   where a branch is, the preview names the move, and the agent's next call follows;
 * - a catch-all label the migration named "unlabelled" offers a name made from what it holds;
 *   opening the page writes nothing, the owner saves it, and the mission keeps its pick;
 * - on a Gmail mailbox, the correspondent labels (which qualify permissions, never a rule) are
 *   saved in the account page's Correspondents section; one a mission's permission line names
 *   keeps its name, its pattern still changes.
 *
 * The edges (a stale revision, a foreign label id, a picked label deleted, who is an owner) are
 * `tests/integration/accounts/sorting-route.test.ts`.
 */
import { expect, test, type Page } from '@playwright/test';

import { connectAgent, type Agent } from './agent';
import { passSecondFactor, routeToInstance, setAccountLabels, signInAs } from './browser';
import { controlUrl, E2E_LABELS_USER, MOCK_GITHUB, mockBranchRef } from './instance';
import { addAccount, createMission } from './mission-pages';

const ACCOUNT = 'hedwige-repos';
const SECOND = 'hedwige-second';
const MISSION = 'Hedwige’s stable branches';
const [OWNER, REPO] = MOCK_GITHUB.repository.split('/');
const readOn = (ref: string) => ({ owner: OWNER, repo: REPO, path: 'README.md', ref });

async function signIn(page: Page, request: Parameters<typeof signInAs>[0], landing: string) {
  await signInAs(request, E2E_LABELS_USER);
  await page.goto(`/auth/login?return_to=${encodeURIComponent(landing)}`);
  await passSecondFactor(page, request, E2E_LABELS_USER.email);
  await expect(page.getByTestId('user-menu')).toContainText(E2E_LABELS_USER.email);
}

/** A label's row in the labels table of the account page. */
function rowOf(page: Page, label: string) {
  return page.getByTestId('account-labels').locator(`[data-testid="label"][data-label="${label}"]`);
}

/** Opens a label's name and rules in place, under its row. */
async function editLabel(page: Page, label: string) {
  const row = rowOf(page, label);
  await row.getByTestId('label-edit').click();
  return row.getByTestId('label-editor');
}

/** The rules in the order they are checked, read in "Reorder rules" (opened if it is not). */
async function openReorder(page: Page) {
  if (!(await page.getByTestId('rules').isVisible()))
    await page.getByTestId('reorder-rules').click();
  await expect(page.getByTestId('rules')).toBeVisible();
}

function reorderRules(page: Page) {
  return page.getByTestId('rules').getByTestId('reorder-rule');
}

/** Waits for the preview, checks it, saves, and waits for the saved page. */
async function previewAndSave(page: Page, expected: { moves: readonly string[]; reaches: RegExp }) {
  const changes = page.getByTestId('sorting-changes');
  for (const move of expected.moves) {
    await expect(changes.getByTestId('sorting-moves')).toContainText(move);
  }
  if (expected.moves.length === 0)
    await expect(changes).toContainText('No resource changes label.');
  await expect(changes.getByTestId('sorting-reaches')).toHaveText(expected.reaches);
  // No "missions will break" warning: an edit in place keeps the label.
  await expect(changes).not.toContainText(/break/i);
  await changes.getByTestId('save-sorting').click();
  await expect(changes).toContainText('Saved: it applies from the next call.');
}

let agent: Agent | null = null;

test.afterEach(async () => {
  await agent?.close();
  agent = null;
});

test('edit a rule in place: the preview says what moves, the mission keeps its label, the agent follows', async ({
  page,
  context,
  request,
}) => {
  await routeToInstance(context);
  const seeded = await request.post(controlUrl('/labels-scenario'), { data: { name: ACCOUNT } });
  expect(seeded.ok()).toBe(true);
  const { account_id: accountId } = (await seeded.json()) as { account_id: string };
  await setAccountLabels(request, accountId, {
    labels: { stable: { when: ['name main'], levels: { read: 'autonomous' } } },
    account: { read: 'autonomous' },
  });
  await signIn(page, request, `/accounts/${accountId}`);

  // ── Labels first: one row per label, its rule, what it holds; "no label" under them ──
  await expect(
    page.getByRole('heading', { name: 'Labels and the rules that fill them', level: 2 }),
  ).toBeVisible();
  await expect(page.getByTestId('no-label-count')).toContainText(
    '2 branches in no label: no agent can touch them.',
  );
  const first = rowOf(page, 'stable');
  await expect(first.getByTestId('rule-sentence')).toHaveText('name matches main');
  await expect(first.getByTestId('rule-catches')).toHaveText('new ones: go in at once · catches 1');
  await expect(first.getByTestId('label-holds')).toHaveText('main');

  // ── A mission picks stable; its agent reads main, not feature/billing ──────
  await page.goto('/missions/new');
  await page.getByLabel('Mission name').fill(MISSION);
  await addAccount(page, `GitHub · ${ACCOUNT}`, { labels: ['stable'] });
  const executor = (agent = await connectAgent(await createMission(page)));
  expect(await executor.call('github__get_file_contents', readOn('main'))).toMatchObject({
    outcome: 'allowed',
  });
  expect(await executor.call('github__get_file_contents', readOn('feature/billing'))).toMatchObject(
    { outcome: 'refused' },
  );

  // ── Widened in place: feature/billing moves in, the agent reads it ─────────
  await page.goto(`/accounts/${accountId}`);
  let form = await editLabel(page, 'stable');
  await form.getByRole('button', { name: '+ Add a condition' }).click();
  await form.getByTestId('rule-glob').nth(1).fill('feature/*');
  await expect(rowOf(page, 'stable').getByTestId('rule-sentence')).toHaveText(
    'name matches main or name matches feature/*',
  );
  await previewAndSave(page, {
    moves: ['feature/billing moves into stable'],
    reaches: new RegExp(`reaches the mission ${MISSION}`),
  });
  await expect(rowOf(page, 'stable').getByTestId('label-missions')).toHaveText(MISSION);
  expect(await executor.call('github__get_file_contents', readOn('feature/billing'))).toMatchObject(
    { outcome: 'allowed' },
  );

  // ── Narrowed in place: main leaves stable, the agent's next read is refused ─
  form = await editLabel(page, 'stable');
  await form.getByTestId('rule-condition').first().getByRole('button', { name: 'Remove' }).click();
  await previewAndSave(page, {
    moves: ['main leaves stable for no label'],
    reaches: new RegExp(`reaches the mission ${MISSION}`),
  });
  expect(await executor.call('github__get_file_contents', readOn('main'))).toMatchObject({
    outcome: 'refused',
  });

  // ── Renamed in place: nothing moves, the mission keeps its pick ───────────
  form = await editLabel(page, 'stable');
  await form.getByTestId('label-name').fill('steady');
  await previewAndSave(page, { moves: [], reaches: /No mission picks a label this changes\./ });
  const steady = rowOf(page, 'steady');
  await expect(steady.getByTestId('label-missions')).toHaveText(MISSION);
  await expect(steady.getByTestId('rule-sentence')).toHaveText('name matches feature/*');
  expect(await executor.call('github__get_file_contents', readOn('feature/billing'))).toMatchObject(
    { outcome: 'allowed' },
  );

  // ── The list of branches puts each in its label, with no rule number ──────
  await page.goto(`/accounts/${accountId}`);
  await expect(page.getByTestId('no-label-count')).toContainText(
    '2 branches in no label: no agent can touch them.',
  );
  const cell = page.getByTestId(`label-cell-${mockBranchRef('feature/billing')}`);
  await expect(cell).toHaveText('steady');

  // ── A new connection lands on the same editor, ending on "Connect" ────────
  await page.goto('/accounts/new/github');
  await page.getByLabel(/^Name/).fill(SECOND);
  await page.getByLabel(/Fine-grained personal access token/).fill(MOCK_GITHUB.token);
  await page.getByLabel(/^Repository/).fill(MOCK_GITHUB.repository);
  await page.getByRole('button', { name: 'Check and connect' }).click();
  await expect(page).toHaveURL(/\/accounts\/[0-9a-f-]{36}\?connect=labels/);
  await expect(page.getByRole('heading', { name: SECOND, level: 1 })).toBeVisible();
  const step = page.getByTestId('sorting-editor');
  await expect(step.getByTestId('no-label-count')).toContainText(
    '3 branches in no label: no agent can touch them.',
  );
  await expect(step.getByTestId('no-rule-yet')).toContainText('No rule yet');
  // An account with no rule opens on its plugin's presets, none picked. Picking one fills the
  // rules and their labels, and the server reads back what each catches before anything is
  // saved; the labels it creates start closed.
  const presets = step.getByTestId('presets');
  await expect(presets.getByTestId('preset-none')).toBeChecked();
  await presets.getByTestId('preset-main-and-releases').check();
  await expect(step.getByTestId('rule-sentence')).toHaveText([
    'name matches main or name matches release/*',
    'name matches *',
  ]);
  await expect(step.getByTestId('rule-catches')).toHaveText([
    'new ones: go in at once · catches 1',
    'new ones: go in at once · catches 2',
  ]);
  await expect(step.getByTestId('sorting-moves')).toContainText('main moves into prod');
  await step.getByTestId('save-sorting').click();
  await expect(step.getByTestId('sorting-changes')).toContainText('Saved');
  // Ordinary rules now, edited in place; the presets are no longer offered.
  await expect(step.getByTestId('rule')).toHaveCount(2);
  await expect(step.getByTestId('presets')).toHaveCount(0);
  await expect(step.getByTestId('no-label-count')).toHaveText(
    'Every one of the branches is in a label.',
  );
  await expect(step.getByTestId('label-rights-prod').getByTestId('rights-summary')).toHaveText(
    'grants nothing yet',
  );
  await page.getByTestId('connect-labels').getByRole('link', { name: 'Connect' }).click();
  await expect(page.getByRole('heading', { name: SECOND, level: 1 })).toBeVisible();
});

test('no label gets its rule, a branch is put by hand, rules are reordered: the next call follows', async ({
  page,
  context,
  request,
}) => {
  await routeToInstance(context);
  const seeded = await request.post(controlUrl('/labels-scenario'), {
    data: { name: 'hedwige-sorted' },
  });
  expect(seeded.ok()).toBe(true);
  const { account_id: accountId } = (await seeded.json()) as { account_id: string };
  await setAccountLabels(request, accountId, {
    labels: {
      stable: { when: ['name main'], levels: { read: 'autonomous' } },
      wip: { when: ['name feature/*'], levels: { read: 'autonomous' } },
    },
    account: { read: 'autonomous' },
  });
  await signIn(page, request, '/missions/new');
  const mission = 'Hedwige’s work in progress';
  await page.getByLabel('Mission name').fill(mission);
  await addAccount(page, 'GitHub · hedwige-sorted', { labels: ['wip'] });
  const executor = (agent = await connectAgent(await createMission(page)));
  expect(await executor.call('github__get_file_contents', readOn('feature/billing'))).toMatchObject(
    { outcome: 'allowed' },
  );

  // ── A rule added to stable catches what was in no label ───────────────────
  await page.goto(`/accounts/${accountId}`);
  await expect(page.getByTestId('no-label-count')).toContainText(
    '1 branch in no label: no agent can touch it. release-1',
  );
  const stable = await editLabel(page, 'stable');
  await stable.getByTestId('add-rule').click();
  await expect(stable.getByTestId('rule-form')).toHaveCount(2);
  await stable.getByTestId('rule-form').nth(1).getByTestId('rule-glob').first().fill('release-*');
  await previewAndSave(page, {
    moves: ['release-1 moves into stable'],
    reaches: /No mission picks/,
  });
  await expect(page.getByTestId('no-label-count')).toHaveText(
    'Every one of the branches is in a label.',
  );

  // ── A branch put in a label by hand, found by name: an exact rule on top ──
  const byHand = page.getByTestId('place-by-hand');
  await byHand.getByTestId('place-resource').fill('feature/billing');
  await byHand.getByTestId('place-label').selectOption({ label: 'stable' });
  await byHand.getByTestId('place-it').click();
  await openReorder(page);
  await expect(reorderRules(page).first()).toContainText(
    'branches matching feature/billing → stable, new ones: auto',
  );
  await previewAndSave(page, {
    moves: ['feature/billing moves from wip to stable'],
    reaches: new RegExp(`reaches the mission ${mission}`),
  });
  expect(await executor.call('github__get_file_contents', readOn('feature/billing'))).toMatchObject(
    { outcome: 'refused' },
  );

  // ── Moved down by keyboard below feature/* → wip: shadowed, the branch goes back ─
  await openReorder(page);
  const down = reorderRules(page).first().getByRole('button', { name: 'Move down' });
  await down.focus();
  await page.keyboard.press('Enter');
  await reorderRules(page).nth(1).getByRole('button', { name: 'Move down' }).focus();
  await page.keyboard.press('Enter');
  await expect(reorderRules(page).nth(2)).toContainText(
    'branches matching feature/billing → stable, new ones: auto',
  );
  // No number: the row of stable reads the shadowed rule last among its own.
  await expect(rowOf(page, 'stable').getByTestId('rule-catches').nth(1)).toContainText(
    'catches nothing: earlier rules take all it matches',
  );
  await previewAndSave(page, {
    moves: ['feature/billing moves from stable to wip'],
    reaches: new RegExp(`reaches the mission ${mission}`),
  });
  expect(await executor.call('github__get_file_contents', readOn('feature/billing'))).toMatchObject(
    { outcome: 'allowed' },
  );

  // ── Dragged back to the top: the branch leaves wip again ──────────────────
  await openReorder(page);
  await reorderRules(page).nth(2).dragTo(reorderRules(page).first());
  await expect(reorderRules(page).first()).toContainText(
    'branches matching feature/billing → stable, new ones: auto',
  );
  await previewAndSave(page, {
    moves: ['feature/billing moves from wip to stable'],
    reaches: new RegExp(`reaches the mission ${mission}`),
  });
  expect(await executor.call('github__get_file_contents', readOn('feature/billing'))).toMatchObject(
    { outcome: 'refused' },
  );
});

test('the catch-all "unlabelled" shows a name made from what it holds; saved, the mission keeps it', async ({
  page,
  context,
  request,
}) => {
  await routeToInstance(context);
  const seeded = await request.post(controlUrl('/labels-scenario'), {
    data: { name: 'hedwige-catch-all' },
  });
  expect(seeded.ok()).toBe(true);
  const { account_id: accountId } = (await seeded.json()) as { account_id: string };
  await setAccountLabels(request, accountId, {
    labels: { unlabelled: { when: ['name feature/*'], levels: { read: 'autonomous' } } },
    account: { read: 'autonomous' },
  });
  await signIn(page, request, '/missions/new');
  const mission = 'Hedwige’s catch-all';
  await page.getByLabel('Mission name').fill(mission);
  await addAccount(page, 'GitHub · hedwige-catch-all', { labels: ['unlabelled'] });
  const executor = (agent = await connectAgent(await createMission(page)));

  await page.goto(`/accounts/${accountId}`);
  // Opening the page wrote nothing: the name is only offered.
  await page.reload();
  let editor = await editLabel(page, 'unlabelled');
  await expect(editor.getByTestId('label-name')).toHaveValue('unlabelled');
  await editor.getByTestId('label-suggestion').click();
  // Renamed in the draft: the row now reads the new name.
  await expect(rowOf(page, 'feature-billing').getByTestId('label-name')).toHaveValue(
    'feature-billing',
  );
  await previewAndSave(page, { moves: [], reaches: /No mission picks a label this changes\./ });
  const label = rowOf(page, 'feature-billing');
  await expect(label.getByTestId('label-missions')).toHaveText(mission);
  editor = await editLabel(page, 'feature-billing');
  await expect(editor.getByTestId('label-suggestion')).toHaveCount(0);
  expect(await executor.call('github__get_file_contents', readOn('feature/billing'))).toMatchObject(
    { outcome: 'allowed' },
  );
});

test('a mailbox’s correspondent labels are saved on its account page; one a mission names keeps its name', async ({
  page,
  context,
  request,
}) => {
  await routeToInstance(context);
  const seeded = await request.post(controlUrl('/gmail-account'), {
    data: { name: 'hedwige-mail' },
  });
  expect(seeded.ok()).toBe(true);
  const { account_id: accountId } = (await seeded.json()) as { account_id: string };
  // Where a new connection lands: the rules, and a line naming the Correspondents section.
  await signIn(page, request, `/accounts/${accountId}?connect=labels`);
  const atConnect = page.getByTestId('connect-correspondents');
  await expect(atConnect).toContainText(
    'Your labels for the correspondents are no rule: name them further down this page, under',
  );
  await atConnect.getByRole('link', { name: 'Correspondents' }).click();
  // The same page: the link only scrolls to the section.
  await expect(page).toHaveURL(
    new RegExp(`/accounts/${accountId}\\?connect=labels#correspondents$`),
  );

  const section = page.getByTestId('account-correspondents');
  await expect(section).toBeInViewport();
  await expect(section).toContainText('Your labels for the correspondents.');
  await section.getByRole('button', { name: '+ New label' }).click();
  const form = section.getByTestId('correspondent-form');
  await form.getByLabel(/^Name/).fill('partners');
  await form.getByLabel(/^Patterns/).fill('*@vendor.com');
  await form.getByRole('button', { name: 'Save the label' }).click();
  await expect(section.getByTestId('correspondent-partners')).toContainText('*@vendor.com');

  // Saved: still there once the page is read again.
  await page.reload();
  const partners = page.getByTestId('account-correspondents').getByTestId('correspondent-partners');
  await expect(partners).toContainText('*@vendor.com');

  // A mission's permission line names it: the label keeps its name, and its pattern may change.
  const mission = await request.post(controlUrl('/gmail-mission'), {
    data: { account_id: accountId, label: 'partners', name: 'Hedwige’s mail' },
  });
  expect(mission.ok()).toBe(true);
  await page.reload();
  await expect(partners).toContainText('named by Hedwige’s mail');
  await partners.getByRole('button', { name: 'Edit partners' }).click();
  const editing = page.getByTestId('correspondent-form');
  await editing.getByLabel(/^Name/).fill('vendors');
  await editing.getByRole('button', { name: 'Save the label' }).click();
  await expect(page.getByTestId('account-correspondents').getByRole('alert')).toContainText(
    'to rename the label would rewrite what that mission may do',
  );
  await editing.getByLabel(/^Name/).fill('partners');
  await editing.getByLabel(/^Patterns/).fill('*@vendor.com, *@vendor.fr');
  await editing.getByRole('button', { name: 'Save the label' }).click();
  await expect(partners).toContainText('*@vendor.com, *@vendor.fr');
  await page.reload();
  await expect(partners).toContainText('named by Hedwige’s mail');
});
