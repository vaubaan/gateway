/**
 * From a first account to the agent's first governed call, walked (intent "Be led from
 * my first account to my first mission"). The install and the first access happen
 * before the browser reaches this page (handbook desktop-app, "Test the first-call
 * path"); this spec walks the rest on an instance, with a service that takes a pasted
 * key, and fails if the path changes:
 *
 * - a first account is connected like any other (spec §7.2): its labels, then its
 *   rules, then its page; nothing fills a mission in for it;
 * - from there the person is never stuck: the account's page offers "New mission",
 *   which opens the blank form with that account's card, as "+ Add an account" would
 *   (every label ticked, no name); the home offers "New mission" too;
 * - what a label allows is its users': until the account screen edits rights (Lot 6),
 *   the user's step is a control endpoint, after the connection;
 * - an account the person cannot use opens the blank form with nothing picked;
 * - the screens crossed are exactly the ones of the path.
 *
 * "Add it to my agent" is the line the page gives for Claude Code: the spec reads the
 * server's address and the header from that line alone and connects an MCP client with
 * them, as running the line does.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

import { connectAgent, type Agent } from './agent';
import { routeToInstance, setAccountLabels, signInAs } from './browser';
import { E2E_FIRST_CALL_USER, E2E_OTHER_USER, MOCK_GITHUB, PUBLIC_URL } from './instance';
import { labelTick } from './mission-pages';

const REPOSITORY = MOCK_GITHUB.repository;
const [OWNER, REPO] = REPOSITORY.split('/');
const ACCOUNT = 'First call org';
const MISSION = 'First call';

let agent: Agent | null = null;

test.beforeEach(async ({ context, request }) => {
  await routeToInstance(context);
  await signInAs(request, E2E_FIRST_CALL_USER);
});
test.afterEach(async () => {
  await agent?.close();
  agent = null;
});

async function freshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  await routeToInstance(context);
  return context.newPage();
}

/** The screens a page crosses, as paths, one entry per change. */
function screensOf(page: Page): string[] {
  const screens: string[] = [];
  page.on('framenavigated', (frame) => {
    if (frame !== page.mainFrame()) return;
    const { pathname } = new URL(frame.url());
    // Not screens: the sign-in's hops (the test's identity provider included) and the
    // address a form posts to, which answers with a redirect.
    if (pathname.startsWith('/auth/') || pathname === '/login' || pathname === '/authorize') return;
    if (pathname.startsWith('/accounts/connect/')) return;
    const screen = pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '<id>');
    if (screens.at(-1) !== screen) screens.push(screen);
  });
  return screens;
}

