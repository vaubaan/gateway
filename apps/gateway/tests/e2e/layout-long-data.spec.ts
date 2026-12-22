/**
 * The console holds long data: every page of a user whose names are as long as real ones get
 * (`LONG_DATA`, `E2E_LAYOUT_USER`), at the widths of a wide screen, a laptop's half and a
 * phone, and nothing of it runs over its box (`overflow.ts`). Then the operator's pages,
 * which list that user among the others.
 *
 * The other specs check what a page says, with short data (`acme/app`, `Ada`); none looks at
 * the room a long text takes. The layout audit of 2026-12-03 found three pages where it
 * broke: the kit's titles squeezed to a word per line, a long resource pushed over the request
 * beside it in Waiting for you, the description of each service a word per line on a phone
 * (docs/tests/e2e-tests.md).
 */
import { expect, test, type Page } from '@playwright/test';

import {
  passSecondFactor,
  routeToInstance,
  seedLongData,
  signInAs,
  type LongData,
} from './browser';
import { E2E_LAYOUT_USER, E2E_OPERATOR, LONG_DATA } from './instance';
import { expectNoOverflow } from './overflow';

/** A wide screen, a laptop with the window at its narrowest two columns, a phone. */
const WIDTHS = [1440, 1024, 390] as const;

let data: LongData;

// Seeded once per instance: the endpoint hands back what it seeded the first time.
test.beforeAll(async ({ request }) => {
  data = await seedLongData(request);
});

test.beforeEach(async ({ context }) => {
  await routeToInstance(context);
});

async function signIn(
  page: Page,
  user: { readonly sub: string; readonly email: string; readonly name: string },
): Promise<void> {
  await signInAs(page.request, user);
  await page.goto('/auth/login?return_to=/');
  await passSecondFactor(page, page.request, user.email);
}

/** Opens `path` and waits until it is drawn with its fonts: a width depends on them. */
async function open(page: Page, path: string): Promise<void> {
  const response = await page.goto(path);
  expect(response?.status(), path).toBeLessThan(400);
  await page.waitForLoadState('load');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

/** Each page at each width. The check is soft: one run names every page that breaks. */
async function checkPages(page: Page, paths: readonly string[]): Promise<void> {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of paths) {
      await open(page, path);
      await expectNoOverflow(page, path);
    }
  }
}

test('the pages of a user whose names are long hold them, at every width', async ({ page }) => {
  test.setTimeout(8 * 60_000);
  await signIn(page, E2E_LAYOUT_USER);
  const mission = `/missions/${data.mission_id}`;
  const account = `/accounts/${data.account_id}`;
  // The account page shows both long names the overflow check is for: the release branch in its
  // label `work`, and the other branch, which no rule takes, in Unsorted.
  await open(page, account);
  const work = page.getByTestId('label').filter({ hasText: 'work' });
  await expect(work.getByTestId('label-holds')).toContainText(LONG_DATA.branch);
  await expect(page.getByTestId('no-label-count')).toContainText(LONG_DATA.unsortedBranch);
  await checkPages(page, [
    '/',
    '/waiting',
    `/waiting/${data.approval_id}`,
    '/missions',
    mission,
    `${mission}/activity`,
    `${mission}/edit`,
    '/missions/new',
    '/accounts',
    account,
    '/accounts/new',
    '/activity',
    '/activity/record',
    '/reference',
    '/reference/github',
    '/settings',
    '/settings/notifications',
    '/settings/security',
    '/design',
  ]);
});

test('the setup kit of a mission holds its titles, at every width', async ({ page }) => {
  await signIn(page, E2E_LAYOUT_USER);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, `/missions/${data.mission_id}`);
    await page.getByRole('button', { name: 'Setup kit' }).click();
    const kit = page.getByTestId('kit-dialog');
    await expect(kit.getByRole('heading', { name: 'Or add it to Codex' })).toBeVisible();
    await expectNoOverflow(page, 'the setup kit');
  }
});

test('the operator pages hold the long names of the people they list, at every width', async ({
  page,
}) => {
  test.setTimeout(5 * 60_000);
  await signIn(page, E2E_OPERATOR);
  await checkPages(page, [
    '/admin',
    '/admin/users',
    '/admin/groups',
    '/admin/identity-provider',
    '/admin/plugins',
    '/admin/plugins/catalog',
    '/admin/telemetry',
    '/admin/encryption',
  ]);
});
