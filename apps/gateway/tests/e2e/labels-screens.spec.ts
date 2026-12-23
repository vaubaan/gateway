/**
 * The account page and the mission editor at the size of a real account (intents "Tighten what
 * the move to labels left open, on a large account" and "Read what each picked label lets a
 * mission do, before picking it"): a GitHub account sorted like masterclass's, `not-main` for
 * the work branches and `every` for the rest, each label carrying thirty rights and more.
 *
 * The account page reads its labels in one table, in the order of the rules and with no rule
 * number; each label's rights are a card that folds, a row per group, Custom opening the
 * group's permissions in place; a change shows in a save bar. The mission editor picks labels
 * and nothing else; "Details" reads a label's actions, read-only, a group at a time. No select
 * of either screen spans the width of the page.
 *
 * With `E2E_V5_SCREENSHOT_DIR` set, both screens are kept for design review.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';

import { routeToInstance, seedOwnGithub, setAccountLabels, signInAs } from './browser';
import { E2E_USER } from './instance';
import { addAccount, createMission, openCreatedMission } from './mission-pages';

async function snap(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_V5_SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

/** Keeps one part of a screen, for design review, when `E2E_V5_SCREENSHOT_DIR` is set. */
async function snapPart(part: Locator, name: string): Promise<void> {
  const dir = process.env.E2E_V5_SCREENSHOT_DIR;
  if (!dir) return;
  await part.scrollIntoViewIfNeeded();
  await part.screenshot({ path: `${dir}/${name}.png` });
}

/** Every select and text field inside `scope` is narrower than `max` pixels. */
async function noWideControl(scope: Locator, max: number): Promise<void> {
  const widths = await scope
    .locator('select, input:not([type=checkbox]):not([type=radio])')
    .evaluateAll((nodes) =>
      nodes
        .filter((n) => (n as HTMLElement).offsetParent !== null)
        .map((n) => n.getBoundingClientRect().width),
    );
  expect(widths.length).toBeGreaterThan(0);
  expect(Math.max(...widths)).toBeLessThan(max);
}

/** Pixels between the last rights card and the "Missions using this account" section. */
async function gapAboveMissions(page: Page): Promise<number> {
  const card = await page
    .getByTestId('label-rights')
    .locator('.vb-labels-card')
    .last()
    .boundingBox();
  const missions = await page.getByTestId('account-missions').boundingBox();
  return Math.round((missions?.y ?? 0) - ((card?.y ?? 0) + (card?.height ?? 0)));
}

/** Every action of a branch label at one level (github 7.0.0). */
const ALL = (level: 'careful' | 'trusting' | 'autonomous') =>
  ({
    'github.read-code': level,
    'github.branch-write': level,
    'github.git-push': level,
    'github.bulk-file-write': level,
    'github.create-pr': level,
    'github.branch-delete': level,
    'github.force-push': level,
    'github.workflow-start': level,
    'github.workflow-rerun': level,
    'github.workflow-cancel': level,
    'github.artifact-delete': level,
    'github.deployment-review': level,
    'github.branch-protection-write': level,
    'github.workflow-write-via-file': level,
  }) as const;

/** Every action of root, the whole repository, at one level (github 7.0.0). */
const ALL_ROOT = (level: 'careful' | 'trusting' | 'autonomous') =>
  ({
    'github.read-meta': level,
    'github.read-repository': level,
    'github.search-global': level,
    'github.pr-write': level,
    'github.comment-write': level,
    'github.label-write': level,
    'github.issue-write': level,
    'github.create-release': level,
    'github.delete-release': level,
    'github.release-edit': level,
    'github.release-publish': level,
    'github.release-asset-upload': level,
    'github.release-asset-delete': level,
    'github.tag-write': level,
    'github.git-push-tag': level,
    'github.force-push-tag': level,
    'github.secret-write': level,
    'github.secret-delete': level,
    'github.variable-write': level,
    'github.variable-delete': level,
    // The root action no 5.x group held.
    'github.branch-create': level,
  }) as const;

test.beforeEach(async ({ context, request }) => {
  await routeToInstance(context);
  await signInAs(request, E2E_USER);
});

