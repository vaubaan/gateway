/**
 * The session the capture browses with. Two ways in (handbook screen-capture):
 *
 * - **A real gateway**: the person signs in in their own browser, copies the value of the
 *   `__Host-vbn_session` cookie (DevTools → Application → Cookies), and puts it in a file
 *   readable by them only. `sessionFromCookie` turns it into a Playwright storage state. The
 *   machine that captures never sees a password, a second factor or a sign-in provider.
 * - **Demo mode**: `demoSignIn` signs a demo person in through the demo's account picker and
 *   enrols their second factor, as the browser tests do.
 */
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';

import type { Browser } from '@playwright/test';

import { base32Decode, totpCode, totpStepOf } from '../../src/server/crypto/totp';

/** The gateway's session cookie behind TLS (`server/auth/cookies.ts`). */
export const SESSION_COOKIE = '__Host-vbn_session';

/** Writes a storage state holding the session cookie whose value is in `cookieFile`. */
export function sessionFromCookie(origin: string, cookieFile: string, statePath: string): void {
  const value = readFileSync(cookieFile, 'utf8').trim();
  if (!/^[A-Za-z0-9_-]{16,}$/.test(value)) {
    throw new Error(
      `${cookieFile} does not hold a session cookie value (copy the value only, not the name)`,
    );
  }
  const url = new URL(origin);
  const state = {
    cookies: [
      {
        name: SESSION_COOKIE,
        value,
        domain: url.hostname,
        path: '/',
        expires: -1,
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
      },
    ],
    origins: [],
  };
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

/**
 * Signs `person` in on a demo instance (`npm run demo`) and saves the session. Writes: the
 * sign-in and the second factor's enrolment are the demo's, before any capture.
 */
export async function demoSignIn(
  browser: Browser,
  origin: string,
  person: string,
  statePath: string,
): Promise<void> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(new URL('/auth/login?return_to=/', origin).href);
  // The demo's account picker (`demo-idp.ts`): one link per person.
  await page.locator(`a.account[href*="account=${person}"]`).click();
  const host = new URL(origin).host;
  await page.waitForURL((url) => url.host === host && !url.pathname.startsWith('/auth/'));
  await page.waitForLoadState();
  if (new URL(page.url()).pathname === '/login/second-factor') {
    const shown = (await page.getByTestId('totp-secret').locator('code').innerText()).replace(
      /\s/g,
      '',
    );
    const secret = base32Decode(shown);
    if (!secret) throw new Error('the second factor page shows no secret');
    await page
      .getByLabel(/^The code the app shows now/)
      .fill(totpCode(secret, totpStepOf(Date.now())));
    await page.getByRole('button', { name: 'Confirm' }).click();
    await page.waitForURL(/\/settings\/security\?notice=/);
  }
  if (new URL(page.url()).pathname.startsWith('/login')) {
    throw new Error(`${person} could not sign in: the demo answered ${page.url()}`);
  }
  await context.storageState({ path: statePath });
  chmodSync(statePath, 0o600);
  await context.close();
}
