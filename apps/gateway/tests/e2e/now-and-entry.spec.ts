/**
 * The pages around the application, in a browser against the ephemeral instance:
 * a refused form that keeps what was typed (no script), "not found" inside and
 * outside the shell, and the refusal of a forwarded request URL in the theme the
 * person chose.
 *
 * The words of the sign-in page and of the first run are component tests
 * (`tests/unit/app/sign-in-and-first-run.test.tsx`); what waits and what runs on
 * the home is exercised where it happens: by "cutover smoke" and "approve an action".
 */
import { expect, test, type Page } from '@playwright/test';

import { routeToInstance, signInAs } from './browser';
import { PUBLIC_URL } from './instance';

/** Somebody no other spec signs in as: they use no account and created nothing. */
const NEWCOMER = { sub: 'idp|nora', email: 'nora@example.com', name: 'Nora Lindqvist' } as const;

/** Keeps a screenshot of a step when `E2E_V5_SCREENSHOT_DIR` names a folder (design review). */
async function snap(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_V5_SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test.beforeEach(async ({ context, request }) => {
  await routeToInstance(context);
  await signInAs(request, NEWCOMER);
});

/** Signs the newcomer in and waits for the home: the next navigation starts from a settled page. */
async function signIn(page: Page): Promise<void> {
  await page.goto('/auth/login?return_to=/');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}

test('a form that refuses a key keeps what was typed, marks the field and says its shape again', async ({
  page,
}) => {
  await signIn(page);
  await page.goto('/accounts/new/stripe');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Connect a Stripe account');
  const name = page.getByLabel(/^Name/);
  const testKey = page.getByLabel(/^Test-mode secret key/);
  await name.fill('Acme billing sandbox');
  await testKey.fill('not-a-stripe-key');
  await page.getByRole('button', { name: 'Check and connect' }).click();

  // Back on the same form, with why at the top…
  await expect(page).toHaveURL(/\/accounts\/new\/stripe\?notice=/);
  await expect(page.getByTestId('notice')).toContainText('Not connected');
  // …what was typed still there — except the key, which is never kept…
  await expect(name).toHaveValue('Acme billing sandbox');
  await expect(testKey).toHaveValue('');
  expect(await page.content()).not.toContain('not-a-stripe-key');
  // …the field in error marked, and the shape it expects said again under it.
  await expect(testKey).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel(/^Live-mode secret key/)).not.toHaveAttribute(
    'aria-invalid',
    'true',
  );
  const why = page.getByRole('alert').filter({ hasText: 'expected shape' });
  await expect(why).toContainText('starts with sk_test_ or rk_test_');
  await expect(why).toContainText('A secret is never kept: type it again.');
  await snap(page, 'connect-form-refused');
  // The note of a refusal is read once: a reload shows the plain form again.
  await page.reload();
  await expect(page.getByTestId('notice')).toHaveCount(0);
  await expect(testKey).not.toHaveAttribute('aria-invalid', 'true');
});

test('"not found" is one answer inside the shell and one outside it', async ({ page, browser }) => {
  await signIn(page);
  const inside = await page.goto('/missions/no-such-mission');
  expect(inside?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Not found');
  await expect(page.getByTestId('not-found')).toContainText('or is not yours to see');
  // Still inside the application: the navigation is there, and the way home.
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.getByTestId('not-found').getByRole('link', { name: 'Go to Now' }).click();
  await expect(page).toHaveURL(new RegExp(`^${PUBLIC_URL}/$`));

  // Without a session an unknown address says nothing of what exists.
  const anonymous = await browser.newContext();
  await routeToInstance(anonymous);
  const visitor = await anonymous.newPage();
  const outside = await visitor.goto('/no-such-page');
  expect(outside?.status()).toBe(404);
  await expect(visitor.getByRole('heading', { level: 1 })).toHaveText('This page does not exist');
  await expect(visitor.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
  await expect(visitor.getByTestId('build-footer')).toBeVisible();
  await snap(visitor, 'not-found');
  await anonymous.close();
});

test('the pages a handler answers itself follow the theme the person chose', async ({
  page,
  context,
}) => {
  await signIn(page);
  // A request that is nobody's: the forwarded URL answers 403 with one sentence.
  const address = '/r/00000000-0000-4000-8000-000000000000';
  const plain = await page.goto(address);
  expect(plain?.status()).toBe(403);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Not yours to answer');
  await expect(
    page.getByText('Only the validators of the account this request touches answer it.'),
  ).toBeVisible();
  // Light by default, in the shared tokens (#fbfbf9 and #0e1215: `DOCUMENT_TOKENS`).
  await expect(page.locator('html')).not.toHaveAttribute('data-theme');
  const paper = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(await paper()).toBe('rgb(251, 251, 249)');
  // The system asks for dark: the page follows it.
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await paper()).toBe('rgb(14, 18, 21)');
  await page.emulateMedia({ colorScheme: 'light' });

  // The person chose dark in the application: the document arrives dark, with no script.
  await context.addCookies([{ name: 'vaubaan_theme', value: 'dark', url: PUBLIC_URL }]);
  const dark = await page.goto(address);
  expect(await dark?.text()).toMatch(/<html lang="en" data-theme="dark">/);
  expect(await paper()).toBe('rgb(14, 18, 21)');
  expect(await page.locator('script').count()).toBe(0);
  await snap(page, 'request-forbidden-dark');

  // The same address inside the application says the same sentence, and nothing more.
  await page.goto(address.replace('/r/', '/waiting/'));
  await expect(page.getByTestId('request-forbidden')).toContainText(
    'Only the validators of the account this request touches answer it.',
  );
});