test('the account page and the mission editor read a large account without a wall of text', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const accountId = await seedOwnGithub(request, 'masterclass');
  await setAccountLabels(request, accountId, {
    labels: {
      'not-main': {
        when: ['name staging', 'name *fix*', 'name *feat*', 'name */*'],
        levels: ALL('autonomous'),
      },
      every: { when: ['name *'], levels: ALL('trusting') },
    },
    account: ALL_ROOT('autonomous'),
  });
  const card = 'GitHub · masterclass';
  await page.goto('/auth/login?return_to=/missions/new');
  await expect(page).toHaveURL(/\/missions\/new$/);
  await addAccount(page, card);
  await page.getByLabel('Mission name').fill('masterclass-test');
  await expect(page.getByLabel('Mission name')).toHaveValue('masterclass-test');
  await createMission(page);
  await openCreatedMission(page, 'masterclass-test');
  const missionUrl = page.url();

  // The account page: labels, rights, missions, then access and credential, in that order.
  await page.goto(`/accounts/${accountId}`);
  const order = await page
    .locator(
      '[data-testid="account-labels"], [data-testid="label-rights"], [data-testid="account-missions"], [data-testid="access-and-credential"]',
    )
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-testid')));
  expect(order).toEqual([
    'account-labels',
    'label-rights',
    'account-missions',
    'access-and-credential',
  ]);

  // One row per label, in the order of the rules, root last; no rule has a number.
  const rows = page.getByTestId('account-labels').getByTestId('label');
  await expect(rows).toHaveCount(3);
  expect(await rows.evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-label')))).toEqual(
    ['not-main', 'every', 'root'],
  );
  await expect(rows.first().getByTestId('rule')).toHaveCount(1);
  await expect(rows.first().getByTestId('rule-sentence')).toContainText('matches staging');
  await expect(page.getByTestId('sorting-editor')).not.toContainText(/\brule \d/i);

  // The mission reads its labels with what they hold, not "account", "open" or "now and later".
  const mission = page.getByTestId('account-missions').getByTestId('mission-labels');
  await expect(mission).toContainText('not-main');
  await expect(mission).not.toContainText('now and later');
  await expect(mission).not.toContainText('account');

  // A label's rights: a card that folds, a row per group that unfolds in place (a chevron). A hand
  // edit marks the row "custom", no preset lit; there is no Custom button.
  const every = page.getByTestId('label-rights-every');
  await every.getByTestId('rights-toggle').click();
  // SDK 6: one group per action; writing a branch (the 5.x Ship's merge-protected).
  const ship = every.getByTestId('rights-group-github.branch-write');
  await expect(ship).toHaveAttribute('data-level', 'trusting');
  await expect(ship.getByTestId('level-custom')).toHaveCount(0);
  await expect(ship.getByTestId('group-custom')).toBeHidden();
  await ship.getByTestId('group-toggle').click();
  const lines = every.getByTestId('rights-lines-github.branch-write');
  await expect(lines.getByTestId('right-line').first()).toBeVisible();
  const merge = lines.locator('[data-risk="github.branch-write"]');
  await merge.getByTestId('right-gate').selectOption('approval');
  await merge.getByTestId('right-quota').fill('20');
  await expect(ship).toHaveAttribute('data-level', 'custom');
  await expect(ship.getByTestId('group-custom')).toBeVisible();
  await expect(ship.locator('input[type="radio"]:checked')).toHaveCount(0);
  await snapPart(ship, 'custom-row');
  await expect(page.getByTestId('sorting-count')).toHaveText(/^\d+ changes?$/);
  await expect(page.getByTestId('sorting-reaches')).toContainText('masterclass-test');
  await expect(page.getByTestId('save-sorting')).toBeEnabled();
  await noWideControl(page.getByTestId('sorting-editor'), 400);
  // No built-in "open" beside root any more: root holds the data-free calls too.
  await expect(page.getByTestId('label-rights-open')).toHaveCount(0);
  // GitHub's root reads "whole repository": one repository per account.
  const whole = page.getByTestId('label-rights-root');
  await expect(whole).toContainText('whole repository');
  await whole.getByTestId('rights-toggle').click();
  await whole.locator('[data-testid^="rights-group-"]').first().getByTestId('group-toggle').click();
  await snapPart(whole, 'github-whole-repository');
  await whole.getByTestId('rights-toggle').click();
  await snap(page, 'account-page');
  if (process.env.E2E_V5_SCREENSHOT_DIR) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: `${process.env.E2E_V5_SCREENSHOT_DIR}/account-page-top.png` });
  }
  // With a change pending, the save bar sits between the last card and the missions, and
  // nothing else does: no empty band below the cards.
  await page.getByTestId('account-missions').scrollIntoViewIfNeeded();
  const gapWith = await gapAboveMissions(page);
  if (process.env.E2E_V5_SCREENSHOT_DIR) {
    await page.screenshot({ path: `${process.env.E2E_V5_SCREENSHOT_DIR}/account-page-gap.png` });
  }
  await page.getByTestId('discard-sorting').click();
  await expect(page.getByTestId('sorting-changes')).toHaveCount(0);
  const gapWithout = await gapAboveMissions(page);
  expect(gapWithout).toBeLessThan(48);
  expect(gapWith - gapWithout).toBeLessThan(160);

  // The mission editor: only the picks; Details reads a label's actions, a group at a time.
  await page.goto(missionUrl);
  await page.getByTestId('edit-mission').click();
  await expect(page).toHaveURL(/\/missions\/[^/]+\/edit$/);
  const row = page.getByTestId('label-every');
  await expect(row.getByTestId('label-badges')).toContainText('run freely');
  await row.getByTestId('label-details-toggle').click();
  const details = page.getByTestId('label-details');
  await expect(details).toContainText('Change it there');
  await expect(details.locator('select, input')).toHaveCount(0);
  await details.getByTestId('rights-group-github.branch-write').getByTestId('group-toggle').click();
  await expect(details.getByTestId('right-line').first()).toBeVisible();
  await snapPart(details, 'mission-details');
  await noWideControl(page.locator('main'), 700);
  await snap(page, 'mission-editor');
});
