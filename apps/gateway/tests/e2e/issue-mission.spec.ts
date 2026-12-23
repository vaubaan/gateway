/**
 * "New mission" in a browser, against an ephemeral instance with a simulated
 * IdP (spec §7.4, §4.2, §4.4).
 *
 * The signed-in person owns a GitHub, a Supabase, a Vercel and a Gmail account,
 * each sorted by its user into labels with their rights. The first test creates a
 * mission card by card — "+ Add an account", a card per account with every label
 * ticked, labels unticked, a summary bar that stays in view — then reads the mission
 * page (the screen frozen, with the use of each label), follows the key through its
 * replacement and the mission to its stop and the list's Stopped filter; the second
 * covers the two other ways to start: an
 * agent's proposal and a copy. The Reference is a component test
 * (`tests/unit/app/reference-page.test.tsx`).
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { checkToken, routeToInstance, seedOwnGithub, setAccountLabels, signInAs } from './browser';
import { E2E_USER } from './instance';
import {
  addAccount,
  cardOf,
  confirmByTyping,
  createMission,
  labelTick,
  missionMenu,
  openCreatedMission,
  revealedKey,
  savedKey,
} from './mission-pages';

/** Keeps a screenshot of a step when `E2E_V5_SCREENSHOT_DIR` names a folder (design review). */
async function snap(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_V5_SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test.beforeEach(async ({ context, request }) => {
  await routeToInstance(context);
  await signInAs(request, E2E_USER);
});

/** `/missions` behind the IdP: the round trip through the simulated consent screen. */
async function signIn(page: Page): Promise<void> {
  // No session: the page sends the visitor to the sign-in.
  await page.goto('/missions');
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/auth/login?return_to=/missions');
  await expect(page.getByRole('heading', { name: 'Missions', level: 1 })).toBeVisible();
  await expect(page.getByText(E2E_USER.email)).toBeVisible();
}

/** The id of an account of the signed-in person, read from its page's address. */
async function accountIdOf(page: Page, name: string): Promise<string> {
  await page.goto('/accounts');
  await page.getByRole('link', { name, exact: true }).first().click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  return /\/accounts\/([^/?#]+)/.exec(new URL(page.url()).pathname)?.[1] ?? '';
}

/**
 * The user sorts Acme Supabase by its projects' names, `*-staging` and `*-prod`, each with its
 * rights: Supabase declares no environment field (`type` only), so a rule names the project.
 */
async function sortSupabase(page: Page, request: APIRequestContext): Promise<void> {
  await setAccountLabels(request, await accountIdOf(page, 'Acme Supabase'), {
    level: 'project',
    labels: {
      staging: {
        when: ['name *-staging'],
        levels: {
          'supabase.read-data': 'trusting',
          'supabase.storage-object-read': 'trusting',
          'supabase.storage-signed-url-read': 'trusting',
          'supabase.functions-read': 'trusting',
          'supabase.auth-read-users': 'trusting',
          'supabase.read-managed-schemas': 'trusting',
          'supabase.bulk-row-write': 'careful',
          'supabase.storage-object-write-one': 'careful',
          'supabase.storage-bulk-object-write': 'careful',
          'supabase.auth-user-write-one': 'careful',
          'supabase.auth-user-credential-write': 'careful',
          'supabase.auth-generate-link': 'careful',
        },
      },
      prod: {
        when: ['name *-prod'],
        levels: {
          'supabase.read-data': 'careful',
          'supabase.storage-object-read': 'careful',
          'supabase.storage-signed-url-read': 'careful',
          'supabase.functions-read': 'careful',
          'supabase.auth-read-users': 'careful',
          'supabase.read-managed-schemas': 'careful',
          'supabase.bulk-row-write': 'careful',
          'supabase.storage-object-write-one': 'careful',
          'supabase.storage-bulk-object-write': 'careful',
          'supabase.auth-user-write-one': 'careful',
          'supabase.auth-user-credential-write': 'careful',
          'supabase.auth-generate-link': 'careful',
        },
      },
    },
  });
}

test('create a mission card by card on one page, then replace its key and stop it', async ({
  page,
  request,
}) => {
  await signIn(page);
  // The user's step, before the browser: each account sorted into labels, each label with
  // its rights (the plugin's macro-actions at a level), a limit set by hand on read-code.
  const githubId = await seedOwnGithub(request, 'shop-org');
  // Each label decides its level (github 7.0.0): the branches' code, pushes and merges on
  // `code`; the repository as a whole (its reads, pull requests, releases) on root.
  const shipping = {
    'github.read-code': 'trusting',
    'github.branch-write': 'careful',
    'github.git-push': 'careful',
    'github.bulk-file-write': 'careful',
    'github.create-pr': 'careful',
    'github.branch-delete': 'careful',
    'github.force-push': 'careful',
  } as const;
  await setAccountLabels(request, githubId, {
    labels: { code: { when: ['name *'], levels: shipping } },
    account: {
      'github.read-meta': 'trusting',
      'github.read-repository': 'trusting',
      'github.pr-write': 'careful',
      'github.comment-write': 'careful',
      'github.label-write': 'careful',
      'github.issue-write': 'careful',
      'github.create-release': 'careful',
      'github.delete-release': 'careful',
      'github.release-edit': 'careful',
      'github.release-publish': 'careful',
      'github.release-asset-upload': 'careful',
      'github.release-asset-delete': 'careful',
      'github.tag-write': 'careful',
      'github.git-push-tag': 'careful',
      'github.force-push-tag': 'careful',
    },
    quotas: { 'github.read-code': 42 },
  });
  await sortSupabase(page, request);
  // vercel is SDK 6: a label offers the actions of its type only (risk model §4.7). Its seeded
  // projects name no type, so the label says it holds projects; a deploy lands on an
  // environment, never on a project label.
  await setAccountLabels(request, await accountIdOf(page, 'Acme Vercel'), {
    level: 'project',
    labels: {
      projects: {
        when: ['name *'],
        levels: {
          'vercel.read-project': 'careful',
          'vercel.read-deployment': 'careful',
          'vercel.read-env-var': 'careful',
          'vercel.firewall-read': 'careful',
        },
      },
    },
    account: { 'vercel.read-account': 'careful' },
  });

  await page.goto('/missions');
  await page.getByRole('link', { name: 'New mission' }).first().click();
  await expect(page.getByRole('heading', { name: 'New mission', level: 1 })).toBeVisible();

  // Only the mission's cards are shown: none yet. Nothing can be created before a name and
  // an account; the bar says what is missing.
  const cards = page.getByTestId('cards');
  await expect(cards.getByRole('region')).toHaveCount(0);
  const create = page.getByRole('button', { name: 'Create mission' });
  await expect(create).toBeDisabled();
  await expect(page.getByTestId('issues')).toContainText('Give the mission a name.');
  await expect(page.getByTestId('issues')).toContainText('Add at least one account.');
  await page.getByLabel('Mission name').fill('Ship the billing page');

  // "+ Add an account" offers every account, Gmail included: no service is held back.
  await page.getByTestId('add-account').click();
  const picker = page.getByTestId('account-picker');
  await expect(picker.getByRole('button', { name: /^Gmail · ops mailbox/ })).toBeVisible();
  await expect(picker.getByText(/experimental/i)).toHaveCount(0);
  await picker.getByRole('button', { name: /^GitHub · shop-org/ }).click();
  // The card comes with every label of the account ticked: what each holds, what it allows.
  const github = 'GitHub · shop-org';
  await expect(labelTick(page, github, 'code')).toBeChecked();
  await expect(labelTick(page, github, 'whole repository')).toBeChecked();
  const code = cardOf(page, github).getByTestId('label-code');
  await expect(code.getByTestId('label-resources')).toHaveText(
    '3 branches: feature/billing, main, release-1',
  );
  // Nothing in the row is editable but the pick: its rights are counted in badges, and
  // "Details" unfolds them below the row, read-only, one folded group per macro-action.
  await expect(code.getByTestId('label-badges')).toHaveText(
    /^\d+ run freely\d+ ask first\d+ actions?$/,
  );
  await expect(code.locator('select, input:not([type="checkbox"])')).toHaveCount(0);
  await code.getByTestId('label-details-toggle').click();
  const details = cardOf(page, github).getByTestId('label-details');
  await expect(details).toContainText('Every action this mission may take on “code”, read-only.');
  // Its rights are changed on the account's page: on the form it opens in a new tab, so the
  // mission being written is kept.
  const change = details.getByTestId('details-change');
  await expect(change).toHaveAttribute('href', /^\/accounts\/[^/]+$/);
  await expect(change).toHaveAttribute('target', '_blank');
  const group = details.locator('[data-testid^="rights-group-"]').first();
  await expect(group.getByTestId('group-summary')).toHaveText(
    /^(\d+ free|\d+ ask|\d+ free · \d+ ask)$/,
  );
  await expect(group.getByTestId('right-line')).toHaveCount(0);
  await group.getByTestId('group-toggle').click();
  const action = group.getByTestId('right-line').first();
  await expect(action).toContainText(/Runs freely|Asks first/);
  await expect(action).toContainText(/[\d,]+ \/ (hour|day|week|\d+ days)$/);
  await code.getByTestId('label-details-toggle').click();
  await expect(details).toHaveCount(0);
  await expect(
    cardOf(page, github).getByTestId('label-*root').getByTestId('label-resources'),
  ).toHaveText('calls that name no branch: the whole repository');
  // A card with no label ticked allows nothing, and the card says so in the interface's words.
  await labelTick(page, github, 'code').uncheck();
  await labelTick(page, github, 'whole repository').uncheck();
  await expect(cardOf(page, github).getByTestId('card-issues')).toContainText(
    'GitHub · shop-org: tick at least one label, or remove the account.',
  );
  await expect(create).toBeDisabled();
  await labelTick(page, github, 'code').check();
  await labelTick(page, github, 'whole repository').check();
  await expect(page.getByTestId('card-issues')).toHaveCount(0);

  // Supabase: one card, its two environment labels ticked; the built-in one left out.
  const supabase = 'Supabase · Acme Supabase';
  await addAccount(page, supabase, { labels: ['staging', 'prod'] });
  await expect(
    cardOf(page, supabase).getByTestId('label-staging').getByTestId('label-resources'),
  ).toHaveText('1 project: app-staging');
  await expect(labelTick(page, supabase, 'account')).not.toBeChecked();
  // An account already in the mission is not offered twice.
  await page.getByTestId('add-account').click();
  await expect(picker.getByRole('button', { name: /^Supabase · Acme Supabase/ })).toBeDisabled();
  await expect(picker.getByRole('button', { name: /^Supabase · Acme Supabase/ })).toContainText(
    'in the mission',
  );
  await picker.getByRole('button', { name: /^Vercel · Acme Vercel/ }).click();
  await expect(labelTick(page, 'Vercel · Acme Vercel', 'projects')).toBeChecked();
  await expect(page.getByTestId('issues')).toHaveCount(0);
  await expect(page.getByTestId('card-issues')).toHaveCount(0);
  await expect(cards.getByRole('region')).toHaveCount(3);
  await snap(page, 'creation-cards');

  // GitHub: code, root; Supabase: staging, prod; Vercel: projects, root. No built-in "open"
  // beside root any more: root holds the data-free calls too.
  await expect(labelTick(page, github, 'open')).toHaveCount(0);
  await expect(labelTick(page, 'Vercel · Acme Vercel', 'team')).toBeChecked();
  await expect(page.getByTestId('summary')).toHaveText('3 accounts · 6 labels');
  await expect(create).toBeEnabled();
  await expect(create).toBeInViewport();

  // "Create mission" creates at once, with no confirmation: the key, shown once, on the
  // page that follows, with the kit. What each label allows is on the mission page.
  const token = await createMission(page);
  await expect(
    page.getByRole('heading', { name: 'Ship the billing page', level: 1 }),
  ).toBeVisible();
  await expect(page.getByTestId('created')).toContainText('Shown once.');
  await expect(page.getByTestId('created')).toContainText(
    'Created just now · 6 labels on GitHub, Supabase, Vercel',
  );
  await expect(page.getByTestId('kit-mcp')).toContainText('"url": "https://gateway.e2e.test/mcp"');
  await expect(page.getByTestId('kit-mcp')).toContainText('Bearer ${VAUBAAN_MISSION_TOKEN}');
  await expect(page.getByTestId('kit-mcp')).not.toContainText(token);
  await expect(page.getByTestId('kit-instructions')).toContainText('`acme/app:main`');
  await expect(page.getByTestId('kit-instructions')).toContainText('`github.read-code`');
  await expect(page.getByTestId('kit-instructions')).toContainText(
    'give `request_url` to the human',
  );
  await expect(page.getByTestId('kit-instructions')).toContainText('Never work around a refusal');
  await expect(page.getByTestId('kit-verify')).toContainText('"method":"tools/list"');
  expect(await checkToken(request, token)).toMatchObject({ outcome: 'verified' });
  await snap(page, 'created-key-and-kit');

  // The mission page shows the masked key, never the key.
  await openCreatedMission(page, 'Ship the billing page');
  expect(await page.content()).not.toContain(token);
  // A running mission is not labelled: only an exception gets a mark beside the title.
  await expect(page.getByTestId('mission-state')).toHaveCount(0);
  // When it was created, relative, with the instant behind; its short id in the details line.
  await expect(page.locator('p', { has: page.getByTestId('mission-created') })).toContainText(
    /Created by you (just now|\d+ min ago)/,
  );
  await expect(page.getByTestId('mission-created')).toHaveAttribute('title', /\d{2}:\d{2} UTC$/);
  await expect(page.getByTestId('mission-created')).toHaveAttribute('datetime', /^\d{4}-/);
  const missionId = page.url().split('/missions/')[1]?.split(/[?#]/)[0] ?? '';
  await expect(page.getByTestId('mission-details')).toHaveText(`Mission id ${missionId.slice(-8)}`);
  await expect(page.getByTestId('mission-details').locator('[title]')).toHaveAttribute(
    'title',
    missionId,
  );
  // The page is the creation screen frozen, its labels read-only, plus the use of each label,
  // each right in its own period.
  const frozen = page.getByTestId('mission-cards');
  await expect(frozen.getByRole('region')).toHaveCount(3);
  await expect(frozen.getByRole('checkbox')).toHaveCount(0);
  await expect(cardOf(page, github).getByTestId('label-code')).toBeVisible();
  await expect(cardOf(page, 'Supabase · Acme Supabase').getByTestId('label-prod')).toBeVisible();
  await expect(cardOf(page, 'Supabase · Acme Supabase').getByTestId('label-*root')).toHaveCount(0);
  await expect(cardOf(page, github).getByRole('columnheader', { name: 'Use' })).toBeVisible();
  const gauge = cardOf(page, github).getByTestId('gauge-code');
  await expect(gauge).toContainText(/0 \/ \d+/);
  await gauge.getByRole('button').hover();
  await expect(gauge.locator('[data-permission="github.read-code"]')).toContainText('0 / 42');
  // No list of every permission, no stop zone: stop and duplicate are in "···", the acts on
  // a key in "Keys".
  await expect(page.getByTestId('mission-permissions')).toHaveCount(0);
  await expect(page.getByTestId('mission-stop')).toHaveCount(0);
  await snap(page, 'mission-detail');
  // "Details" on the page, read-only too: its link to the account's page stays in this tab.
  await cardOf(page, github).getByTestId('label-code').getByTestId('label-details-toggle').click();
  const shown = cardOf(page, github).getByTestId('label-details');
  await expect(shown.locator('[data-testid^="rights-group-"]').first()).toBeVisible();
  await expect(shown.getByTestId('details-change')).not.toHaveAttribute('target', '_blank');
  // The key is a detail of "Keys".
  const prefix = token.split('_')[2] ?? '';
  await expect(page.getByText(`vbn_live_${prefix}_…`)).toBeHidden();
  await page.getByTestId('team-section').getByRole('button', { name: 'Show details' }).click();
  await expect(page.getByText(`vbn_live_${prefix}_…`).first()).toBeVisible();

  // The kit is on the mission page, without the key.
  await page.getByRole('button', { name: 'Setup kit' }).click();
  const kit = page.getByTestId('kit-dialog');
  await expect(kit.getByTestId('kit-env')).toContainText(`vbn_live_${prefix}_…`);
  await expect(kit).not.toContainText(token);
  await kit.getByRole('button', { name: 'Close' }).click();

  // Replace key: it asks first and states the consequence; cancelling changes nothing.
  const firstKey = `key of ${E2E_USER.email}`;
  const replaceFirst = page
    .getByTestId('team-section')
    .getByRole('button', { name: `Replace the key ${firstKey}` });
  await replaceFirst.click();
  const replace = page
    .getByTestId('replace-key-dialog')
    .filter({ hasText: `Replace the key ${firstKey}?` });
  await expect(replace).toContainText('The current key stops working at once');
  await expect(replace).toContainText('refused from its next call');
  await expect(replace).toContainText('a new key of the same name');
  await expect(replace).toContainText('The other keys keep working');
  await replace.getByRole('button', { name: 'Cancel' }).click();
  expect(await checkToken(request, token)).toMatchObject({ outcome: 'verified' });
  // Confirmed: a new key, shown once; the old one is refused.
  await replaceFirst.click();
  await replace.getByRole('button', { name: 'Replace key' }).click();
  await expect(page.getByTestId('reveal-dialog')).toContainText(`Key “${firstKey}” for`);
  const rotated = await revealedKey(page);
  expect(rotated).not.toBe(token);
  expect(await checkToken(request, token)).toMatchObject({ outcome: 'retired', reason: 'rotated' });
  expect(await checkToken(request, rotated)).toMatchObject({ outcome: 'verified' });
  // Escape does not close a dialog whose key cannot be shown again.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('reveal-dialog')).toBeVisible();
  await savedKey(page);

  // Stop the mission from "···": the person types its name; every key is refused from then on.
  await missionMenu(page, 'Stop the mission');
  await expect(page.getByRole('dialog')).toContainText('Every key of the mission stops working');
  await expect(
    page.getByRole('dialog').getByRole('button', { name: 'Stop the mission' }),
  ).toBeDisabled();
  await confirmByTyping(page, 'Ship the billing page', 'Stop the mission');
  await expect(page.getByTestId('mission-state')).toHaveText('stopped');
  // A stopped mission offers nothing that would be refused.
  await page.getByTestId('mission-menu').click();
  await expect(page.getByRole('menuitem', { name: 'Stop the mission' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Duplicate' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /^Replace the key / })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add keys' })).toHaveCount(0);
  await expect(page.getByTestId('edit-mission')).toHaveCount(0);
  expect(await checkToken(request, rotated)).toMatchObject({
    outcome: 'retired',
    reason: 'revoked',
    mission_status: 'revoked',
  });

  // The list hides stopped missions, like closed pull requests: one click away, counted.
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Missions' })
    .click();
  await expect(page.getByRole('row', { name: /Ship the billing page/ })).toHaveCount(0);
  await page
    .getByTestId('missions-filter')
    .getByRole('link', { name: /^\d+ Stopped$/ })
    .click();
  await expect(page).toHaveURL(/\/missions\?state=stopped$/);
  await expect(page.getByRole('row', { name: /Ship the billing page/ })).toContainText('stopped');
  // Each row says when its mission was created; three columns by default (a mission has no
  // end, so no "Ends" column), the key a detail.
  await expect(page.getByRole('row', { name: /Ship the billing page/ })).toContainText(
    /created (just now|\d+ min ago)/,
  );
  const table = page.getByTestId('missions-created-table');
  await expect(table.locator('thead th:visible')).toHaveCount(3);
  await expect(table.locator('thead')).not.toContainText('Ends');
  await page.getByRole('button', { name: 'Show details' }).click();
  await expect(table.locator('thead th:visible')).toHaveCount(4);
  await page.getByRole('button', { name: 'Hide details' }).click();
});

test('start from an agent’s proposal, then duplicate the mission', async ({ page, request }) => {
  await signIn(page);
  // The user's step: the default branch alone in `main`, the others in `branches`.
  const githubId = await seedOwnGithub(request, 'pricing-org');
  await setAccountLabels(request, githubId, {
    labels: {
      main: { when: ['name main'], levels: { 'github.read-code': 'trusting' } },
      branches: { when: ['name *'], levels: { 'github.read-code': 'trusting' } },
    },
    account: { 'github.read-code': 'trusting' },
  });
  await sortSupabase(page, request);
  await page.goto('/missions/new');

  await page.getByRole('button', { name: 'Paste an agent’s proposal' }).click();
  await page.getByLabel('Agent proposal (JSON)').fill(
    JSON.stringify({
      name: 'Review the pricing PR',
      accounts: [
        // The person holds several GitHub accounts: the proposal names this one by id.
        { account_id: githubId, labels: ['main'] },
        // One Supabase account: its service is enough; `preview` is no label of it.
        { service: 'supabase', labels: ['staging', 'preview'] },
      ],
    }),
  );
  await page.getByRole('button', { name: 'Check and load' }).click();

  // What passes fills the screen; what cannot resolve is listed, not loaded.
  const report = page.getByTestId('proposal-report');
  await expect(report).toContainText('Loaded 2 accounts');
  await expect(report).toContainText('has no label “preview”');
  await expect(page.getByLabel('Mission name')).toHaveValue('Review the pricing PR');
  const cards = page.getByTestId('cards').getByRole('region');
  await expect(cards).toHaveCount(2);
  // The labels the proposal names are ticked, the others are not.
  await expect(labelTick(page, 'GitHub · pricing-org', 'main')).toBeChecked();
  await expect(labelTick(page, 'GitHub · pricing-org', 'branches')).not.toBeChecked();
  await expect(labelTick(page, 'Supabase · Acme Supabase', 'staging')).toBeChecked();
  await expect(labelTick(page, 'Supabase · Acme Supabase', 'prod')).not.toBeChecked();

  const first = await createMission(page);
  await expect(page.getByTestId('kit-instructions')).toContainText('`acme/app:main`');
  await expect(page.getByTestId('kit-instructions')).not.toContainText('`acme/app:release-1`');
  await openCreatedMission(page, 'Review the pricing PR');

  // Duplicate: same cards, same labels, its own key.
  await missionMenu(page, 'Duplicate');
  await expect(page.getByTestId('duplicating')).toContainText(
    'Duplicating “Review the pricing PR”',
  );
  await expect(page.getByLabel('Mission name')).toHaveValue('Review the pricing PR (copy)');
  await expect(cards).toHaveCount(2);
  await expect(labelTick(page, 'GitHub · pricing-org', 'main')).toBeChecked();
  await expect(labelTick(page, 'GitHub · pricing-org', 'branches')).not.toBeChecked();
  await expect(labelTick(page, 'Supabase · Acme Supabase', 'staging')).toBeChecked();
  const second = await createMission(page);
  expect(second).not.toBe(first);
  expect(await checkToken(request, first)).toMatchObject({ outcome: 'verified' });
  expect(await checkToken(request, second)).toMatchObject({ outcome: 'verified' });
});
