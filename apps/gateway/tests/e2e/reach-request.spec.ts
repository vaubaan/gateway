/**
 * Reach this resource, answered in a browser (spec §3.3 bis, §3.4; ADR
 * a-refused-resource-raises-one-reach-request-telling-nothing-of-it; P852, option B), against an
 * ephemeral instance with a simulated IdP and a mocked GitHub (SDK 6).
 *
 * Emmy's GitHub account, Rosalind added as a user, is sorted into `feature` (feature/billing) and
 * `release` (release-1), each accepting reads; main is in Unsorted; only Rosalind's bell is on.
 * Emmy's second account, hers alone and not in the mission, lists `far`. Emmy's mission picks
 * `feature`; `release` also holds release-2.
 *
 *   the four places: a read on release-1 (a label the mission does not hold), on main
 *   (Unsorted), on far (an account the mission does not hold) and on nope (listed by no
 *   account) gets the same refusal byte for byte, the same request, the same status, and once
 *   refused the same final answer;
 *   the screen: Rosalind, who does not use the account holding far, reads exactly the page of
 *   nope, which does not exist: not found on her accounts, a refusal only;
 *   a yes: Emmy, the creator, her bell off, reads the request on release-1; Rosalind finds it in
 *   “release” and adds that label; the same read is served, with the same key. The request on
 *   release-2, in the same label, then reads “already reached by this mission”: a yes writes
 *   nothing, and the rediscovery offered names only Rosalind's own accounts.
 *
 * The other edges are integration tests: `tests/integration/requests/reach-resource*.test.ts`.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

import { connectAgent, type Agent, type CallOutcome } from './agent';
import { routeToInstance, seedReachRequestScenario, signInAs } from './browser';
import { E2E_BELL_ADDED, E2E_BELL_CREATOR, MOCK_GITHUB } from './instance';

const [OWNER, REPO] = MOCK_GITHUB.repository.split('/');
const readOn = (ref: string) => ({ owner: OWNER, repo: REPO, path: 'README.md', ref });
const PLACES = ['release-1', 'main', 'far', 'nope'] as const;

async function freshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  await routeToInstance(context);
  return context.newPage();
}

/** A user signed in on a fresh page. */
async function signedIn(
  browser: Browser,
  request: Parameters<typeof signInAs>[0],
  user: typeof E2E_BELL_ADDED | typeof E2E_BELL_CREATOR,
): Promise<Page> {
  await signInAs(request, user);
  const page = await freshPage(browser);
  await page.goto('/auth/login?return_to=/missions');
  // The sign-in redirects land first: a visit racing them is not the user's yet.
  await expect(page).toHaveURL(/\/missions$/);
  return page;
}

/** The refusal (its message text and its object) and the request it raised, the id masked. */
function refusalOf(outcome: CallOutcome): { shape: string; id: string; url: string } {
  if (outcome.outcome !== 'refused') throw new Error('the read was allowed');
  const { request_id: id, request_url: url } = outcome.refusal;
  if (typeof id !== 'string' || typeof url !== 'string') throw new Error('no request raised');
  const whole = JSON.stringify({ message: outcome.message, refusal: outcome.refusal });
  return { shape: whole.split(id).join('<request>'), id, url };
}

/** What `vaubaan__request` answers, the request's id and its expiry time masked. */
async function statusOf(executor: Agent, id: string): Promise<string> {
  const answer = await executor.call('vaubaan__request', { request: id });
  if (answer.outcome !== 'allowed') throw new Error('vaubaan__request refused');
  return answer.text
    .split(id)
    .join('<request>')
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<time>');
}

let agent: Agent | null = null;

test.afterEach(async () => {
  await agent?.close();
  agent = null;
});

test('the four places of a resource the mission does not reach read alike: refusal, request, status and final answer', async ({
  browser,
  request,
}) => {
  const seeded = await seedReachRequestScenario(request, 'Reach four places');
  const executor = (agent = await connectAgent(seeded.token));
  const refusals = new Set<string>();
  const pending = new Set<string>();
  const raised: { id: string; url: string }[] = [];
  for (const ref of PLACES) {
    const refused = refusalOf(await executor.call('github__get_file_contents', readOn(ref)));
    expect(JSON.parse(refused.shape)).toMatchObject({ refusal: { code: 'label-not-in-mission' } });
    expect(refused.shape).not.toContain(ref === 'main' ? 'acme/app:main' : ref);
    // The same call again reuses the request.
    expect(refusalOf(await executor.call('github__get_file_contents', readOn(ref))).id).toBe(
      refused.id,
    );
    refusals.add(refused.shape);
    pending.add(await statusOf(executor, refused.id));
    raised.push(refused);
  }
  expect(refusals.size).toBe(1);
  expect(pending.size).toBe(1);
  expect([...pending][0]).toContain('"state":"pending"');

  // Rosalind refuses each one in her browser.
  const rosalind = await signedIn(browser, request, E2E_BELL_ADDED);
  const refused = new Set<string>();
  const replayed = new Set<string>();
  for (const [index, { id, url }] of raised.entries()) {
    await rosalind.goto(url);
    await expect(rosalind.getByTestId('resource-asked')).toContainText(
      `acme/app:${PLACES[index]!}`,
    );
    await rosalind.getByTestId('action-refuse').getByRole('button').click();
    await expect(rosalind.getByTestId('reach-finding')).toHaveCount(0);
    refused.add(await statusOf(executor, id));
    const again = await executor.call('github__get_file_contents', readOn(PLACES[index]!));
    replayed.add(refusalOf(again).shape);
  }
  expect(refused.size).toBe(1);
  expect([...refused][0]).toContain('"state":"refused"');
  expect(replayed.size).toBe(1);
});

