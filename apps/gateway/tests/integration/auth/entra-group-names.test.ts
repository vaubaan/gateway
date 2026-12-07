/**
 * An Entra ID sign-in names the member's groups from Microsoft Graph (intent "See my
 * directory's teams by their names"), end to end in the process: the composition root,
 * the real relying party against the in-process `FakeIdp` at an Entra tenant's issuer,
 * and an in-process Graph behind the same `customFetch`. No network.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SESSION_COOKIE } from '../../../src/server/auth';
import type { CustomFetch } from '../../../src/server/auth/relying-party';
import { buildRoot, type GatewayRoot } from '../../../src/server/compose/root';
import { loadInstanceConfig } from '../../../src/server/config';
import { saveTestOidcSignInProvider, throughSecondFactor } from '../../support/auth/testing';
import { memoryStoreDeps } from '../../support/compose/testing';
import { validEnv } from '../../support/config/testing';
import { FakeIdp } from './fake-idp';

const PUBLIC_URL = 'https://gateway.example.com';
const ENTRA_ISSUER = 'https://login.microsoftonline.com/contoso.onmicrosoft.com/v2.0';
const CLIENT = { clientId: 'vaubaan-gateway', clientSecret: 'client-secret-for-tests' };
const G1 = '11111111-1111-1111-1111-111111111111';
const G2 = '22222222-2222-2222-2222-222222222222';
const GRAPH = 'https://graph.microsoft.com';
const DISCOVERY = '/.well-known/openid-configuration';

type GraphAnswer = (request: { url: string; authorization: string | null }) => Response;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Entra ID group names at sign-in', () => {
  let root: GatewayRoot;
  let idp: FakeIdp;
  let lines: string[];
  let graphAnswer: GraphAnswer;
  let graphAsked: string[];
  let cookies: Map<string, string>;

  async function build(issuer: string): Promise<void> {
    idp = new FakeIdp({ ...CLIENT, issuer });
    // The fake answers its discovery at the root of its host; Graph answers beside it.
    const fetch: CustomFetch = (url, init) => {
      const target = new URL(url);
      if (target.origin === GRAPH) {
        graphAsked.push(url);
        const headers = new Headers(init.headers);
        return Promise.resolve(graphAnswer({ url, authorization: headers.get('authorization') }));
      }
      if (target.pathname.endsWith(DISCOVERY))
        return idp.fetch(`${target.origin}${DISCOVERY}`, init);
      return idp.fetch(url, init);
    };
    root = await buildRoot({
      loadConfig: () =>
        loadInstanceConfig({
          env: validEnv({
            VAUBAAN_PUBLIC_URL: PUBLIC_URL,
            VAUBAAN_ADMIN_EMAILS: 'ops@example.com',
          }),
        }),
      logWrite: (_lvl, line) => lines.push(line),
      oidc: { fetch, allowInsecureIssuer: true },
      ...memoryStoreDeps,
    });
    await saveTestOidcSignInProvider(root.store.config, {
      issuer,
      clientId: CLIENT.clientId,
      clientSecret: CLIENT.clientSecret,
    });
  }

  beforeEach(() => {
    lines = [];
    graphAsked = [];
    cookies = new Map();
    graphAnswer = () => json({ value: [] });
  });
  afterEach(async () => {
    await root.close();
  });

  function absorb(res: Response): void {
    for (const header of res.headers.getSetCookie()) {
      const [pair, ...attrs] = header.split(';');
      const [name, value] = (pair ?? '').split('=');
      if (!name) continue;
      if (attrs.some((a) => a.trim() === 'Max-Age=0') || !value) cookies.delete(name.trim());
      else cookies.set(name.trim(), value.trim());
    }
  }
  const cookie = (): string => [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');

  async function signIn(claims: Record<string, unknown>): Promise<Response> {
    cookies = new Map();
    idp.nextClaims = claims;
    const start = await root.auth.handlers.loginStart(
      new Request(`${PUBLIC_URL}/auth/login?return_to=%2F`),
    );
    absorb(start);
    const callback = idp.authorize(new URL(start.headers.get('location') ?? ''));
    const finish = await root.auth.handlers.loginCallback(
      new Request(callback.href, { headers: { cookie: cookie() } }),
      'idp',
    );
    absorb(finish);
    return throughSecondFactor(root, PUBLIC_URL, finish, { cookie, absorb });
  }

  const ada = { sub: 'ada', email: 'ada@contoso.com', groups: [G1, G2] };

  it('names the claimed groups with the sign-in’s own token, and asks no scope beyond the sign-in’s', async () => {
    await build(ENTRA_ISSUER);
    const tokens: (string | null)[] = [];
    graphAnswer = ({ authorization }) => {
      tokens.push(authorization);
      return json({
        value: [
          { id: G1, displayName: 'Platform' },
          { id: G2, displayName: null },
          { id: 'not-in-the-claim', displayName: 'Elsewhere' },
        ],
      });
    };
    const res = await signIn(ada);
    expect(res.status).toBe(303);
    expect(cookies.has(SESSION_COOKIE)).toBe(true);
    expect(idp.requests).toContain('authorize scope=openid profile email groups');
    expect(tokens).toHaveLength(1);
    expect(tokens[0]).toMatch(/^Bearer .+/);
    expect(await root.store.groups.getByName(G1)).toMatchObject({
      displayName: 'Platform',
      nameState: 'read',
    });
    expect(await root.store.groups.getByName(G2)).toMatchObject({ nameState: 'not-readable' });
    expect(await root.store.groups.getByName('not-in-the-claim')).toBeNull();
    // The token is never written to the log.
    expect(lines.join('\n')).not.toContain((tokens[0] ?? '').replace(/^Bearer /, ''));

    const g1 = await root.store.groups.getByName(G1);
    expect(g1 && (await root.groupNames.text(g1))).toBe('Platform');
    const g2 = await root.store.groups.getByName(G2);
    expect(g2 && (await root.groupNames.text(g2))).toBe(`${G2} (name not readable)`);
  });

  it('a sign-in with Graph failing still signs in, and the last name read stays', async () => {
    await build(ENTRA_ISSUER);
    graphAnswer = () => json({ value: [{ id: G1, displayName: 'Platform' }] });
    await signIn(ada);

    for (const failing of [
      () => json({ error: 'unavailable' }, 503),
      () => {
        throw new TypeError('fetch failed');
      },
    ]) {
      graphAnswer = failing;
      lines.length = 0;
      const res = await signIn(ada);
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe('/');
      expect(cookies.has(SESSION_COOKIE)).toBe(true);
      expect(await root.store.groups.getByName(G1)).toMatchObject({
        displayName: 'Platform',
        nameState: 'read',
      });
      expect(lines.some((line) => line.includes('Entra ID group names not read'))).toBe(true);
    }
  });

  it('a Graph refusal (403) still signs in, and the groups whose name is unknown show as not readable', async () => {
    await build(ENTRA_ISSUER);
    graphAnswer = () => json({ error: { code: 'Authorization_RequestDenied' } }, 403);
    const res = await signIn(ada);
    expect(res.status).toBe(303);
    expect(cookies.has(SESSION_COOKIE)).toBe(true);
    expect(await root.store.groups.getByName(G1)).toMatchObject({ nameState: 'not-readable' });
    expect(lines.some((line) => line.includes('Entra ID group names not readable'))).toBe(true);
  });

  it('a sign-in provider that is not Entra ID asks Graph nothing; its groups show as today', async () => {
    await build('https://login.example.com');
    const res = await signIn({ sub: 'bob', email: 'bob@example.com', groups: ['dev'] });
    expect(res.status).toBe(303);
    expect(graphAsked).toEqual([]);
    const dev = await root.store.groups.getByName('dev');
    expect(dev?.nameState).toBeUndefined();
    expect(dev && (await root.groupNames.text(dev))).toBe('dev');
  });
});
