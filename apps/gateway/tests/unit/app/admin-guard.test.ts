/**
 * The Administration surface refuses a non-operator in every page and route,
 * not only in its layout: the App Router can render a page segment without
 * its layout, so the layout guard is navigation chrome, never the boundary.
 *
 * No browser here: `requireOperator()` and each page are called as the plain
 * async functions they are, over the real composition root (`:memory:`
 * store); only `next/headers` is replaced, to carry the request cookie.
 *
 * `requireOperator()` gets a fresh root per test (it revokes the bootstrap token,
 * configures a sign-in provider). The pages and routes are refused or rendered:
 * they share one root, with the identity provider configured, and after each test
 * the store is compared with the state it was built in, the people, their groups
 * and sessions the tests sign in with left out. A revoked bootstrap session is
 * proved once, at `requireOperator()`, which every page and route calls first.
 */
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { requireOperator } from '@/lib/auth/session';
import { SESSION_COOKIE } from '@/server/auth';
import { getRoot, resetRoot, type GatewayRoot } from '@/server/compose';
import { memoryStoreDeps } from '../../support/compose/testing';
import { loadInstanceConfig } from '@/server/config';
import { validEnv } from '../../support/config/testing';

import { appDir, outcomeOf, renderPage, returnedRoot, surfaceFiles } from './guard-harness';
import { saveTestOidcSignInProvider } from '../../support/auth/testing';

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => request.headers }));

const PUBLIC_URL = 'https://gateway.example.com';
const ADMIN_GROUP = 'gateway-admins';
const ISSUER = 'https://idp.example.com/';
const CLIENT_ID = 'admin-guard-client-id';

const GUARDED_DIR = appDir('admin/(guarded)');
const PAGES = surfaceFiles(GUARDED_DIR, 'page.tsx');
const ROUTES = surfaceFiles(GUARDED_DIR, 'route.ts');

