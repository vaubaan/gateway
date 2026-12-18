/**
 * "Add a user, then remove them" in a browser, against an ephemeral instance with a
 * simulated IdP (spec §7.3, §7.8, §4.2 "Accounts" / "Administration", §2.3 "orphaned" /
 * "without user").
 *
 * Ines is the one user of a GitHub account. From its "Users" section she adds Joan by email:
 * Joan finds it among her accounts, manages it as Ines does, issues a mission on it, and an
 * MCP client holding that mission's token reads a file through the door. Ines removes Joan,
 * which is asked first: the same client is refused `mission-inactive` (orphaned), and Joan
 * sees why her mission stopped. Ines adds Joan again: the state was derived, never stored,
 * so the same client with the same token is served again and Joan's mission reads active.
 *
 * The second test is the last user: she cannot leave alone; she adds Kay and leaves; Kay is
 * deactivated, the account is left without user, and the administrator gives it a user. The
 * rules are `tests/integration/authority/users-and-orphan.test.ts` and `handlers.test.ts`.
 *
 * The third is a disconnection under a two-account mission, through its dialog:
 * the mission's page says which account is gone, and "Remove from mission" is an
 * edit (ADR orphaned-missions-are-derived-and-lost-per-account, amendment 2026-10-21).
 * What the door answers on each account is
 * `tests/integration/authority/revoked-account-drops-its-part.test.ts`.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

import { connectAgent, type Agent } from './agent';
import {
  passSecondFactor,
  routeToInstance,
  seedUsersScenario,
  setAccountLabels,
  signInAs,
} from './browser';
import {
  controlUrl,
  E2E_ACCOUNT_USER,
  E2E_ADDED_USER,
  E2E_LAST_USER,
  E2E_OPERATOR,
} from './instance';
import { addAccount, createMission, labelTick } from './mission-pages';

type User = typeof E2E_ACCOUNT_USER | typeof E2E_ADDED_USER | typeof E2E_OPERATOR;

/** Keeps a screenshot of a step when `E2E_V5_SCREENSHOT_DIR` names a folder (design review). */
async function snap(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_V5_SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

let agent: Agent | null = null;
const opened: Page[] = [];

test.afterEach(async () => {
  await agent?.close();
  agent = null;
  for (const page of opened.splice(0)) await page.context().close();
});

/** "Add a user" in the account's "Users" section: an email, nothing else. */
async function addUser(page: Page, email: string): Promise<void> {
  const form = page.getByTestId('add-user-form');
  await form.getByLabel('Email').fill(email);
  await form.getByRole('button', { name: 'Add a user' }).click();
  await expect(page.getByText(`${email} is a user of this account`, { exact: true })).toBeVisible();
}

/** "Remove" on Joan's row, confirmed in the dialog that says what stops. */
async function removeJoan(page: Page, missionsStopped: number): Promise<void> {
  const who = E2E_ADDED_USER.email;
  await page.getByRole('button', { name: `Remove ${who} from the users of this account` }).click();
  const confirm = page.getByRole('dialog').filter({ hasText: `Remove ${who}?` });
  await expect(confirm).toContainText(
    missionsStopped === 1
      ? 'the 1 mission they created on it loses its part on it at once'
      : 'none of their missions uses it today',
  );
  await confirm.getByRole('button', { name: 'Remove the user' }).click();
  await expect(page.getByText('User removed', { exact: true })).toBeVisible();
}

/** A browser of their own for `user`, signed in through the simulated IdP. */
async function browserOf(
  browser: Browser,
  request: Parameters<typeof signInAs>[0],
  user: User,
  landing: string,
): Promise<Page> {
  const context = await browser.newContext();
  await routeToInstance(context);
  const page = await context.newPage();
  opened.push(page);
  await signInAs(request, user);
  await page.goto(`/auth/login?return_to=${encodeURIComponent(landing)}`);
  // An administrator gives the gateway's own second factor; the others' directory waives it.
  await passSecondFactor(page, request, user.email);
  await expect(page.getByTestId('user-menu')).toContainText(user.email);
  return page;
}

test('add a user, who issues on the account; remove them: the mission is orphaned; add them again: it is restored', async ({
  browser,
  request,
}) => {
  const accountName = 'ines-org';
  const { account_id: accountId } = await seedUsersScenario(request, accountName);
  // Ines sorts her branches into two labels: one that reads, one that also ships.
  await setAccountLabels(request, accountId, {
    labels: {
      release: { when: ['name release-*'], levels: { read: 'careful', ship: 'careful' } },
      docs: { when: ['name *'], levels: { read: 'careful' } },
    },
  });

  // ── Ines adds Joan as a user ────────────────────────────────────────────
  const ines = await browserOf(browser, request, E2E_ACCOUNT_USER, `/accounts/${accountId}`);
  await expect(ines.getByRole('heading', { name: accountName, level: 1 })).toBeVisible();
  // Nobody but her uses it yet: she cannot leave it alone.
  const users = ines.getByTestId('account-users');
  await expect(users.getByRole('row').filter({ hasText: E2E_ACCOUNT_USER.email })).toHaveCount(1);
  await expect(users.getByRole('row').filter({ hasText: E2E_ADDED_USER.email })).toHaveCount(0);
  await expect(users).toContainText('You are its last user: add someone before you leave.');
  await expect(ines.getByTestId('leave-account')).toHaveCount(0);
  // The form asks who, and nothing else: a user receives the whole account.
  const form = ines.getByTestId('add-user-form');
  await expect(form.getByRole('checkbox')).toHaveCount(0);
  await snap(ines, 'account-users');

  await addUser(ines, E2E_ADDED_USER.email);
  await expect(ines).toHaveURL(new RegExp(`/accounts/${accountId}`));
  // "Users" lists her, with no permission count; Ines may now leave.
  const joanRow = users.getByRole('row').filter({ hasText: E2E_ADDED_USER.email });
  await expect(joanRow).toBeVisible();
  await expect(users).not.toContainText(/\d+ of \d+/);
  await expect(users).not.toContainText('You are its last user');
  await expect(ines.getByTestId('leave-account')).toBeVisible();
  await snap(ines, 'account-users-two');

  // ── Joan uses it as Ines does ───────────────────────────────────────────
  // One list of accounts: the account is hers too, whole.
  const joan = await browserOf(browser, request, E2E_ADDED_USER, '/accounts');
  const listed = joan.getByTestId('accounts-yours').getByRole('row').filter({
    hasText: accountName,
  });
  await expect(listed).toContainText(`used by you and ${E2E_ACCOUNT_USER.email}`);
  await expect(listed).toContainText('1 besides you');
  await expect(listed).not.toContainText(/\d+ of \d+/);
  await snap(joan, 'accounts-of-an-added-user');
  // Its page opens for her with every act of a user: its labels, its key, its users.
  const page = await joan.goto(`/accounts/${accountId}`);
  expect(page?.status()).toBe(200);
  await expect(joan.getByRole('heading', { name: accountName, level: 1 })).toBeVisible();
  await expect(joan.getByTestId('sorting-editor')).toBeVisible();
  await expect(
    joan.getByRole('heading', { name: 'Labels and the rules that fill them', level: 2 }),
  ).toBeVisible();
  await expect(joan.getByTestId('disconnect-account')).toBeVisible();
  await expect(joan.getByRole('link', { name: 'Reconnect' })).toBeVisible();
  await expect(joan.getByTestId('add-user-form')).toBeVisible();
  await expect(joan.getByTestId('leave-account')).toBeVisible();
  await expect(
    joan.getByRole('button', {
      name: `Remove ${E2E_ACCOUNT_USER.email} from the users of this account`,
    }),
  ).toBeVisible();

  // ── …and issues a mission on it ─────────────────────────────────────────
  await joan.goto('/missions/new');
  await joan.getByLabel('Mission name').fill('Read ines-org');
  await addAccount(joan, `GitHub · ${accountName}`, { labels: ['docs'] });
  // She may pick what Ines may: every label of the account, nothing held back.
  await expect(labelTick(joan, `GitHub · ${accountName}`, 'release')).toBeEnabled();
  await expect(labelTick(joan, `GitHub · ${accountName}`, 'whole repository')).toBeEnabled();
  const token = await createMission(joan);

  const executor = (agent = await connectAgent(token));
  const read = () =>
    executor.call('github__get_file_contents', { owner: 'acme', repo: 'app', path: 'README.md' });
  expect(await read()).toMatchObject({ outcome: 'allowed' });

  // ── Ines removes Joan ───────────────────────────────────────────────────
  // The page names the mission that runs on the account, though it is not hers to open.
  await ines.goto(`/accounts/${accountId}`);
  const missions = ines.getByTestId('account-missions');
  await expect(missions).toContainText('Read ines-org');
  await expect(missions).toContainText(E2E_ADDED_USER.email);
  await expect(missions.getByRole('link', { name: 'Read ines-org' })).toHaveCount(0);
  // No permission count or "ask first" tally: the line says who, where and in what state.
  await expect(missions).not.toContainText(/\d+ permissions?\b|ask first/);
  // Removing is asked first, and says what stops.
  await removeJoan(ines, 1);
  await expect(users.getByRole('row').filter({ hasText: E2E_ADDED_USER.email })).toHaveCount(0);
  await expect(users).toContainText('You are its last user');

  // ── The executor is refused, with the reason ────────────────────────────
  const after = await read();
  if (after.outcome !== 'refused') throw new Error('the orphaned mission still answered');
  expect(after.refusal).toMatchObject({ code: 'mission-inactive', status: 'orphaned' });
  expect(after.refusal.hint).toContain('orphaned');

  // ── Joan sees it ────────────────────────────────────────────────────────
  await joan.goto('/missions');
  await expect(joan.getByRole('row').filter({ hasText: 'Read ines-org' })).toContainText(
    'No access',
  );
  await joan.goto('/accounts');
  await expect(joan.getByRole('link', { name: accountName, exact: true })).toHaveCount(0);
  const gone = await joan.goto(`/accounts/${accountId}`);
  expect(gone?.status()).toBe(404);
  // Her mission page says why, that it can come back, and still lets her close it.
  await joan.goto('/missions');
  await joan.getByRole('link', { name: 'Read ines-org' }).click();
  await expect(joan.getByTestId('mission-state')).toHaveText('No access');
  const orphaned = joan.getByTestId('orphan-callout');
  await expect(orphaned).toContainText(
    'No access: you no longer hold the accounts this mission uses',
  );
  await expect(orphaned).toContainText(`You are no longer a user of the account “${accountName}”`);
  await expect(orphaned).toContainText(
    /serves calls again as soon as you are a user of the account again/,
  );
  // She can still stop it; nothing that would be refused is offered (no key can be made now).
  await joan.getByTestId('mission-menu').click();
  await expect(joan.getByRole('menuitem', { name: 'Stop the mission' })).toBeVisible();
  await joan.keyboard.press('Escape');
  await expect(
    joan.getByTestId('team-section').getByRole('button', { name: 'Replace my key' }),
  ).toHaveCount(0);
  await snap(joan, 'mission-orphaned');
  const missionUrl = joan.url();

  // ── Ines adds Joan again: the mission is restored ───────────────────────
  // The stopped mission is on the page of the account, with why.
  await expect(missions).toContainText('No access');
  await expect(missions).toContainText('its creator no longer holds the accounts it uses');
  await addUser(ines, E2E_ADDED_USER.email);

  // The same client, the same token: no new mission, no new kit.
  expect(await read()).toMatchObject({ outcome: 'allowed' });

  await joan.goto('/missions');
  const restored = joan.getByRole('row').filter({ hasText: 'Read ines-org' });
  await expect(restored).toContainText('running');
  await expect(restored).not.toContainText('No access');
  await joan.goto(missionUrl);
  await expect(joan.getByTestId('orphan-callout')).toHaveCount(0);
  await expect(joan.getByTestId('mission-state')).toHaveCount(0);
  await expect(
    joan.getByTestId('team-section').getByRole('button', { name: 'Replace my key' }),
  ).toBeVisible();
  // The activity kept its history across the gap: the two calls served are still there.
  await joan.getByRole('link', { name: 'Everything this mission did' }).click();
  await expect(joan).toHaveURL(/\/activity\/record\?mission=/);
  const record = joan.getByTestId('audit-table');
  await expect(record.locator('[data-decision="allowed"]')).toHaveCount(2);
  await snap(joan, 'mission-restored-activity');
  // Both acts of Ines are in the creator's record.
  await expect(joan.getByText('left a mission without access').first()).toBeVisible();
  await expect(joan.getByText('brought a mission back').first()).toBeVisible();

  // ── Ines removes Joan again, then closes the orphaned mission ───────────
  await ines.goto(`/accounts/${accountId}`);
  await expect(missions).toContainText('Read ines-org');
  await expect(missions).not.toContainText('No access');
  await removeJoan(ines, 1);
  await expect(missions).toContainText('No access');
  await expect(missions).toContainText(E2E_ADDED_USER.email);
  await expect(missions).toContainText('its creator no longer holds the accounts it uses');
  await snap(ines, 'account-orphaned-missions');
  await missions.getByRole('button', { name: 'Close mission Read ines-org' }).click();
  const closing = ines.getByRole('dialog').filter({ hasText: 'Close Read ines-org?' });
  await closing.getByRole('textbox').fill('Read ines-org');
  await snap(ines, 'account-close-orphaned-confirm');
  await closing.getByRole('button', { name: 'Close mission', exact: true }).click();
  // Closed for good: it is no longer among the missions that run or wait, only among the ended ones.
  await expect(missions).not.toContainText('No access');
  await missions.getByRole('button', { name: 'Show the 1 that ended' }).click();
  await expect(missions).toContainText('stopped');
  // Revoked for good: the client is refused, and adding Joan again brings nothing back.
  expect(await read()).toMatchObject({ outcome: 'refused' });
  await joan.goto(missionUrl);
  await expect(joan.getByTestId('mission-state')).toHaveText('stopped');
  await addUser(ines, E2E_ADDED_USER.email);
  expect(await read()).toMatchObject({ outcome: 'refused' });

  // ── Disconnecting the account says what becomes of the access at the service ──
  await ines.goto(`/accounts/${accountId}`);
  await ines.getByTestId('disconnect-account').click();
  const disconnecting = ines.getByRole('dialog').filter({ hasText: `Disconnect ${accountName}?` });
  // A pasted token is not deleted at GitHub by the gateway: the user is told so first.
  await expect(disconnecting).toContainText('The gateway cannot withdraw the access at GitHub');
  await expect(disconnecting).toContainText('This cannot be undone');
  await snap(ines, 'account-revoke-dialog');
  // The button answers only once the name is typed.
  const disconnect = disconnecting.getByRole('button', { name: 'Disconnect', exact: true });
  await expect(disconnect).toBeDisabled();
  await disconnecting.getByRole('textbox').fill(accountName);
  await disconnect.click();
  await expect(ines.getByText('Account disconnected', { exact: true })).toBeVisible();
  // What is left to do at the service is said once: by the note of the act…
  const byHand = ines.getByText(/Still granted at GitHub\./);
  await expect(byHand).toHaveCount(1);
  await expect(ines.getByText(/Delete the token at GitHub/)).toHaveCount(1);
  await expect(ines.getByRole('main')).not.toContainText('by hand');
  // …which also says the credential is erased: the page does not say it a second time.
  await expect(ines.getByTestId('account-disconnected')).toHaveCount(0);
  await snap(ines, 'account-revoked-service-grant');
  // …and, on every later visit, by the page itself.
  await ines.goto(`/accounts/${accountId}`);
  await expect(ines.getByText('Account disconnected', { exact: true })).toHaveCount(0);
  await expect(ines.getByTestId('account-disconnected')).toBeVisible();
  await expect(ines.getByTestId('service-grant')).toContainText(/Delete the token at GitHub/);
  await expect(byHand).toHaveCount(1);
  // A disconnected account takes no user act any more: no one added, removed or leaving.
  await expect(ines.getByTestId('add-user-form')).toHaveCount(0);
  await expect(ines.getByTestId('remove-user')).toHaveCount(0);
  await expect(ines.getByTestId('leave-account')).toHaveCount(0);
  await expect(ines.getByRole('link', { name: 'Reconnect' })).toHaveCount(0);
  // The list of accounts keeps it, out of the way: under the table, closed, one click from sight.
  await ines.goto('/accounts');
  const inList = ines.getByRole('link', { name: accountName, exact: true });
  await expect(inList).toHaveCount(0);
  const disconnectedList = ines.getByTestId('accounts-disconnected');
  await disconnectedList
    .getByRole('button', { name: /^Show the \d+ disconnected accounts?$/ })
    .click();
  await expect(inList).toBeVisible();
});

test('the last user cannot leave; she adds Kay and leaves; Kay is deactivated; the administrator gives the account a user', async ({
  browser,
  request,
}) => {
  const accountName = 'ines-left-org';
  const { account_id: accountId } = await seedUsersScenario(request, accountName);

  // ── Ines, its last user, adds Kay before she leaves ─────────────────────
  const ines = await browserOf(browser, request, E2E_ACCOUNT_USER, `/accounts/${accountId}`);
  await expect(ines.getByTestId('account-users')).toContainText(
    'You are its last user: add someone before you leave.',
  );
  await expect(ines.getByTestId('leave-account')).toHaveCount(0);
  await addUser(ines, E2E_LAST_USER.email);
  await ines.getByTestId('leave-account').click();
  // Leaving is asked first, with what stays.
  const leaving = ines.getByRole('dialog').filter({ hasText: `Leave ${accountName}?` });
  await expect(leaving).toContainText('It stays with its other users, and you no longer see it');
  await leaving.getByRole('button', { name: 'Leave the account' }).click();
  await expect(ines).toHaveURL(/\/accounts(\?|$)/);
  await expect(ines.getByText('You left the account', { exact: true })).toBeVisible();
  await expect(ines.getByRole('link', { name: accountName, exact: true })).toHaveCount(0);

  // ── The administrator deactivates Kay: the account has no user left ─────
  const ops = await browserOf(browser, request, E2E_OPERATOR, '/admin/users');
  await ops.getByRole('button', { name: `Deactivate ${E2E_LAST_USER.email}` }).click();
  const deactivating = ops
    .getByRole('dialog')
    .filter({ hasText: `Deactivate ${E2E_LAST_USER.name}?` });
  await expect(deactivating).toContainText('Accounts without user');
  await deactivating.getByRole('button', { name: 'Deactivate', exact: true }).click();
  await expect(ops.getByRole('row').filter({ hasText: E2E_LAST_USER.email })).toContainText(
    'deactivated',
  );

  // ── The administrator gives it a user ───────────────────────────────────
  // Setup says so, and leads to the region only an administrator sees.
  await ops.goto('/admin');
  await ops.getByTestId('setup-without-user').getByRole('link', { name: 'Give a user' }).click();
  await expect(ops).toHaveURL(/\/admin#without-user$/);
  const region = ops.getByTestId('without-user-accounts-section');
  await expect(region.getByRole('heading', { name: /^Accounts without user/ })).toBeVisible();
  const without = region.getByRole('row').filter({ hasText: accountName });
  await expect(without).toContainText(E2E_LAST_USER.email);
  await snap(ops, 'accounts-without-user');
  const give = ops.getByTestId(`give-user-${accountId}`);
  await give.getByLabel(/^Email/).fill(E2E_ACCOUNT_USER.email);
  await give.getByRole('button', { name: 'Give a user' }).click();
  await expect(ops.getByText(`${accountName} has a user again`, { exact: true })).toBeVisible();
  // Every account has a user again: the region is gone.
  await expect(ops.getByTestId('without-user-accounts-section')).toHaveCount(0);

  // ── Ines finds it among her accounts again ──────────────────────────────
  await ines.goto('/accounts');
  await expect(ines.getByRole('link', { name: accountName, exact: true })).toBeVisible();
});

test('disconnecting one account of a two-account mission takes that account only: the mission keeps running on the other', async ({
  browser,
  request,
}) => {
  const accountName = 'ines-two-accounts';
  const seeded = await request.post(controlUrl('/partial-loss-scenario'), {
    data: { name: accountName },
  });
  expect(seeded.ok()).toBe(true);
  const scenario = (await seeded.json()) as {
    account_id: string;
    mission_id: string;
    mission_name: string;
  };
  // ── Ines disconnects the GitHub account ─────────────────────────────────
  const ines = await browserOf(
    browser,
    request,
    E2E_ACCOUNT_USER,
    `/accounts/${scenario.account_id}`,
  );
  await ines.getByTestId('disconnect-account').click();
  const disconnecting = ines.getByRole('dialog').filter({ hasText: `Disconnect ${accountName}?` });
  await expect(disconnecting).toContainText(
    'one that uses only this account stops, one that uses others keeps running on them',
  );
  await disconnecting.getByRole('textbox').fill(accountName);
  await disconnecting.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(ines.getByText('Account disconnected', { exact: true })).toBeVisible();
  // The page of the disconnected account says the mission no longer uses it.
  const missions = ines.getByTestId('account-missions');
  await expect(missions).toContainText(scenario.mission_name);
  await expect(missions).toContainText('Lost an account');
  await expect(missions).not.toContainText('No access');

  // ── The mission page says which account is gone, and that it never comes back ──
  await ines.goto(`/missions/${scenario.mission_id}`);
  await expect(ines.getByTestId('orphan-callout')).toHaveCount(0);
  // No banner: the account's own card says it, red and folded to one line.
  const lost = ines.getByTestId(`lost-account-${scenario.account_id}`);
  await expect(lost.getByTestId('lost-account-summary')).toHaveText(
    `“${accountName}” was disconnected by a user; calls through it are refused.`,
  );
  await expect(lost.getByText(/keeps running on its other accounts/)).toBeHidden();
  await lost.getByRole('button', { name: 'Show the details' }).click();
  await expect(lost.getByText(/keeps running on its other accounts/)).toBeVisible();
  await expect(lost).toContainText('until you remove it from the mission in Edit mission');
  await snap(ines, 'mission-lost-an-account');

  // ── Edit mission: the creator removes it; the edit is a version ──────────
  await ines.getByTestId('edit-mission').click();
  await expect(ines).toHaveURL(new RegExp(`/missions/${scenario.mission_id}/edit$`));
  const editing = ines.getByTestId(`lost-account-${scenario.account_id}`);
  await editing.getByRole('button', { name: 'Remove from mission' }).click();
  await expect(editing.getByTestId('lost-account-summary')).toHaveText(
    'Removed from the mission when you save.',
  );
  await expect(ines.getByTestId('summary')).toContainText(`${accountName} removed`);
  await ines.getByRole('button', { name: 'Save changes' }).click();
  await expect(ines).toHaveURL(new RegExp(`/missions/${scenario.mission_id}\\?edited=1$`));
  await expect(ines.getByTestId(`lost-account-${scenario.account_id}`)).toHaveCount(0);
  await expect(ines.getByText('Lost an account')).toHaveCount(0);
  await expect(ines.getByTestId('mission-version-2')).toContainText('Version 2 · Edited');
});
