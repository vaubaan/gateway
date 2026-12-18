/**
 * Connecting an account with a token pasted by hand, the one way of
 * connecting these services (ADR one-place-to-authorize-services-token-first),
 * in a browser against the ephemeral instance. The services are mocked in
 * the launcher: nothing reaches a network.
 *
 *   - Supabase: a personal access token, with the guide its plugin declares,
 *     pasted, checked at the mocked Supabase; the account page says who it
 *     acts as. The token is never shown back.
 *   - Vercel: a token for a team or for one project, chosen by a radio that
 *     shows only that alternative's steps and field; a project token is
 *     checked against that project and the account is named after it.
 *
 * GitHub's guide and its classic-token refusal, and Railway's workspace token, are below
 * the browser: `tests/integration/accounts/token-connect.test.ts`, the plugins' own
 * `credential.test.ts`; GitHub's paste form runs in `cutover-smoke.spec.ts`.
 *
 * `E2E_V5_PK_SHOTS` names a folder: the connect pages are captured there at
 * 1440×900 and 390 px wide, light and dark (design review).
 */
import { randomBytes } from 'node:crypto';

import { expect, test, type Page } from '@playwright/test';

import { routeToInstance, signInAs, upstreamLog } from './browser';
import { E2E_TOKEN_USER, MOCK_VERCEL_PROJECT } from './instance';

test.beforeEach(async ({ context, request }) => {
  await routeToInstance(context);
  await signInAs(request, E2E_TOKEN_USER);
});

/**
 * A new connection lands on the connect flow's two steps, the labels then the rules
 * (spec §7.2), a first account like any other; "Connect" on the rules leads to the
 * account's page.
 */