/** Every row of every table but the people, groups and sessions a test signs in with, as text. */
function storeContentOf(root: GatewayRoot): string {
  const signingIn = ['users', 'groups', 'group_members', 'web_sessions'];
  const tables = root.store.db
    .prepare<[], { name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all()
    .map((table) => table.name)
    .filter((name) => !signingIn.includes(name));
  return JSON.stringify(
    tables.map((name) => [name, root.store.db.prepare(`SELECT * FROM "${name}"`).all()]),
  );
}

describe('the Administration surface authorizes in every page and route', () => {
  let root: GatewayRoot;

  async function freshRoot(): Promise<void> {
    request.headers = new Headers();
    root = await getRoot({
      loadConfig: () =>
        loadInstanceConfig({
          env: validEnv({ VAUBAAN_PUBLIC_URL: PUBLIC_URL, VAUBAAN_ADMIN_GROUP: ADMIN_GROUP }),
        }),
      logWrite: () => undefined,
      ...memoryStoreDeps,
    });
  }

  function present(setCookie: string): void {
    request.headers = new Headers({ cookie: setCookie.split(';')[0] ?? '' });
  }

  async function signInUser(subject: string, groups: readonly string[]): Promise<void> {
    const email = `${subject}@example.com`;
    const user = await root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject,
      email,
    });
    await root.store.groups.syncIdpMemberships(user.id, groups, 'idp');
    const session = await root.auth.sessions.create({
      kind: 'user',
      userId: user.id,
      login: { email, groups },
    });
    present(session.setCookie);
  }

  async function signInBootstrap(): Promise<void> {
    present((await root.auth.sessions.create({ kind: 'bootstrap' })).setCookie);
  }

  async function configureIdp(): Promise<void> {
    await saveTestOidcSignInProvider(root.store.config, {
      issuer: ISSUER,
      clientId: CLIENT_ID,
      clientSecret: 'admin-guard-client-secret',
      claims: { sub: 'sub', email: 'email', groups: 'groups' },
      allowedEmailDomains: [],
    });
  }

  describe('requireOperator()', () => {
    beforeEach(freshRoot);
    afterEach(resetRoot);

    it('sends a visitor with no session to the bootstrap page while the token is the only way in', async () => {
      expect(await outcomeOf(requireOperator)).toEqual({
        kind: 'redirect',
        to: '/admin/bootstrap',
      });
    });

    it('sends a visitor with no session to the sign-in once an identity provider exists', async () => {
      await configureIdp();
      expect(await outcomeOf(requireOperator)).toEqual({ kind: 'redirect', to: '/login' });
    });

    it('treats a cookie that names no session as no session', async () => {
      request.headers = new Headers({ cookie: `${SESSION_COOKIE}=${'A'.repeat(43)}` });
      expect(await outcomeOf(requireOperator)).toMatchObject({ kind: 'redirect' });
    });

    it('answers "not found" to a signed-in user who does not match the admin rule', async () => {
      await signInUser('dev', ['developers']);
      expect(await outcomeOf(requireOperator)).toEqual({ kind: 'not-found' });
    });

    it('returns the root and the principal to an operator', async () => {
      await signInUser('ops', [ADMIN_GROUP]);
      const outcome = await outcomeOf(requireOperator);
      expect(outcome).toMatchObject({
        kind: 'returned',
        value: { principal: { kind: 'user', isOperator: true } },
      });
      expect(returnedRoot(outcome)).toBe(root);
    });

    it('lets the bootstrap operator in while the token is active, and nobody once it is revoked', async () => {
      await signInBootstrap();
      expect(await outcomeOf(requireOperator)).toMatchObject({
        kind: 'returned',
        value: { principal: { kind: 'bootstrap' } },
      });
      await root.auth.bootstrap.revoke();
      expect(await outcomeOf(requireOperator)).toEqual({ kind: 'redirect', to: '/login' });
    });
  });

  it('finds the pages and the routes of the surface', () => {
    expect(PAGES.map((p) => p.name).sort()).toEqual(
      [
        'encryption/page.tsx',
        'first-administrator/page.tsx',
        'groups/page.tsx',
        'identity-provider/page.tsx',
        'identity-provider/new/page.tsx',
        'identity-provider/[id]/page.tsx',
        'identity-provider/[id]/test/page.tsx',
        'page.tsx',
        'plugins/page.tsx',
        'plugins/catalog/page.tsx',
        'telemetry/page.tsx',
        'users/page.tsx',
      ].sort(),
    );
    expect(ROUTES.length).toBeGreaterThan(0);
  });

  /** The params a page with a dynamic segment renders for: the sign-in provider `idp` saved by `configureIdp`. */
  const PAGE_PARAMS: Readonly<Record<string, Record<string, string>>> = {
    'identity-provider/[id]/page.tsx': { id: 'idp' },
    'identity-provider/[id]/test/page.tsx': { id: 'idp' },
  };

  describe('the pages and routes, on one root they leave as they found it', () => {
    let pristine: string;
    beforeAll(async () => {
      await freshRoot();
      await configureIdp();
      // A page may create the instance's push keys on its first render, once for the
      // instance's life: made here, they are part of the state compared.
      await root.notifications.vapid.publicKey();
      pristine = storeContentOf(root);
    });
    beforeEach(() => {
      request.headers = new Headers();
    });
    afterEach(() => {
      expect(storeContentOf(root), 'a page or route wrote to the store').toBe(pristine);
    });
    afterAll(resetRoot);

    describe.each(PAGES)('page $name', ({ path, name }) => {
      it('calls requireOperator() and never reads the bare decision', () => {
        const source = readFileSync(path, 'utf8');
        expect(source).toMatch(/await requireOperator\(\)/);
        expect(source).not.toMatch(/adminDecision|currentPrincipal/);
        // The guard comes before anything is read from the root.
        const firstRootUse = source.search(/\broot\.[a-zA-Z]/);
        expect(firstRootUse).toBeGreaterThan(source.indexOf('await requireOperator()'));
      });

      it('renders nothing for a visitor with no session', async () => {
        expect(await renderPage(path)).toEqual({ kind: 'redirect', to: '/login' });
      });

      it('renders nothing for a signed-in user who is not an operator', async () => {
        await signInUser('dev', ['developers']);
        expect(await renderPage(path)).toEqual({ kind: 'not-found' });
      });

      it('renders for an operator', async () => {
        await signInUser('ops', [ADMIN_GROUP]);
        const outcome = await renderPage(path, PAGE_PARAMS[name] ?? {});
        expect(outcome.kind).toBe('returned');
      });
    });

    type RouteHandler = (
      request: Request,
      context: { params: Promise<Record<string, string>> },
    ) => Promise<Response>;
    const PARAMS = { signInProvider: 'acme', id: 'no-such-id', userId: 'no-such-user' };

    // Every route of Administration answers POST: none is a sign-in provider's redirect back any more.
    const POSTS = ROUTES;

    describe.each(POSTS)('route $name', ({ path }) => {
      async function post(): Promise<Response> {
        const route = (await import(/* @vite-ignore */ path)) as { POST: RouteHandler };
        const headers = new Headers(request.headers);
        headers.set('origin', PUBLIC_URL);
        headers.set('content-type', 'application/x-www-form-urlencoded');
        return route.POST(
          new Request(`${PUBLIC_URL}/admin/route`, {
            method: 'POST',
            headers,
            body: '',
          }),
          { params: Promise.resolve(PARAMS) },
        );
      }

      it('answers 401 with no session and 403 to a user who is not an operator', async () => {
        expect((await post()).status).toBe(401);
        await signInUser('dev', ['developers']);
        expect((await post()).status).toBe(403);
      });
    });
  });
});
