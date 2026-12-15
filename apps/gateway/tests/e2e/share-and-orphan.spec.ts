/**
 * "Share, then remove it" in a browser, against an ephemeral instance with a
 * simulated IdP (spec §7.3, §7.8, §4.2 "Accounts" / "Shared with you" /
 * "Administration", §2.3 "orphaned" / "unowned").
 *
 * Ines owns a GitHub account. She shares it with Joan through the "Share"
 * dialog: who, nothing else, the whole account. Joan finds it under "Shared
 * with you" on her Accounts page, issues a mission on it, and an MCP client
 * holding that mission's token reads a file through the door. Ines removes the
 * share, which is asked first: the same client is refused `mission-inactive`
 * (orphaned), and Joan sees why her mission stopped. Ines shares again: the
 * dialog names the mission it brings back; the state was derived, never
 * stored, so the same client with the same token is served again and Joan's
 * mission reads active.
 *
 * The second test is the ownership loop through its dialogs and forms: transfer
 * to a team, the team empties, the administrator names an owner. The rules are
 * `tests/integration/authority/ownership.test.ts` and `handlers.test.ts`.
 *
 * The third is a disconnection under a two-account mission, through its dialog:
 * the mission's page says which account is gone, and "Remove from mission" is an
 * edit (ADR orphaned-missions-and-ownerless-connections, amendment 2026-10-21).
 * What the door answers on each account is
 * `tests/integration/authority/revoked-account-drops-its-part.test.ts`.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

import { connectAgent, type Agent } from './agent';
import {
  passSecondFactor,
  routeToInstance,
  seedShareScenario,
  setAccountLabels,
  signInAs,
} from './browser';
import { controlUrl, E2E_OPERATOR, E2E_SHARE_OWNER, E2E_SHARE_TARGET } from './instance';
import { addAccount, createMission, labelTick } from './mission-pages';

type User = typeof E2E_SHARE_OWNER | typeof E2E_SHARE_TARGET | typeof E2E_OPERATOR;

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

/** "Remove" on the one access of the account, confirmed in the dialog that says what stops. */
async function removeAccess(page: Page, missionsStopped: number): Promise<void> {
  await page.getByRole('button', { name: `Remove the access of ${E2E_SHARE_TARGET.name}` }).click();
  const confirm = page.getByTestId('remove-access-dialog');
  await expect(confirm).toContainText(
    missionsStopped === 1
      ? 'the 1 mission that uses it stops at once'
      : 'none of their missions uses it today',
  );
  await confirm.getByRole('button', { name: 'Remove access' }).click();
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

test('share the account, issue on it, revoke the share: the mission is orphaned; share again: it is restored', async ({
  browser,
  request,
}) => {
  const accountName = 'ines-org';
  const { account_id: accountId } = await seedShareScenario(request, accountName);
  // Ines sorts her branches into two labels: one that reads, one that also ships.
  await setAccountLabels(request, accountId, {
    labels: {
      release: { when: ['name release-*'], levels: { read: 'careful', ship: 'careful' } },
      docs: { when: ['name *'], levels: { read: 'careful' } },
    },
  });

  // ── The owner shares ────────────────────────────────────────────────────
  const ines = await browserOf(browser, request, E2E_SHARE_OWNER, `/accounts/${accountId}`);
  await expect(ines.getByRole('heading', { name: accountName, level: 1 })).toBeVisible();
  // Nobody but its owner holds it yet.
  const access = ines.getByTestId('who-has-access');
  await expect(access.getByRole('row')).toHaveCount(2);
  await ines.getByRole('link', { name: 'Share', exact: true }).click();
  const dialog = ines.getByTestId('share-dialog');
  await expect(dialog.getByRole('heading', { name: `Share ${accountName}` })).toBeVisible();
  // The page of the account stays under the dialog (hidden from assistive technology while
  // the modal dialog is open).
  await expect(
    ines.getByRole('heading', { name: accountName, level: 1, includeHidden: true }),
  ).toBeAttached();
  // The dialog asks who, and nothing else: a share gives the whole account.
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await expect(dialog).toContainText('use the whole account in their missions');
  await snap(ines, 'share-dialog');

  await dialog.getByLabel('Email').fill(E2E_SHARE_TARGET.email);
  await dialog.getByRole('button', { name: 'Share', exact: true }).click();

  await expect(ines).toHaveURL(new RegExp(`/accounts/${accountId}\\?notice=`));
  await expect(ines.getByText('Account shared', { exact: true })).toBeVisible();
  await expect(
    ines.getByText(`${E2E_SHARE_TARGET.email} may now use this account in their missions`),
  ).toBeVisible();
  // "Who has access" lists her, with no permission count.
  const shareRow = access.getByRole('row').filter({ hasText: E2E_SHARE_TARGET.name });
  await expect(shareRow).toBeVisible();
  await expect(access).not.toContainText(/\d+ of \d+/);
  await snap(ines, 'account-shares');

  // ── The beneficiary reads what she received ─────────────────────────────
  // What she received is a region of Accounts: the account, whole.
  const joan = await browserOf(browser, request, E2E_SHARE_TARGET, '/accounts');
  await expect(joan.getByRole('heading', { name: /^Shared with you/ })).toBeVisible();
  const shared = joan.getByTestId('shared-with-you');
  const received = shared.getByRole('row').filter({ hasText: accountName });
  await expect(received).toContainText(E2E_SHARE_OWNER.email);
  await expect(received).not.toContainText(/\d+ of \d+/);
  await snap(joan, 'shares-received');
  // A co-owner through a share: she owns none of her own, and the account's page opens for
  // her, its rules one click away; its identity and key stay with its holder: no Disconnect,
  // no Reconnect, no Transfer.
  await expect(joan.getByTestId('accounts-yours')).toHaveCount(0);
  const page = await joan.goto(`/accounts/${accountId}`);
  expect(page?.status()).toBe(200);
  await expect(joan.getByRole('heading', { name: accountName, level: 1 })).toBeVisible();
  await expect(joan.getByTestId('disconnect-account')).toHaveCount(0);
  await expect(joan.getByRole('link', { name: 'Reconnect' })).toHaveCount(0);
  await expect(joan.getByRole('button', { name: 'Transfer ownership' })).toHaveCount(0);
  // A co-owner through the share edits its labels on the same page.
  await expect(joan.getByTestId('sorting-editor')).toBeVisible();
  await expect(
    joan.getByRole('heading', { name: 'Labels and the rules that fill them', level: 2 }),
  ).toBeVisible();
  // Holding it is enough to share it on: Share on her row opens the dialog, closing back to it.
  await joan.goto('/accounts');
  await received.getByTestId('share-on').click();
  await expect(joan.getByTestId('share-dialog')).toBeVisible();
  await joan.goto('/accounts');

  // ── …and issues a mission on it ─────────────────────────────────────────
  await joan.goto('/missions/new');
  await joan.getByLabel('Mission name').fill('Read ines-org');
  await addAccount(joan, `GitHub · ${accountName}`, { labels: ['docs'] });
  // She may pick what its owner may: every label of the account, nothing held back.
  await expect(labelTick(joan, `GitHub · ${accountName}`, 'release')).toBeEnabled();
  await expect(labelTick(joan, `GitHub · ${accountName}`, 'whole repository')).toBeEnabled();
  const token = await createMission(joan);

  const executor = (agent = await connectAgent(token));
  const read = () =>
    executor.call('github__get_file_contents', { owner: 'acme', repo: 'app', path: 'README.md' });
  expect(await read()).toMatchObject({ outcome: 'allowed' });

  // ── The owner revokes the share ─────────────────────────────────────────
  // The page names the mission that runs on her account, though it is not hers to open.
  await ines.goto(`/accounts/${accountId}`);
  const missions = ines.getByTestId('account-missions');
  await expect(missions).toContainText('Read ines-org');
  await expect(missions).toContainText(E2E_SHARE_TARGET.email);
  await expect(missions.getByRole('link', { name: 'Read ines-org' })).toHaveCount(0);
  // No permission count or "ask first" tally: the line says who, where and in what state.
  await expect(missions).not.toContainText(/\d+ permissions?\b|ask first/);
  // Removing is asked first, and says what stops.
  await removeAccess(ines, 1);
  await expect(ines.getByText('Share removed', { exact: true })).toBeVisible();
  await expect(
    ines.getByText(
      '1 mission that depended on it is stopped and refuses every call, until the account is shared again.',
    ),
  ).toBeVisible();
  await expect(access.getByRole('row')).toHaveCount(2);

  // ── The executor is refused, with the reason ────────────────────────────
  const after = await read();
  if (after.outcome !== 'refused') throw new Error('the orphaned mission still answered');
  expect(after.refusal).toMatchObject({ code: 'mission-inactive', status: 'orphaned' });
  expect(after.refusal.hint).toContain('orphaned');

  // ── The beneficiary sees it ─────────────────────────────────────────────
  await joan.goto('/missions');
  await expect(joan.getByRole('row').filter({ hasText: 'Read ines-org' })).toContainText(
    'Needs an owner',
  );
  await joan.goto('/accounts');
  await expect(joan.getByTestId('shared-with-you')).toHaveCount(0);
  await expect(joan.getByTestId('accounts-empty')).toBeVisible();
  // Her mission page says why, that it can come back, and still lets her close it.
  await joan.goto('/missions');
  await joan.getByRole('link', { name: 'Read ines-org' }).click();
  await expect(joan.getByTestId('mission-state')).toHaveText('Needs an owner');
  const orphaned = joan.getByTestId('orphan-callout');
  await expect(orphaned).toContainText(
    'Needs an owner: you no longer hold the accounts this mission uses',
  );
  await expect(orphaned).toContainText(`You no longer hold the account “${accountName}”`);
  await expect(orphaned).toContainText(/serves calls again as soon as you hold the account again/);
  // She can still stop it; nothing that would be refused is offered (no key can be made now).
  await joan.getByTestId('mission-menu').click();
  await expect(joan.getByRole('menuitem', { name: 'Stop the mission' })).toBeVisible();
  await joan.keyboard.press('Escape');
  await expect(
    joan.getByTestId('team-section').getByRole('button', { name: 'Replace my key' }),
  ).toHaveCount(0);
  await snap(joan, 'mission-orphaned');
  const missionUrl = joan.url();

  // ── The owner shares again: the mission is restored ─────────────────────
  // The stopped mission is on the page of the account, with why.
  await expect(missions).toContainText('Needs an owner');
  await ines.getByRole('link', { name: 'Share', exact: true }).click();
  await dialog.getByLabel('Email').fill(E2E_SHARE_TARGET.email);
  await dialog.getByRole('button', { name: 'Share', exact: true }).click();
  // Nothing is shared yet: the dialog names the mission the share would bring back.
  const confirm = ines.getByTestId('share-confirm');
  await expect(
    confirm.getByRole('heading', { name: 'Share and bring a stopped mission back?' }),
  ).toBeVisible();
  await expect(ines.getByTestId('share-restores')).toContainText('Read ines-org');
  await expect(ines.getByTestId('share-restores')).toContainText(E2E_SHARE_TARGET.email);
  expect(await read()).toMatchObject({ outcome: 'refused' });
  await snap(ines, 'share-dialog-restores');
  // She may still change who: the dialog is as she posted it.
  await confirm.getByRole('button', { name: 'Change who' }).click();
  await expect(dialog.getByLabel('Email')).toHaveValue(E2E_SHARE_TARGET.email);
  await dialog.getByRole('button', { name: 'Share', exact: true }).click();
  await confirm.getByRole('button', { name: 'Share and bring it back' }).click();
  await expect(ines.getByText('Account shared', { exact: true })).toBeVisible();
  await expect(
    ines.getByText(
      '1 mission is covered again on this account and serves calls through it from now on, with its limits as they were.',
    ),
  ).toBeVisible();

  // The same client, the same token: no new mission, no new kit.
  expect(await read()).toMatchObject({ outcome: 'allowed' });

  await joan.goto('/missions');
  const restored = joan.getByRole('row').filter({ hasText: 'Read ines-org' });
  await expect(restored).toContainText('running');
  await expect(restored).not.toContainText('Needs an owner');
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
  // Both acts of the owner are in the creator's record.
  await expect(joan.getByText('left a mission without an owner').first()).toBeVisible();
  await expect(joan.getByText('brought a mission back').first()).toBeVisible();

  // ── The owner revokes the share again, then closes the orphaned mission ──
  await ines.goto(`/accounts/${accountId}`);
  await expect(missions).toContainText('Read ines-org');
  await expect(missions).not.toContainText('Needs an owner');
  await removeAccess(ines, 1);
  await expect(ines.getByText('Share removed', { exact: true })).toBeVisible();
  await expect(missions).toContainText('Needs an owner');
  await expect(missions).toContainText(E2E_SHARE_TARGET.email);
  await expect(missions).toContainText('its creator no longer holds the accounts it uses');
  await snap(ines, 'account-orphaned-missions');
  await missions.getByRole('button', { name: 'Close mission Read ines-org' }).click();
  const closing = ines.getByRole('dialog').filter({ hasText: 'Close Read ines-org?' });
  await closing.getByRole('textbox').fill('Read ines-org');
  await snap(ines, 'account-close-orphaned-confirm');
  await closing.getByRole('button', { name: 'Close mission', exact: true }).click();
  // Closed for good: it is no longer among the missions that run or wait, only among the ended ones.
  await expect(missions).not.toContainText('Needs an owner');
  await missions.getByRole('button', { name: 'Show the 1 that ended' }).click();
  await expect(missions).toContainText('stopped');
  // Revoked for good: the client is refused, and sharing again brings nothing back.
  expect(await read()).toMatchObject({ outcome: 'refused' });
  await joan.goto(missionUrl);
  await expect(joan.getByTestId('mission-state')).toHaveText('stopped');
  await ines.getByRole('link', { name: 'Share', exact: true }).click();
  await dialog.getByLabel('Email').fill(E2E_SHARE_TARGET.email);
  await dialog.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(ines.getByText('Account shared', { exact: true })).toBeVisible();
  await expect(ines.getByTestId('share-confirm')).toHaveCount(0);
  expect(await read()).toMatchObject({ outcome: 'refused' });

  // ── Disconnecting the account says what becomes of the access at the service ──
  await ines.goto(`/accounts/${accountId}`);
  await ines.getByTestId('disconnect-account').click();
  const disconnecting = ines.getByRole('dialog').filter({ hasText: `Disconnect ${accountName}?` });
  // A pasted token is not deleted at GitHub by the gateway: the owner is told so first.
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
  // A disconnected account takes no owner act any more.
  await expect(ines.getByRole('link', { name: 'Share', exact: true })).toHaveCount(0);
  await expect(ines.getByRole('link', { name: 'Reconnect' })).toHaveCount(0);
  // The list of accounts keeps it, out of the way: under the table, closed, one click from sight.
  await ines.goto('/accounts');
  await expect(
    ines.getByText('None of your accounts is connected.', { exact: false }),
  ).toBeVisible();
  const listed = ines.getByRole('link', { name: accountName, exact: true });
  await expect(listed).toHaveCount(0);
  const disconnectedList = ines.getByTestId('accounts-disconnected');
  await disconnectedList
    .getByRole('button', { name: /^Show the \d+ disconnected accounts?$/ })
    .click();
  await expect(listed).toBeVisible();
});

test('transfer to a group; the group empties; the operator reassigns the account', async ({
  browser,
  request,
}) => {
  const accountName = 'ines-team-org';
  const group = 'ines-team';
  const { account_id: accountId } = await seedShareScenario(request, accountName);

  // ── The administrator keeps a local team ────────────────────────────────
  const ops = await browserOf(browser, request, E2E_OPERATOR, '/admin/groups');
  await expect(ops.getByRole('heading', { name: 'Teams', level: 1 })).toBeVisible();
  await ops.getByRole('button', { name: 'Add a local team' }).click();
  await ops.getByLabel('Name of the new team').fill(group);
  await ops.getByRole('button', { name: 'Create' }).click();
  await expect(ops.getByText(`Team “${group}” created`)).toBeVisible();
  // A local team is open: its members, and the field that adds one.
  const team = ops.locator(`[data-team="${group}"]`);
  await expect(team).toContainText('Nobody is in this team.');
  await team.getByLabel(/^Add someone/).fill(E2E_SHARE_OWNER.email);
  await team.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(ops.getByText(`${E2E_SHARE_OWNER.email} added to “${group}”`)).toBeVisible();
  await snap(ops, 'admin-groups');

  // ── The owner transfers her account to it ───────────────────────────────
  const ines = await browserOf(browser, request, E2E_SHARE_OWNER, `/accounts/${accountId}`);
  await ines.getByRole('button', { name: 'Transfer ownership' }).click();
  // The transfer is asked first, with what it gives the team.
  const transfer = ines.getByTestId('transfer-dialog');
  await transfer.getByLabel('Team').selectOption({ label: group });
  await expect(transfer).toContainText(`Every member of the ${group} team, now and later`);
  await transfer.getByRole('button', { name: 'Transfer ownership' }).click();
  await expect(ines.getByText(`Transferred to the ${group} team`)).toBeVisible();
  await expect(ines.getByText(`owned by the ${group} team (you)`)).toBeVisible();

  // ── The team loses its only member ──────────────────────────────────────
  await ops.goto('/admin/groups');
  await ops.getByRole('button', { name: `Remove ${E2E_SHARE_OWNER.email} from ${group}` }).click();
  // Asked first: the dialog says what the person loses.
  const removing = ops.getByRole('dialog').filter({ hasText: `from ${group}?` });
  await expect(removing).toContainText('the accounts the team owns have no owner left');
  await removing.getByRole('button', { name: 'Remove from the team' }).click();
  await expect(ops.getByText('1 account has no owner left', { exact: false })).toBeVisible();
  // The team that owns an account and has nobody left is the exception of its row.
  await expect(ops.getByRole('row').filter({ hasText: group }).first()).toContainText(
    'Nobody left',
  );

  // ── The administrator names a new owner ─────────────────────────────────
  // Setup says so, and leads there.
  await ops.goto('/admin');
  // …to the last region of Accounts, which only an administrator sees.
  await ops.getByTestId('setup-ownerless').getByRole('link', { name: 'Name an owner' }).click();
  await expect(ops).toHaveURL(/\/accounts#without-owner$/);
  await expect(ops.getByRole('heading', { name: 'Accounts without owner' })).toBeVisible();
  const ownerless = ops.getByRole('row').filter({ hasText: accountName });
  await expect(ownerless).toContainText(`the ${group} team`);
  await expect(ownerless).toContainText('Needs an owner');
  await snap(ops, 'accounts-without-owner');
  await ops.getByLabel(/^Email/).fill(E2E_SHARE_OWNER.email);
  await ops.getByRole('button', { name: 'Name an owner' }).click();
  await expect(ops.getByText(`${accountName} has a new owner`)).toBeVisible();
  // Every account has an owner again: the region is gone.
  await expect(ops.getByTestId('ownerless-accounts-section')).toHaveCount(0);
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
  // ── The owner disconnects the GitHub account ────────────────────────────
  const ines = await browserOf(
    browser,
    request,
    E2E_SHARE_OWNER,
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
  await expect(missions).not.toContainText('Needs an owner');

  // ── The mission page says which account is gone, and that it never comes back ──
  await ines.goto(`/missions/${scenario.mission_id}`);
  await expect(ines.getByTestId('orphan-callout')).toHaveCount(0);
  // No banner: the account's own card says it, red and folded to one line.
  const lost = ines.getByTestId(`lost-account-${scenario.account_id}`);
  await expect(lost.getByTestId('lost-account-summary')).toHaveText(
    `“${accountName}” was disconnected by its owner; calls through it are refused.`,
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
