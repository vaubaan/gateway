/**
 * From a first account to the agent's first governed call, counted (intent "Count six
 * actions from the download to the first call"; plate 7 of the 2026-11-19 research).
 *
 * The six actions of a person: install the app, first access (the key, then an email
 * and a password), connect an account, create the mission, add it to my agent, first
 * call. The first two happen before the browser reaches this page (handbook
 * desktop-app, "Test the first-call path"); this spec walks the four others on an
 * instance, with a service that takes a pasted key, and fails if the path changes:
 *
 * - each action is counted where the person does it, and the total with the two
 *   outside must stay at six;
 * - a first account is connected like any other (spec §7.2): its labels, then its
 *   rules, then its page; nothing fills a mission in for it;
 * - from there the person is never stuck: the home offers "New mission", which opens
 *   the blank form (intent "Be led from my first account to my first mission");
 * - the screens crossed are exactly the ones of the path.
 *
 * "Add it to my agent" is the line the page gives for Claude Code: the spec reads the
 * server's address and the header from that line alone and connects an MCP client with
 * them, as running the line does.
 */
import { expect, test, type Page } from '@playwright/test';

import { connectAgent, type Agent } from './agent';
import { routeToInstance, signInAs } from './browser';
import { E2E_FIRST_CALL_USER, MOCK_GITHUB, PUBLIC_URL } from './instance';
import { includeWithTrustLevels } from './mission-pages';

/** What a person does before the browser shows the home: install, then first access. */
const ACTIONS_BEFORE_THE_HOME = ['install the app', 'first access'] as const;
const MOST_ACTIONS = 6;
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

test('from a first account, connected like any other, to the first governed call in four actions, six with the install and the setup', async ({
  page,
}) => {
  const actions: string[] = [...ACTIONS_BEFORE_THE_HOME];
  const screens = screensOf(page);

  // Where the setup leaves a person: the home of someone with nothing yet.
  await page.goto('/auth/login?return_to=/');
  await expect(page.getByTestId('now-steps')).toBeVisible();

  // ── 3. Connect an account ────────────────────────────────────────────────
  actions.push('connect an account');
  await page.getByTestId('now-steps').getByRole('link', { name: 'Connect an account' }).click();
  await page.getByTestId('service-github').getByRole('link').click();
  await page.getByLabel(/^Name/).fill(ACCOUNT);
  await page.getByLabel(/Fine-grained personal access token/).fill(MOCK_GITHUB.token);
  await page.getByLabel(/^Repository/).fill(REPOSITORY);
  await page.getByRole('button', { name: 'Check and connect' }).click();

  // A first account like any other: its labels, then its rules, nothing set in advance.
  await expect(page.getByTestId('connect-labels')).toBeVisible();
  await page.getByTestId('connect-labels').getByRole('link', { name: 'Next' }).click();
  await page.getByTestId('connect-rules').getByRole('link', { name: 'Connect' }).click();
  // The account's page: no mission was filled in or created for it.
  await expect(page.getByRole('heading', { name: ACCOUNT, level: 1 })).toBeVisible();
  await expect(page.getByTestId('account-missions')).toContainText('No mission uses this account');

  // ── 4. Create the mission ────────────────────────────────────────────────
  actions.push('create the mission');
  // The home, one click away in the navigation, offers the next step: "New mission".
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Now' }).click();
  const steps = page.getByTestId('now-steps');
  await expect(steps).toContainText('An account you can use');
  const newMission = steps.getByRole('link', { name: 'New mission' });
  await expect(newMission).toHaveAttribute('href', '/missions/new');
  await newMission.click();
  // The blank form: nothing filled in for the account.
  await expect(page.getByRole('heading', { name: 'New mission', level: 1 })).toBeVisible();
  await expect(page.getByTestId('cards').getByRole('region')).toHaveCount(0);
  await page.getByLabel('Mission name').fill(MISSION);
  await includeWithTrustLevels(page, `GitHub · ${ACCOUNT}`, { Read: 'Careful' });
  await page.getByRole('button', { name: 'Create mission' }).click();
  const kit = page.getByTestId('created');
  await expect(kit.getByTestId('first-call-waiting')).toBeVisible();

  // ── 5. Add it to my agent ────────────────────────────────────────────────
  actions.push('add it to my agent');
  const line = (await kit.getByTestId('kit-claude-code').innerText()).replace(/\s+/g, ' ');
  // The line alone carries what the agent needs: the address and the key.
  const [, address] = /claude mcp add --transport http vaubaan '([^']+)'/.exec(line) ?? [];
  const [, key] = /--header 'Authorization: Bearer (vbn_live_[A-Za-z0-9_-]+)'/.exec(line) ?? [];
  expect(address).toBe(`${PUBLIC_URL}/mcp`);
  expect(key).toBeTruthy();
  agent = await connectAgent(key ?? '');
  await expect(kit.getByTestId('first-call-connected')).toBeVisible({ timeout: 15_000 });

  // ── 6. First call ────────────────────────────────────────────────────────
  actions.push('first call');
  const branches = await agent.call('github__list_branches', { owner: OWNER, repo: REPO });
  expect(branches.outcome).toBe('allowed');
  await expect(kit.getByTestId('first-call-arrived')).toContainText('github__list_branches', {
    timeout: 15_000,
  });

  expect(actions).toEqual([
    'install the app',
    'first access',
    'connect an account',
    'create the mission',
    'add it to my agent',
    'first call',
  ]);
  expect(actions.length).toBeLessThanOrEqual(MOST_ACTIONS);
  // The screens of the path, and no other: the home, the services, GitHub's form, the
  // account's labels and rules, its page, the home again, the mission.
  expect(screens).toEqual([
    '/',
    '/accounts/new',
    '/accounts/new/github',
    '/accounts/<id>/labels',
    '/accounts/<id>',
    '/',
    '/missions/new',
  ]);
});
