/**
 * The first pages a person reads, without a browser: the sign-in page and the home of
 * someone who has nothing yet. The pages are called as the plain async functions they
 * are over the real composition root (`:memory:` store, one OpenID Connect sign-in
 * provider switched on); only `next/headers` is replaced, to carry the request cookie.
 *
 * The sign-in names the gateway, offers its one way in and says why an attempt failed by
 * its code; a signed-in person is sent home, unless an attempt failed. The first run
 * leads to the first account, with nothing waiting, nothing running and no setup list for
 * a person who does not administer; the inbox says in one sentence that nothing waits.
 * What the first run draws, word by word, is `now-and-waiting.test.tsx`; who is on a
 * first run is `tests/integration/now/now.test.ts`.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { getRoot, resetRoot, type GatewayRoot } from '@/server/compose';
import { loadInstanceConfig } from '@/server/config';

import { saveTestOidcSignInProvider } from '../../support/auth/testing';
import { memoryStoreDeps } from '../../support/compose/testing';
import { validEnv } from '../../support/config/testing';
import { appDir, outcomeOf, renderPage, type Outcome } from './guard-harness';

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => request.headers }));

const HOST = 'gateway.example.com';
const LOGIN = `${appDir('(public)')}/login/page.tsx`;

const text = (html: string): string =>
  html
    .replace(/<wbr\/?>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');

function markup(outcome: Outcome): string {
  if (outcome.kind !== 'returned') throw new Error(`the page did not render: ${outcome.kind}`);
  return renderToStaticMarkup(outcome.value as React.ReactElement);
}

/** `/login` with these query parameters. */
async function login(params: Record<string, string> = {}): Promise<Outcome> {
  const page = (await import(/* @vite-ignore */ LOGIN)) as {
    default: (props: { searchParams: Promise<Record<string, string>> }) => Promise<unknown>;
  };
  return outcomeOf(() => page.default({ searchParams: Promise.resolve(params) }));
}

let root: GatewayRoot;

beforeAll(async () => {
  root = await getRoot({
    loadConfig: () =>
      loadInstanceConfig({ env: validEnv({ VAUBAAN_PUBLIC_URL: `https://${HOST}` }) }),
    logWrite: () => undefined,
    ...memoryStoreDeps,
  });
  await saveTestOidcSignInProvider(root.store.config, {
    issuer: 'https://idp.example.com/',
    clientId: 'first-pages-client',
    clientSecret: 'first-pages-secret',
  });
});
afterAll(resetRoot);

async function signedIn(): Promise<void> {
  const user = await root.store.users.upsertFromIdp({
    issuer: 'https://idp.example.com/',
    subject: 'nora',
    email: 'nora@example.com',
    displayName: 'Nora Lindqvist',
  });
  const session = await root.auth.sessions.create({
    kind: 'user',
    userId: user.id,
    login: { email: 'nora@example.com', groups: [] },
  });
  request.headers = new Headers({ cookie: session.setCookie.split(';')[0] ?? '' });
}

describe('the sign-in page', () => {
  it('names the gateway, offers its one way in, and stands alone, outside the shell', async () => {
    request.headers = new Headers();
    const html = markup(await login());
    expect(html).toMatch(new RegExp(`<h1[^>]*>Sign in to ${HOST.replace(/\./g, '\\.')}</h1>`));
    expect(text(html)).toContain('Nobody has a password here.');
    expect(html.match(/>Continue with [^<]+</g)).toEqual(['>Continue with idp.example.com<']);
    expect(html).toContain('data-testid="build-footer"');
    expect(html).not.toContain('aria-label="Main"');
  });

  it('says why an attempt failed by its code, and nothing for an unknown code', async () => {
    request.headers = new Headers();
    expect(text(markup(await login({ error: 'login-expired' })))).toContain(
      'The sign-in attempt expired',
    );
    expect(markup(await login({ error: 'not-a-code' }))).not.toContain('data-testid="login-error"');
  });

  it('sends a signed-in person home, unless an attempt failed: then it says the session is still open', async () => {
    await signedIn();
    expect(await login()).toEqual({ kind: 'redirect', to: '/' });
    const html = markup(await login({ error: 'login-expired' }));
    expect(text(html)).toContain('The sign-in attempt expired');
    expect(html).toMatch(/<h1[^>]*>You are signed in<\/h1>/);
    const who = text(html.slice(html.indexOf('data-testid="signed-in-as"')));
    expect(who).toContain('Nora Lindqvist');
    expect(who).toContain('nora@example.com');
    expect(html).toMatch(/href="\/"[^>]*>Open the gateway|>Open the gateway</);
    expect(text(html)).not.toContain('recomputed from your teams');
  });
});

describe('the first run of someone who has nothing yet', () => {
  it('leads to the first account; nothing waits, nothing runs, no setup for a person', async () => {
    await signedIn();
    const html = markup(await renderPage(`${appDir('(app)')}/page.tsx`));
    expect(html).toMatch(/<h1[^>]*><span>Welcome, Nora<\/span><\/h1>/);
    const steps = html.slice(html.indexOf('data-testid="now-steps"'));
    expect(steps.match(/<li/g)).toHaveLength(3);
    expect(steps).toContain('href="/accounts/new"');
    for (const absent of ['now-setup', 'now-waiting', 'now-running', 'open-request-count']) {
      expect(html, absent).not.toContain(`data-testid="${absent}"`);
    }
  });

  it('the inbox of someone nobody asked anything is one sentence', async () => {
    await signedIn();
    const html = markup(await renderPage(`${appDir('(app)')}/waiting/page.tsx`));
    expect(text(html.slice(html.indexOf('data-testid="waiting-empty"')))).toContain(
      'Nothing waits for you.',
    );
  });
});
