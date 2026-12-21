/**
 * How a Playwright browser reaches the ephemeral instance.
 *
 * The instance's `public_url` is always https (cookies are `Secure`, the
 * origin check compares with it), while the launcher listens on plain http on
 * 127.0.0.1. Rather than terminating TLS in a test, the browser context routes
 * every request for the public origin to the local listener and hands the
 * response back unchanged: the page lives on `https://gateway.e2e.test`, with
 * real cookies and a real `Origin` header, exactly as behind a TLS
 * terminator. The pages a browser is sent to outside the instance — the
 * simulated IdP's consent screen, the pages of a mocked service —
 * are answered by the launcher's control endpoints: the "user" consents and
 * the browser is sent back with what the real page would hand over.
 */
import { base32Decode, totpCode, totpStepOf } from '../../src/server/crypto/totp';
import {
  expect,
  type APIRequestContext,
  type BrowserContext,
  type Locator,
  type Page,
  type Route,
} from '@playwright/test';

import { controlUrl, GITHUB_SIGN_IN_BASE, IDP_ISSUER, localOrigin, PUBLIC_URL } from './instance';

/** Headers that describe the browser's connection, not the request. */
const HOP_HEADERS = new Set(['host', 'account', 'content-length', 'accept-encoding']);

async function forwardedHeaders(route: Route): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(await route.request().allHeaders())) {
    if (name.startsWith(':') || HOP_HEADERS.has(name)) continue;
    headers[name] = value;
  }
  return headers;
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/**
 * Playwright does not run route handlers for the hops of a redirect it was
 * handed, so a 3xx answered to a navigation would leave the browser alone
 * with a host that does not resolve. A navigation redirect is therefore
 * answered as a page that navigates (keeping its `Set-Cookie` headers), and
 * the next URL is a fresh, routed navigation.
 */
async function fulfillRedirect(route: Route, location: string, setCookies: string[]) {
  const target = new URL(location, route.request().url()).href;
  await route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    headers: setCookies.length > 0 ? { 'set-cookie': setCookies.join('\n') } : {},
    body: `<!doctype html><meta http-equiv="refresh" content="0;url=${escapeAttribute(target)}">`,
  });
}

/**
 * A request still in flight when its test ends (a link prefetch, typically)
 * fails with "Target page, context or browser has been closed" or, when the
 * answer arrived just as the page went away, "Fetch response has been
 * disposed". Nobody waits for that answer; anything else is a real failure
 * and is rethrown.
 */
function ignoreClosedTarget(err: unknown): void {
  // "Test ended" is the same situation seen from the route: a prefetch still in flight when
  // the test returns. Nothing was asserted on that request.
  if (err instanceof Error && /has been (closed|disposed)|Test ended/.test(err.message)) return;
  throw err;
}

async function forwardToInstance(route: Route): Promise<void> {
  const request = route.request();
  const url = new URL(request.url());
  const navigation = request.isNavigationRequest();
  const response = await route.fetch({
    url: `${localOrigin()}${url.pathname}${url.search}`,
    headers: await forwardedHeaders(route),
    // A navigation's redirects are the browser's to follow: they carry the session cookies.
    maxRedirects: navigation ? 0 : undefined,
  });
  const location = response.headers().location;
  if (navigation && response.status() >= 300 && response.status() < 400 && location) {
    const setCookies = response
      .headersArray()
      .filter((h) => h.name.toLowerCase() === 'set-cookie')
      .map((h) => h.value);
    await fulfillRedirect(route, location, setCookies);
    return;
  }
  await route.fulfill({ response });
}

