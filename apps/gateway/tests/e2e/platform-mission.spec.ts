/**
 * "Have an agent prepare a mission" in a browser, against an ephemeral instance
 * with a simulated IdP (spec §4.1 bis, §4.2, §7.10; ADR
 * platform-management-is-a-plugin-on-the-execution-door).
 *
 * The person connects their Vaubaan account in one click — no field, nothing to
 * paste — reads on its page that it is theirs alone, creates the platform
 * management mission the page offers (the creation form prefilled with the
 * account's labels) and hands its key to an agent: the official MCP
 * client on `/mcp`, which reads the person's accounts with
 * `vaubaan__list_my_accounts` and is asked to wait for a yes before it
 * issues anything. A freshly connected Vaubaan account grants nothing until the
 * account screen's presets land (Lot 6): the setup gives its "account" label the old
 * Careful rights, as an owner would. Lot 6 makes this spec pass without that step. That Settings no longer lists Connected apps is a component test
 * (`tests/unit/app/settings-pages.test.tsx`).
 */
import { expect, test } from '@playwright/test';

import { connectAgent } from './agent';
import { routeToInstance, setAccountLabels, signInAs } from './browser';
import { E2E_PLATFORM_USER } from './instance';
import { createMission } from './mission-pages';

test.beforeEach(async ({ context, request }) => {
  await routeToInstance(context);
  await signInAs(request, E2E_PLATFORM_USER);
});

test('connect Vaubaan in one click, create the platform mission, and its key reads the accounts', async ({
  page,
  request,
}) => {
  await page.goto('/auth/login?return_to=/accounts/new/vaubaan');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Connect a Vaubaan account$/);
  // One click: no name, no field, nothing to paste.
  await expect(page.getByLabel('Name')).toHaveCount(0);
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();

  // The account page: hers alone, no "Share", the platform mission offered.
  await expect(page).toHaveURL(/\/accounts\/[^/]+$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Vaubaan$/);
  await expect(page.getByTestId('account-personal')).toContainText('yours alone');
  await expect(page.getByRole('link', { name: 'Share', exact: true })).toHaveCount(0);
  // The owner gives the account's "account" label its rights (Careful: reads run freely,
  // every write asks first). Until the presets land, a control endpoint does it.
  const accountId = new URL(page.url()).pathname.split('/').pop() ?? '';
  await setAccountLabels(request, accountId, {
    account: { read: 'careful', prepare: 'careful', rotate: 'careful', stop: 'careful' },
  });
  await page.reload();
  await page.getByRole('link', { name: 'Create the platform management mission' }).click();

  // The creation form, prefilled: the person sees it and may change it.
  await expect(page).toHaveURL(/\/missions\/new\?platform=/);
  await expect(page.getByTestId('platform-mission')).toContainText('its labels');
  await expect(page.getByLabel('Mission name')).toHaveValue('Platform management');
  const key = await createMission(page);

  // The agent holds the key and nothing else: the Vaubaan tools are its tools on /mcp.
  const agent = await connectAgent(key, 'planner');
  try {
    const tools = await agent.listTools();
    expect(tools).toContain('vaubaan__list_my_accounts');
    expect(tools).toContain('vaubaan__issue_mission');
    const listed = await agent.call('vaubaan__list_my_accounts', {});
    expect(listed.outcome).toBe('allowed');
    if (listed.outcome === 'allowed') expect(listed.text).toContain('"service": "vaubaan"');
    // Issuing is a write: at Careful, it asks the person first.
    const asked = await agent.call('vaubaan__issue_mission', {
      name: 'Nothing yet',
      accounts: [{ account_id: accountId, labels: ['*account'] }],
      expires_at: null,
    });
    expect(asked.outcome).toBe('refused');
    if (asked.outcome === 'refused') expect(asked.refusal.code).toBe('approval-required');
  } finally {
    await agent.close();
  }
});
