/**
 * How a browser test drives the mission pages (the list, "New mission", one
 * mission, its activity): the steps several specs share, written once, with
 * the words and the structure of the interface.
 */
import { expect, type Locator, type Page } from '@playwright/test';

export const KEY = /vbn_live_[A-Za-z0-9]{8}_[A-Za-z0-9]{32}/;

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * What a card keeps ticked, by the words of the labels as the card shows them (`staging`,
 * `account` for the built-in one). Absent: every label stays ticked, as a new card starts.
 */
export interface CardPick {
  readonly labels?: readonly string[];
}

/** One card of the screen or of the mission page, by the name its controls carry. */
export function cardOf(page: Page, card: string): Locator {
  return page.getByRole('region', { name: card, exact: true });
}

/** The tick of one label on a card (`Label <word> of <card>`). */
export function labelTick(page: Page, card: string, word: string): Locator {
  return cardOf(page, card).getByRole('checkbox', {
    name: `Label ${word} of ${card}`,
    exact: true,
  });
}

/**
 * Keeps ticked on a card exactly the labels `pick` names (every label when it names none).
 * A label's rights are its owners': a card only picks.
 */
export async function pickLabels(page: Page, card: string, pick: CardPick = {}): Promise<void> {
  const ticks = cardOf(page, card).getByRole('checkbox', { name: /^Label .* of / });
  for (const tick of await ticks.all()) {
    const name = (await tick.getAttribute('aria-label')) ?? '';
    const word = name.slice('Label '.length, name.length - ` of ${card}`.length);
    const on = pick.labels === undefined || pick.labels.includes(word);
    if (on && !(await tick.isChecked())) await tick.check();
    if (!on && (await tick.isChecked())) await tick.uncheck();
  }
}

/**
 * "+ Add an account": the account (`GitHub · acme-org`), which becomes a card with every one
 * of its labels ticked; then the labels `pick` keeps. `card` names the card as its controls
 * do (the account, by default).
 */
export async function addAccount(
  page: Page,
  account: string,
  pick: CardPick = {},
  card: string = account,
): Promise<void> {
  await page.getByTestId('add-account').click();
  await page
    .getByTestId('account-picker')
    .getByRole('button', { name: new RegExp(`^${escaped(account)}`) })
    .click();
  await expect(cardOf(page, card)).toBeVisible();
  await pickLabels(page, card, pick);
}

/**
 * "Create mission" (no confirmation: spec §4.2), then the key shown once.
 * Returns the key.
 */
export async function createMission(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Create mission' }).click();
  await expect(page.getByTestId('created')).toBeVisible();
  return revealedKey(page);
}

/** The key a page or a dialog shows once, read from the box and checked against the kit. */
export async function revealedKey(page: Page): Promise<string> {
  const shown = (await page.getByTestId('revealed-key').innerText()).trim();
  const match = KEY.exec(shown);
  if (!match) throw new Error(`no key in the box: ${shown}`);
  // The first snippet of the kit carries the same key, and no other snippet does.
  await expect(page.getByTestId('kit-env')).toContainText(match[0]);
  return match[0];
}

/** After a creation: "Open the mission". */
export async function openCreatedMission(page: Page, name: string | RegExp): Promise<void> {
  await page.getByRole('link', { name: 'Open the mission' }).click();
  // The page that showed the key carries the same title: wait for the mission's own page.
  await page.waitForURL(/\/missions\/(?!new(?:[?#]|$))[^/?#]+$/);
  await expect(page.getByTestId('created')).toHaveCount(0);
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
}

/** Closes the dialog that shows a key once. */
export async function savedKey(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'I saved the key' }).click();
  await expect(page.getByTestId('reveal-dialog')).toBeHidden();
}

/** Opens "···" on a mission page and chooses an item. */
export async function missionMenu(page: Page, item: string): Promise<void> {
  await page.getByTestId('mission-menu').click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

/** Unfolds "Permissions and usage" on the activity of a mission (remembered per mission afterwards). */
export async function showPermissions(page: Page): Promise<Locator> {
  const section = page.getByTestId('session-permissions');
  const table = section.getByTestId('permissions-table');
  if (!(await table.isVisible())) {
    await section.getByRole('button', { name: /^All \d+ permissions?/ }).click();
  }
  await expect(table).toBeVisible();
  return table;
}

/** The row of one permission, by the id the protocol gives it. */
export function permissionRow(scope: Page | Locator, riskId: string): Locator {
  return scope.locator(`[data-permission="${riskId}"]`);
}

/** The row of a key holder in "Keys": `member:<email>` or `machine:<name>`. */
export function holderRow(page: Page, id: string): Locator {
  return page.getByTestId('team-table').locator(`tr[data-row="${id}"]`);
}

/** Types the phrase a destructive dialog asks for, then confirms with the button named after the act. */
export async function confirmByTyping(page: Page, phrase: string, act: string): Promise<void> {
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill(phrase);
  await dialog.getByRole('button', { name: act, exact: true }).click();
}