export async function routeToInstance(context: BrowserContext): Promise<void> {
  await context.route(`${PUBLIC_URL}/**`, (route) =>
    forwardToInstance(route).catch(ignoreClosedTarget),
  );

  await context.route(`${IDP_ISSUER}/authorize**`, async (route) => {
    const url = new URL(route.request().url());
    const consent = await route.fetch({
      url: `${controlUrl('/idp/authorize')}${url.search}`,
    });
    const { callback } = (await consent.json()) as { callback: string };
    await fulfillRedirect(route, callback, []);
  });

  // The consent page of the simulated GitHub sign-in (the sign-in spec only).
  await context.route(`${GITHUB_SIGN_IN_BASE}/login/oauth/authorize**`, async (route) => {
    const url = new URL(route.request().url());
    const consent = await route.fetch({
      url: `${controlUrl('/github/authorize')}${url.search}`,
    });
    const { callback } = (await consent.json()) as { callback: string };
    await fulfillRedirect(route, callback, []);
  });

  // The service pages of the connect flows (which ones is the launcher's to say).
  const listed = await context.request.get(controlUrl('/service-pages'));
  const { pages } = (await listed.json()) as { pages: string[] };
  for (const page of pages) {
    await context.route(`${page}**`, async (route) => {
      const visited = encodeURIComponent(route.request().url());
      const step = await route.fetch({
        url: `${controlUrl('/service-page')}?url=${visited}`,
      });
      const { callback } = (await step.json()) as { callback: string };
      await fulfillRedirect(route, callback, []);
    });
  }
}

export interface TokenCheck {
  readonly outcome: 'verified' | 'retired' | 'unknown';
  readonly reason: 'rotated' | 'revoked' | null;
  readonly mission_status: string | null;
}

/** Asks the instance what `MissionService.verifyToken` says of a bearer. */
export async function checkToken(request: APIRequestContext, token: string): Promise<TokenCheck> {
  const response = await request.post(controlUrl('/verify-token'), {
    data: { token },
  });
  if (!response.ok()) throw new Error(`verify-token answered ${response.status()}`);
  return (await response.json()) as TokenCheck;
}

/**
 * Chooses who the simulated IdP signs in at the next consent. There is no
 * default user: every spec calls this in its `beforeEach` (and again when a
 * scenario changes hands).
 */
/**
 * The gateway's own second factor at the end of a sign-in (ADR
 * administrators-live-in-the-instance §7), answered as the person's authenticator app
 * would: the enrolment with the secret the page shows (then "continue" past the
 * recovery codes), or the code of the factor enrolled earlier. Nothing when the
 * sign-in asked none.
 */
export async function passSecondFactor(
  page: Page,
  request: APIRequestContext,
  email: string,
): Promise<void> {
  // The sign-in hops through the service and the callback: wait for the page it lands on.
  const gateway = new URL(PUBLIC_URL).host;
  await page.waitForURL((url) => url.host === gateway && !url.pathname.startsWith('/auth/'));
  await page.waitForLoadState();
  const path = new URL(page.url()).pathname;
  if (path === '/login/second-factor') {
    const shown = (await page.getByTestId('totp-secret').locator('code').innerText()).replace(
      /\s/g,
      '',
    );
    const bytes = base32Decode(shown);
    if (!bytes) throw new Error(`not a base32 secret: ${shown}`);
    await page
      .getByLabel(/^The code the app shows now/)
      .fill(totpCode(bytes, totpStepOf(Date.now())));
    await page.getByRole('button', { name: 'Confirm' }).click();
    await page.waitForURL(/\/settings\/security\?notice=/);
    const next = page.getByTestId('continue-after-enrolment').getByRole('link');
    if (await next.count()) await next.click();
    return;
  }
  if (path === '/login/code') {
    const response = await request.post(controlUrl('/factor/code'), { data: { email } });
    if (!response.ok()) throw new Error(`factor/code answered ${response.status()}`);
    const { code } = (await response.json()) as { code: string };
    await page.getByLabel(/^Code/).fill(code);
    await page.getByRole('button', { name: 'Sign in' }).click();
  }
}

export async function signInAs(
  request: APIRequestContext,
  user: { readonly sub: string; readonly email: string; readonly name: string },
): Promise<void> {
  const response = await request.post(controlUrl('/idp/next-user'), {
    data: user,
  });
  if (!response.ok()) throw new Error(`idp/next-user answered ${response.status()}`);
}

