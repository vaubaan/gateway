/**
 * Settings and Administration as a person and as an administrator read them, without a
 * browser: the local navigation of Settings (`settingsNav`), and the pages called as the
 * plain async functions they are over the real composition root (`:memory:` store), only
 * `next/headers` replaced to carry the request cookie. What the pages say: the interface
 * reference offered to an administrator only, Administration refused in one sentence to a
 * person inside the shell, the Setup checklist, People, the scheduled backup off without a bucket, and every plugin
 * this gateway runs on Administration › Plugins with its version.
 *
 * Layout, focus and the theme are the browser's (`tests/e2e/shell.spec.ts`).
 */
import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppShell } from '@/components/shell/AppShell';
import { settingsNav } from '@/components/shell/settings-nav';
import { getRoot, resetRoot, type GatewayRoot } from '@/server/compose';
import { loadInstanceConfig } from '@/server/config';

import { saveTestOidcSignInProvider } from '../../support/auth/testing';
import { memoryStoreDeps } from '../../support/compose/testing';
import { validEnv } from '../../support/config/testing';
import { appDir, outcomeOf, renderPage, type Outcome } from './guard-harness';

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const jar = new Map(
      (request.headers.get('cookie') ?? '')
        .split(';')
        .map((pair) => pair.trim().split('='))
        .filter(([name]) => name)
        .map(([name, ...value]) => [name!, value.join('=')] as const),
    );
    return {
      get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
      has: (name: string) => jar.has(name),
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    };
  },
}));

const ADMIN = 'ops@example.com';
const PERSON = 'dev@example.com';

const labels = (administrator: boolean): string[][] =>
  settingsNav(administrator).map((group) => group.items.map((item) => item.label));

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

describe('the local navigation of Settings', () => {
  it('leads a person to their own pages only, and an administrator to the gateway’s too', () => {
    expect(labels(false)).toEqual([['Preferences', 'Notifications']]);
    expect(labels(true)).toEqual([
      ['Preferences', 'Notifications'],
      ['Setup', 'Sign-in', 'People', 'Teams', 'Telemetry', 'Encryption', 'Plugins'],
    ]);
  });

  it('has no Connected apps any more: an agent prepares missions through the Vaubaan account', () => {
    expect(labels(true).flat()).not.toContain('Connected apps');
  });
});