test('a user who does not use the account holding it reads exactly the page of a resource that does not exist', async ({
  browser,
  request,
}) => {
  const seeded = await seedReachRequestScenario(request, 'Reach not seen');
  const executor = (agent = await connectAgent(seeded.token));
  const onFar = refusalOf(await executor.call('github__get_file_contents', readOn('far')));
  const nowhere = refusalOf(await executor.call('github__get_file_contents', readOn('nope')));

  const rosalind = await signedIn(browser, request, E2E_BELL_ADDED);
  const pageOf = async (url: string, ref: string) => {
    await rosalind.goto(url);
    await expect(rosalind).toHaveURL(/\/waiting\/[0-9a-f-]{36}$/);
    // The URL pattern matches the page before too: wait for this request's own ref.
    await expect(rosalind.getByTestId('resource-asked')).toContainText(`acme/app:${ref}`);
    return {
      finding: await rosalind.getByTestId('reach-finding').innerText(),
      grant: await rosalind.getByTestId('action-grant').count(),
      refuse: await rosalind.getByTestId('action-refuse').count(),
      account: await rosalind.getByTestId('reach-account').count(),
      undecided: await rosalind.getByTestId('sort-undecided').count(),
      // The request itself: the page around it lists the user's other requests too.
      main: await rosalind
        .locator('article')
        .filter({ has: rosalind.getByTestId('reach-finding') })
        .innerText(),
    };
  };
  const far = await pageOf(onFar.url, 'far');
  expect(far).toMatchObject({
    finding: 'Not found on your accounts.',
    grant: 0,
    refuse: 1,
    account: 0,
    undecided: 0,
  });
  // The whole page, the ref the call gave aside, reads the same.
  const nowhereNow = await pageOf(nowhere.url, 'nope');
  expect({ ...nowhereNow, main: nowhereNow.main.split('nope').join('<ref>') }).toEqual({
    ...far,
    main: far.main.split('far').join('<ref>'),
  });
  await expect(rosalind.locator('body')).not.toContainText('Reach not seen far');

  // Emmy uses that account: she finds it there. Each scenario of this instance gives her a
  // "<name> far" account outside the mission listing far, so hers reads either as the finding
  // or as one of the accounts offered, none picked for her.
  const emmy = await signedIn(browser, request, E2E_BELL_CREATOR);
  await emmy.goto(onFar.url);
  await expect(emmy.getByTestId('request-view')).toContainText(
    'On Reach not seen far, in “far-label”',
  );
});

test('an agent asks to reach a resource; the creator, her bell off, reads it; another user adds its label and the same key is served', async ({
  browser,
  request,
}) => {
  const seeded = await seedReachRequestScenario(request, 'Read the release notes');
  const executor = (agent = await connectAgent(seeded.token));

  const refused = refusalOf(await executor.call('github__get_file_contents', readOn('release-1')));
  // The refusal names no label: the person finds it on their own accounts.
  expect(refused.shape).not.toContain('release');
  const second = refusalOf(await executor.call('github__get_file_contents', readOn('release-2')));
  expect(second.id).not.toBe(refused.id);

  // ── Emmy, the creator, whose bell is off, reads it too ──────────────────
  const emmy = await signedIn(browser, request, E2E_BELL_CREATOR);
  expect(new URL(refused.url).pathname).toMatch(/^\/r\//);
  await emmy.goto(refused.url);
  await expect(emmy).toHaveURL(/\/waiting\/[0-9a-f-]{36}$/);
  await expect(emmy.getByTestId('resource-asked')).toContainText('acme/app:release-1');

  // ── Rosalind, a user, finds it in “release” and adds that label ─────────
  const rosalind = await signedIn(browser, request, E2E_BELL_ADDED);
  await rosalind.goto(refused.url);
  await expect(rosalind).toHaveURL(/\/waiting\/[0-9a-f-]{36}$/);
  await expect(rosalind.getByTestId('reach-finding')).toContainText('in “release”');
  await expect(rosalind.getByTestId('approval-arguments')).toContainText('release-1');
  await rosalind.getByRole('button', { name: 'Add this label to the mission' }).click();
  await expect(rosalind.getByTestId('reach-finding')).toHaveCount(0);

  // ── The same read, the same key: served ─────────────────────────────────
  expect(await executor.call('github__get_file_contents', readOn('release-1'))).toMatchObject({
    outcome: 'allowed',
  });

  // ── release-2, in the label just added: already reached, a yes writes nothing ─
  await rosalind.goto(second.url);
  await expect(rosalind.getByTestId('resource-asked')).toContainText('acme/app:release-2');
  await expect(rosalind.getByTestId('reach-finding')).toContainText(
    'already reached by this mission: a yes writes nothing',
  );
  await expect(rosalind.locator('body')).not.toContainText('Let the mission reach it');
  // The rediscovery names Rosalind's accounts of the service only, never Emmy's own.
  const rediscover = rosalind.getByTestId('reach-rediscover');
  // (Earlier scenarios of this instance gave her accounts of their own on the same repository.)
  await expect(
    rediscover.getByRole('button', { name: 'Rediscover Read the release notes account' }),
  ).toBeVisible();
  await expect(rediscover).not.toContainText('far');
  await rosalind.getByRole('button', { name: 'Mark it granted' }).click();
  await expect(rosalind.getByTestId('reach-finding')).toHaveCount(0);
  expect(await statusOf(executor, second.id)).toContain('"state":"granted"');
});