export interface SmallMission {
  readonly mission_id: string;
  /** The mission token, as the creator would paste it into the agent's environment. */
  readonly token: string;
}

/**
 * Issues a mission of Ada on her GitHub account with a two-action quota on
 * `github.read-code` and hands back its token. The calls are the spec's to
 * make, over HTTP on `/mcp` (`agent.ts`).
 */
export async function issueSmallMission(
  request: APIRequestContext,
  name: string,
): Promise<SmallMission> {
  const response = await request.post(controlUrl('/small-mission'), {
    data: { name },
  });
  if (!response.ok()) throw new Error(`small-mission answered ${response.status()}`);
  return (await response.json()) as SmallMission;
}

/**
 * Issues a mission of the approver (`E2E_APPROVER_USER`) from the GitHub plugin's
 * macro-actions at the developer trust levels, on an account of their own, and hands
 * back its token. Some of its risks are gated `approval`.
 */
export async function issueDeveloperMission(
  request: APIRequestContext,
  name: string,
): Promise<SmallMission> {
  const response = await request.post(controlUrl('/developer-mission'), {
    data: { name },
  });
  if (!response.ok()) throw new Error(`developer-mission answered ${response.status()}`);
  return (await response.json()) as SmallMission;
}

/**
 * A GitHub account whose one user is the users spec's Ines (a token of the mocked GitHub,
 * so calls go through), and with `supabase` a Supabase account of hers too; Ines, the people
 * she adds and the operator known to the instance as if each had signed in once.
 */
export async function seedUsersScenario(
  request: APIRequestContext,
  accountName: string,
  options: { readonly supabase?: boolean } = {},
): Promise<{ account_id: string; supabase_account_id: string | null }> {
  const response = await request.post(controlUrl('/users-scenario'), {
    data: { name: accountName, supabase: options.supabase ?? false },
  });
  if (!response.ok()) throw new Error(`users-scenario answered ${response.status()}`);
  return (await response.json()) as { account_id: string; supabase_account_id: string | null };
}

/**
 * The bells spec's cast: Emmy's GitHub account, Rosalind added as a user, a mission of
 * Emmy's on it at the developer trust levels, and its token.
 */
export async function seedBellsScenario(
  request: APIRequestContext,
  name: string,
): Promise<SmallMission & { account_id: string }> {
  const response = await request.post(controlUrl('/bells-scenario'), { data: { name } });
  if (!response.ok()) throw new Error(`bells-scenario answered ${response.status()}`);
  return (await response.json()) as SmallMission & { account_id: string };
}

/** The label request spec's cast, account (two labels, Rosalind the only bell lit) and mission. */
export async function seedReachRequestScenario(
  request: APIRequestContext,
  name: string,
): Promise<SmallMission & { account_id: string }> {
  const response = await request.post(controlUrl('/reach-request-scenario'), { data: { name } });
  if (!response.ok()) throw new Error(`reach-request-scenario answered ${response.status()}`);
  return (await response.json()) as SmallMission & { account_id: string };
}

export async function seedAccountRequestScenario(
  request: APIRequestContext,
  name: string,
): Promise<SmallMission & { account_id: string }> {
  const response = await request.post(controlUrl('/account-request-scenario'), { data: { name } });
  if (!response.ok()) throw new Error(`account-request-scenario answered ${response.status()}`);
  return (await response.json()) as SmallMission & { account_id: string };
}

export interface UpstreamLog {
  /** The token of Ada's GitHub account, as pasted: never to reach a browser or an executor. */
  readonly account_token: string;
  readonly calls: readonly {
    readonly method: string;
    readonly url: string;
    readonly with_account_token: boolean;
  }[];
}

/** What the mocked service received since the instance started. */
export async function upstreamLog(request: APIRequestContext): Promise<UpstreamLog> {
  const response = await request.get(controlUrl('/upstream'));
  if (!response.ok()) throw new Error(`upstream answered ${response.status()}`);
  return (await response.json()) as UpstreamLog;
}

