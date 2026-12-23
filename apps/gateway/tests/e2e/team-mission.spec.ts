/**
 * "Work on a mission as a team" in a browser, against an ephemeral instance with a
 * simulated IdP (spec §7.9 bis, §0 "Mission token", §4.2 "Missions" / "Mission log" /
 * "Audit", §8; ADR a-mission-is-reached-through-its-accounts-and-a-token-is-a-name).
 *
 * Ines creates a mission on her GitHub account and her Supabase one, and makes a key named
 * for the CI. Joan, added as a user of the GitHub account only, finds the mission greyed
 * under "Missions you cannot reach", with the account she misses, and cannot open it.
 * Ines adds her to the Supabase account: Joan reaches the mission, with every act Ines has,
 * and makes a key of her own, shown once in her browser and never in Ines's. Three MCP
 * clients, one per key, read a file through the door: the catalog tells each the name of its
 * key, and Ines reads who called on the mission's activity and in the record. Ines removes
 * Joan from the Supabase account: Joan no longer reaches the mission, and the key she made
 * keeps working; Ines revokes it, and only it stops. The other ways a key stops are
 * integration tests (`execution/team-door.test.ts`, `authority/revoke-by-reachers.test.ts`).
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

import { connectAgent, type Agent } from './agent';
import { routeToInstance, seedUsersScenario, setAccountLabels, signInAs } from './browser';
import { E2E_ACCOUNT_USER, E2E_ADDED_USER, localOrigin } from './instance';
import {
  addAccount,
  cardOf,
  confirmByTyping,
  createMission,
  openCreatedMission,
  permissionRow,
  revealedKey,
  savedKey,
} from './mission-pages';

const READ_CODE = 'github.read-code';
const MISSION = 'Ship the docs together';
const ACCOUNT = 'team-org';
const SUPABASE = `${ACCOUNT} Supabase`;
const CI = 'CI runner';
const JOAN_KEY = 'Joan workstation';
const INES_KEY = `key of ${E2E_ACCOUNT_USER.email}`;
type User = typeof E2E_ACCOUNT_USER | typeof E2E_ADDED_USER;

/** Keeps a screenshot of a step when `E2E_V5_SCREENSHOT_DIR` names a folder (design review). */
async function snap(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_V5_SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

const agents: Agent[] = [];
const opened: Page[] = [];

test.afterEach(async () => {
  for (const agent of agents.splice(0)) await agent.close();
  for (const page of opened.splice(0)) await page.context().close();
});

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
  await expect(page.getByTestId('user-menu')).toContainText(user.email);
  return page;
}

/** The key of the dialog that shows it once, then "I saved the key". */
async function keyOfDialog(page: Page, title: string | RegExp): Promise<string> {
  await expect(page.getByTestId('reveal-dialog')).toContainText(title);
  const key = await revealedKey(page);
  await savedKey(page);
  return key;
}