describe('Settings and Administration over the real root', () => {
  let root: GatewayRoot;

  beforeAll(async () => {
    root = await getRoot({
      loadConfig: () =>
        loadInstanceConfig({
          env: validEnv({
            VAUBAAN_PUBLIC_URL: 'https://gateway.example.com',
            VAUBAAN_ADMIN_EMAILS: ADMIN,
          }),
        }),
      logWrite: () => undefined,
      ...memoryStoreDeps,
    });
    await saveTestOidcSignInProvider(root.store.config, {
      issuer: 'https://idp.example.com/',
      clientId: 'settings-pages-client',
      clientSecret: 'settings-pages-secret',
      claims: { sub: 'sub', email: 'email', groups: 'groups' },
      allowedEmailDomains: [],
    });
  });
  afterAll(resetRoot);

  async function signedInAs(email: string): Promise<void> {
    const user = await root.store.users.upsertFromIdp({
      issuer: 'https://idp.example.com/',
      subject: email,
      email,
    });
    const session = await root.auth.sessions.create({
      kind: 'user',
      userId: user.id,
      login: { email, groups: [] },
    });
    request.headers = new Headers({ cookie: session.setCookie.split(';')[0] ?? '' });
  }

  it('offers the interface reference to an administrator only', async () => {
    const page = `${appDir('(app)')}/settings/page.tsx`;
    await signedInAs(PERSON);
    const person = markup(await renderPage(page));
    expect(person).not.toContain('data-testid="settings-interface-reference"');
    expect(text(person)).not.toContain('Interface reference');

    await signedInAs(ADMIN);
    const administrator = markup(await renderPage(page));
    expect(administrator).toContain('data-testid="settings-interface-reference"');
    expect(text(administrator)).toContain('Interface reference');
  });

  it('tells a person who does not administer so, in the shell, with the way home', async () => {
    await signedInAs(PERSON);
    const layout = (await import(`${appDir('admin/(guarded)')}/layout.tsx`)) as {
      default: (props: { children: React.ReactNode }) => Promise<unknown>;
    };
    const outcome = await outcomeOf(() => layout.default({ children: <p>secret</p> }));
    // Inside the shell, whose navigation needs a router: what it draws inside the frame.
    if (outcome.kind !== 'returned' || !isValidElement<{ children: ReactNode }>(outcome.value)) {
      throw new Error(`the layout did not render: ${outcome.kind}`);
    }
    expect(outcome.value.type).toBe(AppShell);
    const html = renderToStaticMarkup(<>{outcome.value.props.children}</>);
    expect(html).toContain('data-testid="not-administrator"');
    expect(text(html)).toContain('You do not administer this gateway');
    expect(html).toMatch(/href="\/"[^>]*>Go to Now|>Go to Now</);
    expect(html).not.toContain('secret');
  });

  it('Setup says what is done and what is left, and who administers and what they cannot do', async () => {
    await signedInAs(ADMIN);
    const html = markup(await renderPage(`${appDir('admin/(guarded)')}/page.tsx`));
    const checklist = text(html.slice(html.indexOf('data-testid="setup-checklist"')));
    expect(checklist).toMatch(/\d of \d done/);
    const signIn = html.slice(html.indexOf('data-testid="setup-sign-in"'));
    expect(text(signIn)).toContain('Sign-in through');
    expect(html).toContain('data-testid="setup-address"');
    expect(text(html.slice(html.indexOf('data-testid="setup-address"')))).toContain(
      'gateway.example.com',
    );
    const rule = text(html.slice(html.indexOf('data-testid="administrators"')));
    expect(rule).toContain(ADMIN);
    expect(rule).toContain('Cannot read a key');
  });

  it('People: one line each, the administrator said in words, no button on one’s own line', async () => {
    await signedInAs(ADMIN);
    const html = markup(await renderPage(`${appDir('admin/(guarded)')}/users/page.tsx`));
    const people = html.slice(html.indexOf('data-testid="people"'));
    const own = [...people.matchAll(/<tr[^>]*>[\s\S]*?<\/tr>/g)]
      .map((row) => row[0])
      .find((row) => row.includes(ADMIN));
    expect(own).toBeDefined();
    expect(text(own!)).toMatch(/\byou\b/);
    expect(text(own!)).toMatch(/\badmin/);
    expect(own).not.toContain('<button');
  });

  it('Encryption says the scheduled backup is off without a bucket, and how to turn it on', async () => {
    await signedInAs(ADMIN);
    const html = markup(await renderPage(`${appDir('admin/(guarded)')}/encryption/page.tsx`));
    const backup = text(html.slice(html.indexOf('data-testid="backup-status"')));
    expect(backup).toContain('Scheduled backup');
    expect(backup).toContain('Off. This gateway backs nothing up by itself.');
    expect(backup).toContain('backup.s3.*');
  });

  it('Plugins lists every plugin this gateway runs, bundled, with its version; the check is off', async () => {
    await signedInAs(ADMIN);
    const html = markup(await renderPage(`${appDir('admin/(guarded)')}/plugins/page.tsx`));
    const enabled = root.plugins.entries.filter((entry) => entry.enabled);
    expect(enabled.length).toBeGreaterThan(0);
    for (const entry of enabled) {
      const row = html.slice(html.indexOf(`data-testid="plugin-${entry.id}"`));
      expect(text(row)).toContain(`${entry.id} · ${entry.version} · bundled with the image`);
      expect(html).toContain(`href="/reference/${entry.id}"`);
    }
    expect(html).not.toContain('data-testid="updates-notices"');
    expect(text(html)).toContain('The versions check is off');
    expect(html).not.toContain('data-testid="updates-check-now"');
  });
});