export interface SeededDay {
  readonly mission_id: string;
  readonly claim_id: string;
  readonly approval_id: string;
}

/**
 * Issues a mission for the audit user and leaves a day of calls on it. The one
 * fixture recorded below the door (through the root's budget and audit
 * writer): it holds gated and refused calls no mocked service could answer.
 */
export async function seedDay(request: APIRequestContext): Promise<SeededDay> {
  const response = await request.post(controlUrl('/seed-day'));
  if (!response.ok()) throw new Error(`seed-day answered ${response.status()}`);
  return (await response.json()) as SeededDay;
}

/**
 * Opens a disclosure (`components/ui/Disclosure.tsx`) and waits until it is open. A click that
 * lands before the page has hydrated does nothing, so it clicks again until `aria-expanded` says
 * the panel is shown.
 */
export async function openDisclosure(button: Locator): Promise<void> {
  await expect(async () => {
    if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
  }).toPass();
}

export interface LongData {
  readonly mission_id: string;
  readonly account_id: string;
  /** One of the two open requests of the mission (a merge waiting for an approval). */
  readonly approval_id: string;
}

/**
 * Seeds the layout spec's user (`E2E_LAYOUT_USER`) with `LONG_DATA`: a GitHub account, a
 * mission, a call and two open requests whose every name is as long as a real one gets.
 */
export async function seedLongData(request: APIRequestContext): Promise<LongData> {
  const response = await request.post(controlUrl('/long-data'));
  if (!response.ok()) throw new Error(`long-data answered ${response.status()}`);
  return (await response.json()) as LongData;
}

/** The levels of a plugin's macro-actions that give a label its rights (`{ read: 'trusting' }`). */
export type MacroLevels = Readonly<Record<string, 'careful' | 'trusting' | 'autonomous'>>;

/**
 * What an account's users set on its labels, until the account screen edits rights and offers
 * presets (Lot 6): each label's rules (`when`, first match wins) and its rights as the plugin's
 * macro-actions give them at `levels`; `account` gives the built-in label "account" its rights.
 */
export async function setAccountLabels(
  request: APIRequestContext,
  accountId: string,
  spec: {
    readonly labels?: Readonly<
      Record<string, { readonly when: readonly string[]; readonly levels: MacroLevels }>
    >;
    /** The resource type the labels hold, on an account whose seeded items name none. */
    readonly level?: string;
    readonly account?: MacroLevels;
    /** A quota a user sets by hand on a right, on every label above and on "account". */
    readonly quotas?: Readonly<Record<string, number>>;
  },
): Promise<void> {
  const response = await request.post(controlUrl('/account-labels'), {
    data: { account_id: accountId, ...spec },
  });
  if (!response.ok()) {
    throw new Error(`account-labels answered ${response.status()}: ${await response.text()}`);
  }
}

/**
 * A GitHub account of Ada's own (`E2E_USER`) on the mocked repository, named `name`, its
 * three branches listed and no label yet; returns its id. Shown as `GitHub · <name>`.
 */
export async function seedOwnGithub(request: APIRequestContext, name: string): Promise<string> {
  const response = await request.post(controlUrl('/github-account'), { data: { name } });
  if (!response.ok()) throw new Error(`github-account answered ${response.status()}`);
  return ((await response.json()) as { account_id: string }).account_id;
}

/**
 * A GitHub account of Ada's of its own (the mocked GitHub's token), sorted into the label
 * `small` like her main one, and a small mission on it named `name`; its token. For a spec
 * whose user then changes that account's labels.
 */
export async function seedPermissionScenario(
  request: APIRequestContext,
  name: string,
): Promise<SmallMission & { readonly account_id: string }> {
  const response = await request.post(controlUrl('/permission-scenario'), { data: { name } });
  if (!response.ok()) throw new Error(`permission-scenario answered ${response.status()}`);
  return (await response.json()) as SmallMission & { readonly account_id: string };
}