async function openTheNewAccount(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/accounts\/[^/?#]+\?connect=labels/);
  // One step since Lot 6: the account page on its labels, ending on "Connect".
  await page.getByTestId('connect-labels').getByRole('link', { name: 'Connect' }).click();
  await expect(page).toHaveURL(/\/accounts\/[^/?#]+$/);
}

async function signIn(page: Page, returnTo = '/accounts'): Promise<void> {
  await page.goto(`/auth/login?return_to=${returnTo}`);
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: '390', width: 390, height: 844 },
] as const;

/** Captures the page in both widths and both themes when a folder is named. */
async function captureAll(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_V5_PK_SHOTS;
  if (!dir) return;
  const url = page.url();
  for (const theme of ['light', 'dark'] as const) {
    await page
      .context()
      .addCookies([{ name: 'vaubaan_theme', value: theme, url: new URL(url).origin }]);
    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(url);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await page.screenshot({
        path: `${dir}/${name}-${viewport.name}-${theme}.png`,
        fullPage: true,
      });
    }
  }
  await page.context().clearCookies({ name: 'vaubaan_theme' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(url);
}

test('Supabase: the token is the way, guided, checked, never shown back', async ({
  page,
  request,
}) => {
  await signIn(page);
  // The picker says how: a token to paste. Typing part of its name leaves it alone in the list.
  await page.goto('/accounts/new');
  await page.getByRole('searchbox', { name: 'Search services' }).fill('supa');
  await expect(page.getByTestId('service-github')).toHaveCount(0);
  const card = page.getByTestId('service-supabase');
  await expect(card).toContainText('paste: personal access token');
  await card.click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Connect a Supabase account$/);
  const guide = page.getByTestId('token-guide');
  await expect(guide.getByRole('heading', { name: 'Create the token at Supabase' })).toBeVisible();
  await expect(
    guide.getByRole('link', { name: 'Open the token page at Supabase' }),
  ).toHaveAttribute('href', 'https://supabase.com/dashboard/account/tokens');
  // The permissions come from the plugin's declaration, by name and access, without their tools.
  const permissions = page.getByTestId('token-permissions');
  await expect(permissions).toContainText('Database');
  await expect(permissions).toContainText('Edge Functions');
  await expect(guide).toContainText('Choose an expiry of about 90 days');
  await expect(page.getByText('A shared service account is fine')).toBeVisible();
  await captureAll(page, 'connect-supabase-token');

  const token = `sbp_fc${randomBytes(20).toString('hex')}`;
  await page.getByLabel(/Personal access token/).fill(token);
  await page.getByRole('button', { name: 'Check and connect' }).click();

  // The account page: who the token acts as, the token itself nowhere.
  await openTheNewAccount(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Supabase$/);
  await page.getByRole('button', { name: 'Show details' }).click();
  await expect(page.getByTestId('account-facts')).toContainText('acts as Acme');
  await expect(page.getByTestId('account-facts')).toContainText('no expiry known');
  expect(await page.content()).not.toContain(token);
  await expect(page.getByText('abcdefghijklmnopqrst')).toBeVisible();
  // supabase is SDK 6: its default rules put each project in main or preview at connection
  // (the first card, preview, opens unfolded). Its rights: main's card, which holds the
  // project, opened at Careful, one group unfolded, kept for design review.
  const rights = page.getByTestId('label-rights-main');
  await rights.getByTestId('rights-toggle').click();
  await rights.getByTestId('set-all-careful').click();
  await rights
    .locator('[data-testid^="rights-group-"]')
    .first()
    .getByTestId('group-toggle')
    .click();
  await expect(rights.getByTestId('right-line').first()).toBeVisible();
  const shots = process.env.E2E_V5_SCREENSHOT_DIR;
  if (shots) {
    await rights.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}/supabase-account-group.png` });
  }

  const log = await upstreamLog(request);
  expect(log.calls.some((c) => c.url === 'https://api.supabase.com/v1/organizations')).toBe(true);
});

test('Vercel: one project or the team, the narrowest first; a project token named by its project', async ({
  page,
  request,
}) => {
  await signIn(page);
  await page.goto('/accounts/new/vercel');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Connect a Vercel account$/);
  // The (i) of the header says what connecting involves, and leads to the connect guide.
  await page.getByTestId('page-doc-link').click();
  await expect(page.getByTestId('doc-hint').first()).toContainText(/paste it once/);
  await expect(page.getByTestId('doc-hint-link').first()).toHaveAttribute(
    'href',
    /\/plugins\/vercel#connect$/,
  );
  await page.keyboard.press('Escape');
  const guide = page.getByTestId('token-guide');
  const team = page.getByTestId('token-alternative-team');
  const project = page.getByTestId('token-alternative-project');

  // The narrowest key first (ADR one-place-to-authorize-services-token-first, 2026-11-14):
  // one project is checked, its step and field show, the team's do not.
  await expect(project).toBeChecked();
  await expect(guide.getByText(/copy the Project ID/)).toBeVisible();
  await expect(guide.getByText(/copy the Team ID/)).toBeHidden();
  await expect(page.getByLabel(/Project ID/)).toBeVisible();
  await expect(page.getByLabel(/Team ID/)).toBeHidden();

  await team.check();
  await expect(guide.getByText(/copy the Team ID/)).toBeVisible();
  await expect(guide.getByText(/copy the Project ID/)).toBeHidden();
  await expect(page.getByLabel(/Project ID/)).toBeHidden();

  await project.check();
  await captureAll(page, 'connect-vercel-project-token');
  await project.check(); // captureAll reloads the page: choose again

  const token = `vcp_${randomBytes(16).toString('hex')}`;
  await page.getByLabel(/Access token/).fill(token);
  await page.getByLabel(/Project ID/).fill(MOCK_VERCEL_PROJECT);
  await page.getByRole('button', { name: 'Check and connect' }).click();

  await openTheNewAccount(page);
  // The page opens on the account's top level, in Vercel's word: never the service alone.
  await expect(page.locator('main')).toContainText('Vercel · project site · ');
  await page.getByRole('button', { name: 'Show details' }).click();
  await expect(page.getByTestId('account-facts')).toContainText('acts as the site project');
  expect(await page.content()).not.toContain(token);

  // vercel is SDK 6: its default rules are written at connection, no rights yet. The project
  // in projects, its production in protected, its preview and development in work.
  const editor = page.getByTestId('sorting-editor');
  await expect(editor).not.toContainText('No rule yet');
  await expect(editor.getByTestId('rule')).toHaveCount(3);
  await expect(editor).toContainText('grants nothing yet');
  // The built-in root label ("team" on Vercel) decides only the calls that name no project:
  // browsing the team, looking up docs and domain prices. A deploy lands on an environment of
  // a project (vercel 6.0.0), so root offers no deploy.
  const rights = editor.getByTestId('label-rights-root');
  await rights.getByTestId('rights-toggle').click();
  await rights.getByTestId('set-all-trusting').click();
  // Its rows are the team's two actions (SDK 6 lists actions, one row each), and nothing of a
  // project's.
  const groups = rights.locator('[data-testid^="rights-group-"]');
  await expect(groups).toHaveCount(2);
  expect(
    await groups.evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-testid'))),
  ).toEqual(['rights-group-vercel.read-account', 'rights-group-vercel.read-public']);
  const browse = rights.getByTestId('rights-group-vercel.read-account');
  await browse.getByTestId('group-toggle').click();
  await expect(browse.getByTestId('right-line').first()).toBeVisible();
  await expect(rights.getByTestId('rights-group-vercel.deploy')).toHaveCount(0);
  await expect(rights.locator('[data-risk$=".deploy"]')).toHaveCount(0);

  const log = await upstreamLog(request);
  const projectReads = log.calls.filter((c) =>
    c.url.includes(`/v9/projects/${MOCK_VERCEL_PROJECT}`),
  );
  expect(projectReads.length).toBeGreaterThan(0);
  expect(projectReads.every((c) => !c.url.includes('teamId='))).toBe(true);
});