/** What the door answers `tools/list` with this bearer: 200, or 401 with the reason. */
async function doorSays(token: string): Promise<{ status: number; reason: string | null }> {
  const response = await fetch(`${localOrigin()}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  const body = (await response.json()) as { error?: { data?: { reason?: string } } };
  return { status: response.status, reason: body.error?.data?.reason ?? null };
}

/** `GET /mcp/catalog`: the name of the key, on which mission, created by whom. */
async function whoseToken(token: string) {
  const response = await fetch(`${localOrigin()}/mcp/catalog`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = (await response.json()) as {
    mission: { name: string; creator: string | null };
    token: { holder: string } & Record<string, unknown>;
  };
  return { mission: body.mission.name, creator: body.mission.creator, token: body.token };
}

const secretOf = (token: string): string => token.slice(token.lastIndexOf('_') + 1);

/** The row of a key in "Keys", by its name. */
const keyRow = (page: Page, name: string) =>
  page.getByTestId('team-table').getByRole('row').filter({ hasText: name });

/** "Add a user" in an account's "Users" section. */
async function addUser(page: Page, accountId: string, email: string): Promise<void> {
  await page.goto(`/accounts/${accountId}`);
  const form = page.getByTestId('add-user-form');
  await form.getByLabel('Email').fill(email);
  await form.getByRole('button', { name: 'Add a user' }).click();
  await expect(page.getByText(`${email} is a user of this account`, { exact: true })).toBeVisible();
}

test('a user of every account of a mission reaches it and makes a key of their own; a user of some sees it greyed; each key is attributed by its name and stops alone', async ({
  browser,
  request,
}) => {
  const { account_id: accountId, supabase_account_id: supabaseId } = await seedUsersScenario(
    request,
    ACCOUNT,
    { supabase: true },
  );
  if (!supabaseId) throw new Error('the users scenario seeded no Supabase account');
  // Ines, the accounts' user, sorts every branch into a label that may read them, and the
  // Supabase project into one that may query it.
  await setAccountLabels(request, accountId, {
    labels: { docs: { when: ['name *'], levels: { 'github.read-code': 'careful' } } },
  });
  await setAccountLabels(request, supabaseId, {
    level: 'project',
    labels: {
      data: {
        when: ['name *'],
        levels: {
          'supabase.read-data': 'careful',
          'supabase.storage-object-read': 'careful',
          'supabase.storage-signed-url-read': 'careful',
          'supabase.functions-read': 'careful',
          'supabase.auth-read-users': 'careful',
          'supabase.read-managed-schemas': 'careful',
        },
      },
    },
  });

  // ── Ines creates the mission on both accounts ───────────────────────────
  const ines = await browserOf(browser, request, E2E_ACCOUNT_USER, '/missions/new');
  await ines.getByLabel('Mission name').fill(MISSION);
  // The label that reads the branches, and not the account itself.
  await addAccount(ines, `GitHub · ${ACCOUNT}`, { labels: ['docs'] });
  await addAccount(ines, `Supabase · ${SUPABASE}`, { labels: ['data'] });
  const inesToken = await createMission(ines);
  // Right after creating, the page says who else reaches it, and how to add a key.
  await expect(ines.getByTestId('created')).toContainText('Who else reaches it');
  await expect(ines.getByTestId('created')).toContainText('Nobody is added to a mission');
  await expect(ines.getByTestId('created').getByRole('link', { name: 'Add keys' })).toBeVisible();
  await openCreatedMission(ines, MISSION);
  await expect(ines).toHaveURL(/\/missions\/[^/#]+$/);
  const missionUrl = ines.url();

  // ── …and makes a key for the CI ─────────────────────────────────────────
  const team = ines.getByTestId('team-section');
  await expect(team.getByRole('heading', { name: /^Keys/ })).toBeVisible();
  // The keys come before the permissions: short first, long after.
  const keysTop = (await team.boundingBox())?.y ?? Infinity;
  const cardsTop = (await ines.getByTestId('mission-cards').boundingBox())?.y ?? -Infinity;
  expect(keysTop).toBeLessThan(cardsTop);
  // Every act on a key is in the section, none in "···".
  await ines.getByTestId('mission-menu').click();
  for (const name of ['Add keys', 'Replace key', 'Revoke']) {
    await expect(ines.getByRole('menuitem', { name })).toHaveCount(0);
  }
  await ines.keyboard.press('Escape');
  // The mission's first key is named after the person who created it.
  await expect(keyRow(ines, INES_KEY)).toBeVisible();
  // "Add keys" of the post-issuance page lands on the dialog, open with the page.
  await ines.goto(`${missionUrl}?add=key#keys`);
  const addKeys = ines.getByTestId('add-keys-dialog');
  await expect(addKeys).toBeVisible();
  // A key is a name: no person to pick, nobody to add.
  await expect(addKeys.getByRole('radio')).toHaveCount(0);
  await expect(addKeys).toContainText('Its calls are recorded under its name');
  await snap(ines, 'team-add-keys');
  await addKeys.getByTestId('named-token-name').fill(CI);
  await addKeys.getByRole('button', { name: 'Create the key' }).click();
  const ciToken = await keyOfDialog(ines, `Key “${CI}” for “${MISSION}”`);
  await ines.goto(missionUrl);
  await expect(keyRow(ines, CI)).toBeVisible();
  await expect(team.getByRole('heading', { name: /^Keys/ })).toContainText('2');
  await snap(ines, 'team-creator');
  // Both themes: the "···" button reads as one of its neighbours.
  await ines.emulateMedia({ colorScheme: 'dark' });
  await snap(ines, 'team-creator-dark');
  await ines.emulateMedia({ colorScheme: 'light' });

  // ── The acts of a row do not depend on hovering ─────────────────────────
  // With a pointer they are drawn when the row is pointed at — and when the keyboard
  // reaches them: each is a real button, in the tab order, named after its act and its key.
  const revokeCi = keyRow(ines, CI).getByRole('button', { name: `Revoke the key ${CI}` });
  const drawn = (button: typeof revokeCi) =>
    button.evaluate((el) => Number(getComputedStyle(el.parentElement ?? el).opacity));
  await ines.mouse.move(0, 0);
  expect(await drawn(revokeCi)).toBe(0);
  await revokeCi.focus();
  await expect(revokeCi).toBeFocused();
  expect(await drawn(revokeCi)).toBe(1);
  await ines.keyboard.press('Shift+Tab');
  await expect(
    keyRow(ines, CI).getByRole('button', { name: `Replace the key ${CI}` }),
  ).toBeFocused();

  // On a phone there is nothing to hover with: every act of every row is drawn, the table
  // is rows of labelled lines instead of a grid cut word by word, and nothing scrolls sideways.
  await ines.setViewportSize({ width: 390, height: 780 });
  await ines.mouse.move(0, 0);
  for (const button of [
    revokeCi,
    keyRow(ines, INES_KEY).getByRole('button', { name: `Replace the key ${INES_KEY}` }),
  ]) {
    await expect(button).toBeVisible();
    expect(await drawn(button)).toBe(1);
    const box = await button.boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
  }
  // A cell is as wide as the page allows, not a 60 px column: the sentence of a row
  // ("key never used", "2 calls in total · last call …") reads on one or two lines.
  const callsCell = keyRow(ines, CI).locator('td[data-column="calls"]');
  expect((await callsCell.boundingBox())?.width).toBeGreaterThan(300);
  expect(await ines.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // A dialog is never taller than the screen: its buttons stay in view.
  await ines.getByRole('button', { name: 'Setup kit' }).click();
  const kit = ines.getByRole('dialog');
  await expect(kit).toBeVisible();
  const kitBox = await kit.boundingBox();
  expect(kitBox?.y).toBeGreaterThanOrEqual(0);
  expect((kitBox?.y ?? 0) + (kitBox?.height ?? 0)).toBeLessThanOrEqual(780);
  await expect(kit.getByRole('button', { name: 'Close' })).toBeInViewport();
  await snap(ines, 'team-creator-phone-kit');
  await kit.getByRole('button', { name: 'Close' }).click();
  await snap(ines, 'team-creator-phone');
  // …and neither is it at the size of a small laptop.
  await ines.setViewportSize({ width: 1280, height: 800 });
  await ines.getByRole('button', { name: 'Setup kit' }).click();
  const kitWide = await ines.getByRole('dialog').boundingBox();
  expect(kitWide?.y).toBeGreaterThanOrEqual(0);
  expect((kitWide?.y ?? 0) + (kitWide?.height ?? 0)).toBeLessThanOrEqual(800 - 16);
  await ines.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

  // ── Joan, a user of one of its two accounts, sees it greyed ─────────────
  await addUser(ines, accountId, E2E_ADDED_USER.email);
  const joan = await browserOf(browser, request, E2E_ADDED_USER, '/missions');
  const unreached = joan.getByTestId('missions-unreached');
  await expect(
    unreached.getByRole('heading', { name: /^Missions you cannot reach/ }),
  ).toBeVisible();
  const greyed = unreached.getByRole('row').filter({ hasText: MISSION });
  await expect(greyed).toBeVisible();
  // The account she misses, by name; the one she uses is not listed.
  await expect(greyed).toContainText(`${SUPABASE} (Supabase)`);
  await expect(greyed).not.toContainText('(GitHub)');
  // Greyed: a name, not a link, and nothing of what it may do.
  await expect(greyed.getByRole('link')).toHaveCount(0);
  await expect(greyed).not.toContainText(/permission|label/i);
  await expect(joan.getByTestId('missions-created').getByText(MISSION)).toHaveCount(0);
  await snap(joan, 'missions-you-cannot-reach');
  // Its page reads as one that does not exist, and its acts are refused by the server too.
  const notHers = await joan.goto(missionUrl);
  expect(notHers?.status()).toBe(404);
  const forged = await joan.evaluate(
    async (url) => {
      const post = (path: string, body?: unknown) =>
        fetch(`${url}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        }).then((r) => r.status);
      return [
        await post('/revoke'),
        await post('/gate', { risk_id: 'github.read-code', gate: 'approval' }),
        await post('/tokens', { name: 'Mine' }),
      ];
    },
    missionUrl.replace('/missions/', '/api/missions/'),
  );
  expect(forged).toEqual([404, 404, 404]);

  // ── Ines adds her to the other account: Joan reaches it ─────────────────
  await addUser(ines, supabaseId, E2E_ADDED_USER.email);
  await joan.goto('/missions');
  // Not greyed any more (the section may list other missions of the instance, not this one).
  await expect(joan.getByTestId('missions-unreached').getByText(MISSION)).toHaveCount(0);
  const reached = joan
    .getByTestId('missions-created')
    .getByRole('row')
    .filter({ hasText: MISSION });
  await expect(reached).toContainText(`by ${E2E_ACCOUNT_USER.email}`);
  await reached.getByRole('link', { name: MISSION }).click();
  await expect(joan.getByRole('heading', { name: MISSION, level: 1 })).toBeVisible();
  // She has every act Ines has: nobody is the mission's owner.
  await expect(joan.getByTestId('edit-mission')).toBeVisible();
  await joan.getByTestId('mission-menu').click();
  await expect(joan.getByRole('menuitem', { name: 'Stop the mission' })).toBeVisible();
  await expect(joan.getByRole('menuitem', { name: 'Leave the mission' })).toHaveCount(0);
  await joan.keyboard.press('Escape');
  await expect(keyRow(joan, CI).getByRole('button', { name: `Revoke the key ${CI}` })).toHaveCount(
    1,
  );
  // She reads the cards, the same as Ines.
  const card = cardOf(joan, `GitHub · ${ACCOUNT}`);
  await expect(card.getByTestId('label-docs')).toBeVisible();
  await expect(card.getByTestId('label-account')).toHaveCount(0);

  // She makes a key of her own, shown once, in her browser only.
  await joan.getByTestId('team-section').getByRole('button', { name: 'Add keys' }).click();
  const joanAdds = joan.getByTestId('add-keys-dialog');
  await joanAdds.getByTestId('named-token-name').fill(JOAN_KEY);
  await joanAdds.getByRole('button', { name: 'Create the key' }).click();
  const joanToken = await keyOfDialog(joan, `Key “${JOAN_KEY}” for “${MISSION}”`);
  await joan.getByTestId('team-section').getByRole('button', { name: 'Show details' }).click();
  await expect(keyRow(joan, JOAN_KEY)).toContainText(`vbn_live_${joanToken.slice(9, 17)}_…`);
  await expect(keyRow(joan, JOAN_KEY)).toContainText(`Made by ${E2E_ADDED_USER.email}`);
  expect(await joan.content()).not.toContain(secretOf(joanToken));
  await snap(joan, 'team-second-user');

  // ── Three keys, one mission: each call is attributed to its key ─────────
  expect(await whoseToken(joanToken)).toMatchObject({
    mission: MISSION,
    creator: E2E_ACCOUNT_USER.email,
    token: { holder: JOAN_KEY },
  });
  // The catalog says a name, never a kind of holder.
  expect((await whoseToken(joanToken)).token).not.toHaveProperty('kind');
  expect(await whoseToken(ciToken)).toMatchObject({ token: { holder: CI } });
  expect(await whoseToken(inesToken)).toMatchObject({ token: { holder: INES_KEY } });
  const read = { owner: 'acme', repo: 'app', path: 'README.md' };
  for (const [token, label, times] of [
    [inesToken, 'ines-laptop', 1],
    [joanToken, 'joan-laptop', 2],
    [ciToken, 'pipeline', 1],
  ] as const) {
    const agent = await connectAgent(token, label);
    agents.push(agent);
    for (let i = 0; i < times; i += 1) {
      expect(await agent.call('github__get_file_contents', read)).toMatchObject({
        outcome: 'allowed',
      });
    }
  }

  // ── Ines reads who called: the mission page, its activity, the record ───
  await ines.goto(missionUrl);
  // A mission has no period of its own now (each right of a label has its own): counts are in total.
  await expect(keyRow(ines, JOAN_KEY)).toContainText('2 calls in total');
  await expect(keyRow(ines, CI)).toContainText('1 call in total');
  await expect(ines.getByTestId('mission-activity')).toContainText('4 calls in total');
  // Her screen never held Joan's secret: not now, and not in what the page was sent.
  expect(await ines.content()).not.toContain(secretOf(joanToken));
  await snap(ines, 'team-creator-after-calls');

  await ines.getByRole('link', { name: 'Everything this mission did' }).click();
  await expect(ines).toHaveURL(/\/activity\/record\?mission=/);
  // The record names the key and, separately, the label each caller declared.
  const record = ines.getByTestId('audit-table');
  await expect(record.getByRole('row').filter({ hasText: 'joan-laptop' }).first()).toContainText(
    JOAN_KEY,
  );
  const missionId = new URL(ines.url()).searchParams.get('mission') ?? '';
  await ines.goto(`/missions/${missionId}/activity`);
  await expect(
    ines.getByRole('heading', { name: `Activity of ${MISSION}`, level: 1 }),
  ).toBeVisible();
  const perHolder = ines.getByTestId('holder-activity');
  await expect(perHolder).toContainText('Counts, not limits');
  const counted = (holder: string) =>
    perHolder.getByRole('row').filter({ hasText: holder }).locator('td');
  await expect(counted(JOAN_KEY).nth(1)).toHaveText('2');
  await expect(counted(JOAN_KEY).nth(2)).toHaveText('0');
  await expect(counted(INES_KEY).nth(1)).toHaveText('1');
  await expect(counted(CI).nth(1)).toHaveText('1');
  // One set of limits: four reads were counted on the one permission, whoever made them.
  await ines
    .getByTestId('session-permissions')
    .getByRole('button', { name: /^All \d+ permissions?/ })
    .click();
  await expect(permissionRow(ines.getByTestId('session-permissions'), READ_CODE)).toContainText(
    /^.*4 \/ \d/s,
  );
  await snap(ines, 'activity-per-holder');
  await perHolder
    .getByRole('row')
    .filter({ hasText: JOAN_KEY })
    .getByRole('link', { name: 'in the record' })
    .click();
  // The Record of the mission, filtered on the key.
  await expect(ines).toHaveURL(/\/activity\/record\?mission=[^&]+&holder=/);
  await expect(record.getByTestId('audit-holder')).toHaveCount(2);
  await expect(record.getByTestId('audit-holder')).toContainText([JOAN_KEY, JOAN_KEY]);
  // One form for a time, whatever the browser's locale (en-US here): "01:48:59" over
  // "14 Oct", never "10/14/2026, 1:48:59 AM".
  const times = await ines.locator('main time').allInnerTexts();
  expect(times.length).toBeGreaterThan(0);
  for (const text of times) {
    expect(text).toMatch(/^\d\d:\d\d:\d\d\s+\d{1,2} [A-Z][a-z]{2}(?: \d{4})?$/);
  }
  expect(await ines.getByRole('main').innerText()).not.toMatch(/\d{1,2}\/\d{1,2}\/\d{4}|\b[AP]M\b/);

  await ines.goto('/activity/record');
  // Her audit also holds other missions on her accounts: this one only, at once
  // (once the filters are live: before, the form waits for its button).
  await expect(ines.locator('form[data-live="true"]')).toHaveCount(1);
  await ines.locator('select[name="mission"]').selectOption({ label: MISSION });
  await expect(ines).toHaveURL(/\/activity\/record\?mission=/);
  await ines.getByRole('button', { name: 'More filters' }).click();
  await ines.getByLabel(/^Who/).fill(CI);
  await ines.getByLabel(/^Who/).press('Enter');
  await expect(ines).toHaveURL(/[?&]holder=CI/);
  const audit = ines.getByTestId('audit-table');
  await expect(audit.getByTestId('audit-holder')).toHaveText([new RegExp(CI)]);
  await ines.getByLabel(/^Who/).fill(JOAN_KEY);
  await ines.getByLabel(/^Who/).press('Enter');
  await expect(audit.getByTestId('audit-holder')).toHaveText([
    new RegExp(JOAN_KEY),
    new RegExp(JOAN_KEY),
  ]);
  await snap(ines, 'audit-by-holder');

  // ── Joan reads the activity too, fingerprints included ──────────────────
  // Whoever reaches a mission reads its record: every call of it, whichever key made it.
  await joan.getByRole('link', { name: 'Everything this mission did' }).click();
  await expect(joan.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible();
  const joanAudit = joan.getByTestId('audit-table');
  await expect(joanAudit).toContainText(INES_KEY);
  await expect(joanAudit).toContainText(CI);
  await joanAudit
    .locator('tbody tr[data-row]')
    .filter({ has: joan.getByTestId('audit-holder') })
    .first()
    .getByTestId('entry-detail-link')
    .click();
  // She uses every account of the mission: the fingerprint of the arguments is hers to read.
  await expect(joan.getByTestId('arguments-hash')).toBeVisible();
  await expect(joan.getByTestId('arguments-hash-hidden')).toHaveCount(0);
  await snap(joan, 'audit-second-user');

  // ── Joan leaves the Supabase account: her key keeps working ─────────────
  // The key is a name, not Joan's: removing her from an account stops no key.
  await ines.goto(`/accounts/${supabaseId}`);
  await ines
    .getByRole('button', { name: `Remove ${E2E_ADDED_USER.email} from the users of this account` })
    .click();
  await ines.getByRole('dialog').getByRole('button', { name: 'Remove the user' }).click();
  await expect(ines.getByText('User removed', { exact: true })).toBeVisible();
  expect(await doorSays(joanToken)).toEqual({ status: 200, reason: null });
  // …and she no longer reaches the mission: greyed again, its page not found.
  await joan.goto('/missions');
  await expect(
    joan.getByTestId('missions-unreached').getByRole('row').filter({ hasText: MISSION }),
  ).toContainText(SUPABASE);
  const goneAgain = await joan.goto(missionUrl);
  expect(goneAgain?.status()).toBe(404);

  // ── A key stops on its own ──────────────────────────────────────────────
  // One way, in the browser: the other ways (a key replaced, a key revoked with the
  // mission) are `tests/integration/execution/team-door.test.ts`.
  // Ines revokes the key Joan made: she types its name; only that key is refused.
  await ines.goto(missionUrl);
  await keyRow(ines, JOAN_KEY)
    .getByRole('button', { name: `Revoke the key ${JOAN_KEY}` })
    .click();
  await expect(ines.getByRole('dialog')).toContainText('The key stops working at once');
  await confirmByTyping(ines, JOAN_KEY, 'Revoke the key');
  await expect(keyRow(ines, JOAN_KEY)).toHaveCount(0);
  expect(await doorSays(joanToken)).toEqual({ status: 401, reason: 'token-revoked' });
  expect(await doorSays(inesToken)).toEqual({ status: 200, reason: null });
  expect(await doorSays(ciToken)).toEqual({ status: 200, reason: null });
  await snap(ines, 'team-creator-after-revoke');
});