test('from a first account, connected like any other, to the first governed call through its page', async ({
  page,
  context,
  browser,
  request,
}) => {
  const screens = screensOf(page);

  // Where the setup leaves a person: the home of someone with nothing yet.
  await page.goto('/auth/login?return_to=/');
  await expect(page.getByTestId('now-steps')).toBeVisible();

  // ── Connect an account ───────────────────────────────────────────────────
  await page.getByTestId('now-steps').getByRole('link', { name: 'Connect an account' }).click();
  await page.getByTestId('service-github').getByRole('link').click();
  await page.getByLabel(/^Name/).fill(ACCOUNT);
  await page.getByLabel(/Fine-grained personal access token/).fill(MOCK_GITHUB.token);
  await page.getByLabel(/^Repository/).fill(REPOSITORY);
  await page.getByRole('button', { name: 'Check and connect' }).click();

  // A first account like any other: its labels, then its rules, nothing set in advance.
  await expect(page.getByTestId('connect-labels')).toBeVisible();
  // One step since Lot 6: the account page itself on its labels, ending on a note, no button.
  await expect(page.getByTestId('connect-labels').getByRole('link')).toHaveCount(0);
  // The account's page: no mission was filled in or created for it.
  await expect(page.getByRole('heading', { name: ACCOUNT, level: 1 })).toBeVisible();
  const missions = page.getByTestId('account-missions');
  await expect(missions).toContainText('No mission uses this account yet.');
  const accountId = /\/accounts\/([^/?#]+)/.exec(new URL(page.url()).pathname)?.[1] ?? null;
  expect(accountId).toBeTruthy();
  // The user sorts the account: every branch in "code", read at Careful, and the built-in
  // root (the whole repository: the branch list) read at Careful.
  await setAccountLabels(request, accountId ?? '', {
    labels: { code: { when: ['name *'], levels: { 'github.read-code': 'careful' } } },
    account: { 'github.read-meta': 'careful', 'github.read-repository': 'careful' },
  });

  // The home offers the next step too, "New mission", on the blank form.
  const home = await context.newPage();
  await home.goto('/');
  const steps = home.getByTestId('now-steps');
  await expect(steps).toContainText('An account you can use');
  await expect(steps.getByRole('link', { name: 'New mission' })).toHaveAttribute(
    'href',
    '/missions/new',
  );
  await home.close();

  // ── Create the mission, from the account's page ──────────────────────────
  await missions.getByRole('link', { name: 'New mission' }).click();
  // The blank form with this account's card, as "+ Add an account" would: every label
  // ticked, no name.
  await expect(page.getByRole('heading', { name: 'New mission', level: 1 })).toBeVisible();
  await expect(page.getByTestId('cards').getByRole('region')).toHaveCount(1);
  await expect(labelTick(page, `GitHub · ${ACCOUNT}`, 'code')).toBeChecked();
  await expect(labelTick(page, `GitHub · ${ACCOUNT}`, 'whole repository')).toBeChecked();
  await expect(page.getByLabel('Mission name')).toHaveValue('');
  await page.getByLabel('Mission name').fill(MISSION);
  await page.getByRole('button', { name: 'Create mission' }).click();
  const kit = page.getByTestId('created');
  await expect(kit.getByTestId('first-call-waiting')).toBeVisible();

  // ── Add it to my agent ───────────────────────────────────────────────────
  const line = (await kit.getByTestId('kit-claude-code').innerText()).replace(/\s+/g, ' ');
  // The line alone carries what the agent needs: the address and the key.
  const [, address] = /claude mcp add --transport http vaubaan '([^']+)'/.exec(line) ?? [];
  const [, key] = /--header 'Authorization: Bearer (vbn_live_[A-Za-z0-9_-]+)'/.exec(line) ?? [];
  expect(address).toBe(`${PUBLIC_URL}/mcp`);
  expect(key).toBeTruthy();
  agent = await connectAgent(key ?? '');
  await expect(kit.getByTestId('first-call-connected')).toBeVisible({ timeout: 15_000 });

  // ── First call ───────────────────────────────────────────────────────────
  const branches = await agent.call('github__list_branches', { owner: OWNER, repo: REPO });
  expect(branches).toMatchObject({ outcome: 'allowed' });
  await expect(kit.getByTestId('first-call-arrived')).toContainText('github__list_branches', {
    timeout: 15_000,
  });

  // The screens of the path, and no other: the home, the services, GitHub's form, the
  // account's page (its labels first, then "Connect"), the mission.
  expect(screens).toEqual([
    '/',
    '/accounts/new',
    '/accounts/new/github',
    '/accounts/<id>',
    '/missions/new',
  ]);

  // ── Someone else, given this account's link, gets the blank form ─────────
  // Not theirs, then an account that does not exist: nothing picked, nothing named.
  await signInAs(request, E2E_OTHER_USER);
  const bob = await freshPage(browser);
  await bob.goto('/auth/login?return_to=/');
  await expect(bob.getByText(E2E_OTHER_USER.email)).toBeVisible();
  for (const id of [accountId ?? '', '00000000-0000-4000-8000-000000000000']) {
    await bob.goto(`/missions/new?account=${encodeURIComponent(id)}`);
    await expect(bob.getByRole('heading', { name: 'New mission', level: 1 })).toBeVisible();
    await expect(bob.getByTestId('account-picker')).toHaveCount(0);
    await expect(bob.getByTestId('cards').getByRole('region')).toHaveCount(0);
    expect(await bob.content()).not.toContain(ACCOUNT);
  }
  await bob.context().close();
});
