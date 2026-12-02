/**
 * The setup of a local instance, as its two screens read (intent "Create my account at
 * setup knowing what each choice leaves"): the key screen says the key recovers a
 * forgotten password when the instance sends no mail; the account screen shows one card
 * for Google, Microsoft or GitHub and one for an email and a password, and says an account
 * has one sign-in method, chosen for good. The page is called as the plain async function it is, over the real
 * composition root in local mode; only `next/headers` is replaced.
 */
import { randomBytes } from 'node:crypto';

import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { getRoot, resetRoot, type GatewayRoot } from '@/server/compose';
import { loadInstanceConfig } from '@/server/config';
import { installedClients } from '@/server/config/installed-clients';

import { memoryStoreDeps } from '../../support/compose/testing';
import { appDir, outcomeOf, type Outcome } from './guard-harness';

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => request.headers }));

const WELCOME = `${appDir('welcome')}/page.tsx`;

const text = (html: string): string =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');

async function welcome(): Promise<string> {
  const page = (await import(/* @vite-ignore */ WELCOME)) as {
    default: (props: { searchParams: Promise<Record<string, string>> }) => Promise<unknown>;
  };
  const outcome: Outcome = await outcomeOf(() =>
    page.default({ searchParams: Promise.resolve({}) }),
  );
  if (outcome.kind !== 'returned') throw new Error(`the page did not render: ${outcome.kind}`);
  return renderToStaticMarkup(outcome.value as React.ReactElement);
}

let root: GatewayRoot;

beforeAll(async () => {
  root = await getRoot({
    loadConfig: () => {
      const loaded = loadInstanceConfig({
        env: {
          VAUBAAN_MASTER_KEY: randomBytes(32).toString('base64'),
          VAUBAAN_UPDATES_CHECK: 'false',
          VAUBAAN_LOCAL: 'true',
          VAUBAAN_STORE_PATH: ':memory:',
        },
      });
      return {
        ...loaded,
        config: {
          ...loaded.config,
          // Local mode makes its token at the start (compose/boot-config.ts).
          bootstrapToken: 'b'.repeat(43),
          // A build that carries the three installed-app clients.
          installedClients: installedClients(undefined, {
            google: 'google-secret',
            microsoft: '',
            github: 'github-secret',
          }),
        },
      };
    },
    logWrite: () => undefined,
    ...memoryStoreDeps,
  });
  const session = await root.auth.sessions.create({ kind: 'bootstrap' });
  request.headers = new Headers({ cookie: session.setCookie.split(';')[0] ?? '' });
});
afterAll(resetRoot);

describe('the setup of a local instance that sends no mail', () => {
  it('says on the key screen that the key recovers a forgotten password', async () => {
    await root.masterKey.service.recordGenerated();
    const html = await welcome();
    expect(text(html)).toContain('1 of 2');
    expect(html).toContain('data-testid="welcome-key-recovers-password"');
    expect(text(html)).toContain('if you forget your password, this key is how you choose');
  });

  it('shows two cards, says an account has one sign-in method, chosen for good, and how a password is recovered', async () => {
    await root.masterKey.service.confirmHandover();
    const html = await welcome();
    expect(text(html)).toContain('2 of 2');
    expect(text(html)).toContain('One sign-in method per account — your choice is final.');
    const provider = html.indexOf('data-testid="welcome-card-provider"');
    const password = html.indexOf('data-testid="welcome-card-password"');
    expect(provider).toBeGreaterThan(-1);
    expect(password).toBeGreaterThan(provider);
    // The provider card holds the three buttons; the password card holds the form.
    const providerCard = html.slice(provider, password);
    for (const brand of ['google', 'microsoft', 'github']) {
      expect(providerCard).toContain(`data-provider-logo="${brand}"`);
    }
    expect(html.slice(password)).toContain('data-testid="welcome-account-form"');
    expect(html.slice(password)).toContain('data-testid="welcome-password-recovery"');
  });
});
