/**
 * "Add a user, then remove them" in a browser, against an ephemeral instance with a
 * simulated IdP (spec §7.3, §7.8, §4.2 "Accounts" / "Administration", §2.3 "without user";
 * ADR a-mission-is-reached-through-its-accounts-and-a-token-is-a-name).
 *
 * Ines is the one user of a GitHub account. From its "Users" section she adds Joan by email:
 * Joan finds it among her accounts, manages it as Ines does, issues a mission on it, and an
 * MCP client holding that mission's key reads a file through the door. Ines reaches that
 * mission too: she uses every account it holds. Ines removes Joan, which is asked first: the
 * mission and its key keep working (the key is a name, not Joan's), Joan no longer reaches the
 * mission, and Ines, who still does, revokes the key. Ines adds Joan again: she reaches the
 * mission again, derived on the next read, never stored.
 *
 * The second test is the last user: she cannot leave alone; she adds Kay and leaves; Kay is
 * deactivated, the account is left without user, and the administrator gives it a user. The
 * rules are `tests/integration/authority/users-and-reach.test.ts` and `handlers.test.ts`.
 *
 * The third is a disconnection under a two-account mission, through its dialog:
 * the mission's page says which account is gone, and "Remove from mission" is an
 * edit (ADR a-lost-account-is-lost-for-its-part-of-a-mission).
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
import { addAccount, confirmByTyping, createMission, labelTick } from './mission-pages';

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

/** "Remove" on Joan's row, confirmed in the dialog that says what stops, and what does not. */
async function removeJoan(page: Page, missionsOnIt: number): Promise<void> {
  const who = E2E_ADDED_USER.email;
  await page.getByRole('button', { name: `Remove ${who} from the users of this account` }).click();
  const confirm = page.getByRole('dialog').filter({ hasText: `Remove ${who}?` });
  await expect(confirm).toContainText(
    missionsOnIt === 1
      ? 'the 1 mission they created on it keeps running with its keys, out of their reach'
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

test('add a user, who issues on the account; remove them: the mission and its key keep working, out of their reach; add them again: they reach it again', async ({
  browser,
  request,
}) => {
  const accountName = 'ines-org';
  const { account_id: accountId } = await seedUsersScenario(request, accountName);
  // Ines sorts her branches into two labels: one that reads, one that also ships.
  await setAccountLabels(request, accountId, {
    labels: {
      release: {
        when: ['name release-*'],
        levels: { 'github.read-code': 'careful', 'github.branch-write': 'careful' },
      },
      docs: { when: ['name *'], levels: { 'github.read-code': 'careful' } },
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

  // ── Ines reaches it: she uses every account it holds ──────────────────
  // The page of the account names the mission, and opens it for her: no one added her to it.
  await ines.goto(`/accounts/${accountId}`);
  const missions = ines.getByTestId('account-missions');
  await expect(missions).toContainText('Read ines-org');
  await expect(missions).toContainText(E2E_ADDED_USER.email);
  // No permission count or "ask first" tally: the line says who, where and in what state.
  await expect(missions).not.toContainText(/\d+ permissions?\b|ask first/);
  await missions.getByRole('link', { name: 'Read ines-org' }).click();
  await expect(ines.getByRole('heading', { name: 'Read ines-org', level: 1 })).toBeVisible();
  const missionUrl = ines.url();
  // The key is a name: Joan made it, which the row says as information.
  const keyName = `key of ${E2E_ADDED_USER.email}`;
  const keyRow = ines.getByTestId('team-table').getByRole('row').filter({ hasText: keyName });
  await expect(keyRow).toBeVisible();
  await ines.getByTestId('team-section').getByRole('button', { name: 'Show details' }).click();
  await expect(keyRow).toContainText(`Made by ${E2E_ADDED_USER.email}`);

  // ── Ines removes Joan: nothing stops ────────────────────────────────────
  await ines.goto(`/accounts/${accountId}`);
  // Removing is asked first, and says what stops and what does not.
  await removeJoan(ines, 1);
  await expect(users.getByRole('row').filter({ hasText: E2E_ADDED_USER.email })).toHaveCount(0);
  await expect(users).toContainText('You are its last user');
  await expect(missions).toContainText('Read ines-org');
  await expect(missions).not.toContainText('Lost an account');

  // The executor is served still: the key never belonged to Joan.
  expect(await read()).toMatchObject({ outcome: 'allowed' });

  // ── Joan no longer reaches it ───────────────────────────────────────────
  await joan.goto('/accounts');
  await expect(joan.getByRole('link', { name: accountName, exact: true })).toHaveCount(0);
  const gone = await joan.goto(`/accounts/${accountId}`);
  expect(gone?.status()).toBe(404);
  // She uses none of its accounts: it is not even among the missions she cannot reach.
  await joan.goto('/missions');
  await expect(joan.getByRole('heading', { name: 'Missions', level: 1 })).toBeVisible();
  await expect(joan.getByRole('main')).not.toContainText('Read ines-org');
  // Its page reads as one that does not exist, and its acts are refused by the server too.
  const notHers = await joan.goto(missionUrl);
  expect(notHers?.status()).toBe(404);
  const forged = await joan.evaluate(
    (url) =>
      fetch(`${url}/tokens`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'joan-again' }),
      }).then((r) => r.status),
    missionUrl.replace('/missions/', '/api/missions/'),
  );
  expect(forged).toBe(404);
  await snap(joan, 'mission-out-of-reach');

  // ── Ines, who still reaches it, revokes the key ─────────────────────────
  await ines.goto(missionUrl);
  await keyRow.getByRole('button', { name: `Revoke the key ${keyName}` }).click();
  await confirmByTyping(ines, keyName, 'Revoke the key');
  await expect(ines.getByText(`The key ${keyName} was revoked`, { exact: true })).toBeVisible();
  await expect(keyRow).toHaveCount(0);
  // The door refuses the revoked key before any tool: a 401 with its reason.
  await expect(read()).rejects.toThrow(/token-revoked/);
  await snap(ines, 'mission-key-revoked-by-another-user');

  // ── Ines adds Joan again: Joan reaches the mission again ────────────────
  await ines.goto(`/accounts/${accountId}`);
  await addUser(ines, E2E_ADDED_USER.email);
  await joan.goto('/missions');
  const back = joan.getByTestId('missions-created').getByRole('row').filter({
    hasText: 'Read ines-org',
  });
  await expect(back).toBeVisible();
  // Not greyed any more (the section may list other missions of the instance, not this one).
  await expect(joan.getByTestId('missions-unreached').getByText('Read ines-org')).toHaveCount(0);
  const again = await joan.goto(missionUrl);
  expect(again?.status()).toBe(200);
  await expect(joan.getByTestId('edit-mission')).toBeVisible();
  // The activity kept its history across the gap: the two calls served are still there.
  await joan.getByRole('link', { name: 'Everything this mission did' }).click();
  await expect(joan).toHaveURL(/\/activity\/record\?mission=/);
  const record = joan.getByTestId('audit-table');
  await expect(record.locator('[data-decision="allowed"]')).toHaveCount(2);
  await snap(joan, 'mission-reached-again-activity');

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
    'one that uses only this account refuses every call, one that uses others keeps running on them',
  );
  await disconnecting.getByRole('textbox').fill(accountName);
  await disconnecting.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(ines.getByText('Account disconnected', { exact: true })).toBeVisible();
  // The page of the disconnected account says the mission no longer uses it.
  const missions = ines.getByTestId('account-missions');
  await expect(missions).toContainText(scenario.mission_name);
  await expect(missions).toContainText('Lost an account');

  // ── The mission page says which account is gone, and that it never comes back ──
  await ines.goto(`/missions/${scenario.mission_id}`);
  // Still running, on its other account: the state says an account was lost, nothing more.
  await expect(ines.getByTestId('mission-state')).toHaveText('Lost an account');
  // No banner: the account's own card says it, red and folded to one line.
  const lost = ines.getByTestId(`lost-account-${scenario.account_id}`);
  await expect(lost.getByTestId('lost-account-summary')).toHaveText(
    `“${accountName}” was disconnected by a user; calls through it are refused.`,
  );
  await expect(lost.getByText(/keeps running on its other accounts/)).toBeHidden();
  await lost.getByRole('button', { name: 'Show the details' }).click();
  await expect(lost.getByText(/keeps running on its other accounts/)).toBeVisible();
  await expect(lost).toContainText('until someone removes it from the mission in Edit mission');
  await snap(ines, 'mission-lost-an-account');

  // ── Edit mission: she removes it; the edit is a version ──────────────────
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
