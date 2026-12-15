/**
 * An account's rules edited in place in a browser (risk model §4.7, "A label edited in
 * place"; intent "Sort what my account holds into labels"). Hedwige owns a GitHub account on
 * the mocked GitHub (`labels-scenario`: main, feature/billing, release-1), sorted by one rule,
 * `main` → stable, whose label accepts reads; her mission picks stable.
 *
 * - the page opens on the rules: the count in "no label", the rule read back with what it
 *   catches, each branch with the rule that caught it;
 * - she widens the rule in place: the preview names feature/billing moving into stable and the
 *   mission it reaches; saved, the mission still picks stable and its agent reads that branch;
 * - she narrows it: the preview names main leaving stable; saved, the agent's next read on main
 *   is refused;
 * - she renames stable: nothing moves, the mission keeps its pick under the new name, and the
 *   agent still reads feature/billing;
 * - the account page reads the rules back and puts each branch in its label with its rule;
 * - a new connection lands on the same editor, on its plugin's presets: picking one shows what
 *   each rule catches before saving, the rules are ordinary ones after, the labels closed;
 * - from "no label", a button opens the rule that catches what is there; a branch is put in a
 *   label by hand (an exact rule on top); a rule moved down by keyboard and one dragged change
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

/** Opens the rule at `position` (from 1) in place. */
async function editRule(page: Page, position: number) {
  const rule = page.getByTestId('rule').nth(position - 1);
  await rule.getByRole('button', { name: 'Edit' }).click();
  return rule.getByTestId('rule-form');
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
  await signIn(page, request, `/accounts/${accountId}/labels`);

  // ── Rules first: "no label", the rule read back, each branch with its rule ──
  await expect(page.getByRole('heading', { name: 'Rules and labels', level: 1 })).toBeVisible();
  await expect(page.getByTestId('no-label-count')).toHaveText(
    '2 branches in no label: no agent can touch them.',
  );
  const first = page.getByTestId('rule').first();
  await expect(first.getByTestId('rule-sentence')).toHaveText(
    'branches matching main → stable, new ones: auto',
  );
  await expect(first.getByTestId('rule-catches')).toHaveText('catches 1');
  await expect(page.getByTestId('sorted-resources')).toContainText('main');
  await expect(page.getByTestId('sorted-resources')).toContainText('stable · rule 1');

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
  await page.goto(`/accounts/${accountId}/labels`);
  let form = await editRule(page, 1);
  await form.getByRole('button', { name: '+ Add a condition' }).click();
  await form.getByTestId('rule-glob').nth(1).fill('feature/*');
  await expect(page.getByTestId('rule').first().getByTestId('rule-sentence')).toHaveText(
    'branches matching main or feature/* → stable, new ones: auto',
  );
  await previewAndSave(page, {
    moves: ['feature/billing moves into stable'],
    reaches: new RegExp(`reaches the mission ${MISSION}`),
  });
  await expect(page.getByTestId('label').first().getByTestId('label-holds')).toContainText(
    `picked by ${MISSION}`,
  );
  expect(await executor.call('github__get_file_contents', readOn('feature/billing'))).toMatchObject(
    { outcome: 'allowed' },
  );

  // ── Narrowed in place: main leaves stable, the agent's next read is refused ─
  form = await editRule(page, 1);
  await form.getByTestId('rule-condition').first().getByRole('button', { name: 'Remove' }).click();
  await previewAndSave(page, {
    moves: ['main leaves stable for no label'],
    reaches: new RegExp(`reaches the mission ${MISSION}`),
  });
  expect(await executor.call('github__get_file_contents', readOn('main'))).toMatchObject({
    outcome: 'refused',
  });

  // ── Renamed in place: nothing moves, the mission keeps its pick ───────────
  await page.getByTestId('label').first().getByLabel('Name').fill('steady');
  await previewAndSave(page, { moves: [], reaches: /No mission picks a label this changes\./ });
  const steady = page.getByTestId('label').first();
  await expect(steady.getByLabel('Name')).toHaveValue('steady');
  await expect(steady.getByTestId('label-holds')).toContainText(`picked by ${MISSION}`);
  await expect(page.getByTestId('rule').first().getByTestId('rule-sentence')).toHaveText(
    'branches matching feature/* → steady, new ones: auto',
  );
  expect(await executor.call('github__get_file_contents', readOn('feature/billing'))).toMatchObject(
    { outcome: 'allowed' },
  );

  // ── The account page reads the rules back and places each branch ──────────
  await page.goto(`/accounts/${accountId}`);
  const readBack = page.getByTestId('rules-read-back');
  await expect(readBack.getByTestId('no-label-line')).toContainText(
    '2 branches in no label: no agent can touch them.',
  );
  await expect(readBack.getByTestId('account-rule')).toHaveText([
    'branches matching feature/* → steady, new ones: auto · catches 1',
  ]);
  const cell = page.getByTestId(`label-cell-${mockBranchRef('feature/billing')}`);
  await expect(cell).toContainText('steady');
  await expect(cell).toContainText('rule 1');
  await readBack.getByRole('link', { name: 'Change the rules' }).click();
  await expect(page.getByRole('heading', { name: 'Rules and labels', level: 1 })).toBeVisible();

  // ── A new connection lands on the same editor, ending on "Connect" ────────
  await page.goto('/accounts/new/github');
  await page.getByLabel(/^Name/).fill(SECOND);
  await page.getByLabel(/Fine-grained personal access token/).fill(MOCK_GITHUB.token);
  await page.getByLabel(/^Repository/).fill(MOCK_GITHUB.repository);
  await page.getByRole('button', { name: 'Check and connect' }).click();
  await expect(page).toHaveURL(/\/accounts\/[0-9a-f-]{36}\/labels\?connect=labels/);
  await expect(
    page.getByRole('heading', { name: `Connect GitHub · ${SECOND}`, level: 1 }),
  ).toBeVisible();
  const step = page.getByTestId('connect-labels');
  await expect(step.getByTestId('no-label-count')).toHaveText(
    '3 branches in no label: no agent can touch them.',
  );
  await expect(step).toContainText('No rule yet');
  // An account with no rule opens on its plugin's presets, none picked. Picking one fills the
  // rules and their labels, and the server reads back what each catches before anything is
  // saved; the labels it creates start closed.
  const presets = step.getByTestId('presets');
  await expect(presets.getByTestId('preset-none')).toBeChecked();
  await presets.getByTestId('preset-main-and-releases').check();
  await expect(step.getByTestId('rule-sentence')).toHaveText([
    'branches matching main or release/* → prod, new ones: auto',
    'branches matching * → dev, new ones: auto',
  ]);
  await expect(step.getByTestId('rule-catches')).toHaveText(['catches 1', 'catches 2']);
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
    'Closed: no agent may do anything here.',
  );
  await step.getByRole('link', { name: 'Connect' }).click();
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

  // ── "No label" opens the rule that catches what is there ──────────────────
  await page.goto(`/accounts/${accountId}/labels`);
  await expect(page.getByTestId('no-label-count')).toHaveText(
    '1 branch in no label: no agent can touch it.',
  );
  await page.getByTestId('rule-for-no-label').click();
  await expect(page.getByTestId('rule')).toHaveCount(3);
  const opened = page.getByTestId('rule').nth(2).getByTestId('rule-form');
  await opened.getByTestId('rule-label').selectOption({ label: 'stable' });
  await opened.getByTestId('rule-glob').first().fill('release-*');
  await previewAndSave(page, {
    moves: ['release-1 moves into stable'],
    reaches: /No mission picks/,
  });
  await expect(page.getByTestId('no-label-count')).toHaveText(
    'Every one of the branches is in a label.',
  );

  // ── A branch put in a label by hand: an exact rule on top ─────────────────
  const billing = page.getByTestId('sorted-resource').filter({ hasText: 'feature/billing' });
  await billing.getByTestId('place-by-hand').selectOption({ label: 'stable' });
  await expect(page.getByTestId('rule').first().getByTestId('rule-sentence')).toHaveText(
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
  const down = page.getByTestId('rule').first().getByRole('button', { name: 'Move down' });
  await down.focus();
  await page.keyboard.press('Enter');
  await page.getByTestId('rule').nth(1).getByRole('button', { name: 'Move down' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('rule').nth(2).getByTestId('rule-sentence')).toHaveText(
    'branches matching feature/billing → stable, new ones: auto',
  );
  await expect(page.getByTestId('rule').nth(2).getByTestId('rule-catches')).toHaveText(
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
  await page.getByTestId('rule').nth(2).dragTo(page.getByTestId('rule').first());
  await expect(page.getByTestId('rule').first().getByTestId('rule-sentence')).toHaveText(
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

  await page.goto(`/accounts/${accountId}/labels`);
  const label = page.getByTestId('label').first();
  await expect(label.getByLabel('Name')).toHaveValue('unlabelled');
  // Opening the page wrote nothing: the name is only offered.
  await page.reload();
  await expect(label.getByLabel('Name')).toHaveValue('unlabelled');
  await label.getByTestId('label-suggestion').click();
  await expect(label.getByLabel('Name')).toHaveValue('feature-billing');
  await previewAndSave(page, { moves: [], reaches: /No mission picks a label this changes\./ });
  await expect(label.getByLabel('Name')).toHaveValue('feature-billing');
  await expect(label.getByTestId('label-holds')).toContainText(`picked by ${mission}`);
  await expect(label.getByTestId('label-suggestion')).toHaveCount(0);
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
  await signIn(page, request, `/accounts/${accountId}/labels?connect=labels`);
  const atConnect = page.getByTestId('connect-correspondents');
  await expect(atConnect).toContainText(
    'Your labels for the correspondents are no rule: name them on the account page, under',
  );
  await atConnect.getByRole('link', { name: 'Correspondents' }).click();
  await expect(page).toHaveURL(new RegExp(`/accounts/${accountId}#correspondents$`));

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
