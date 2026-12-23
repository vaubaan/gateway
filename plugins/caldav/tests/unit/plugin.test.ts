/**
 * Mandatory suite of the `caldav` plugin : the identity, the credential (server
 * URL, username, app password), `verify` and `discoverResources` against the
 * fake server in three server shapes (`sdk6.test.ts` runs the split's coverage
 * and the use cases). No network.
 */
import { describe, expect, test } from 'vitest';

import {
  CredentialRefusal,
  UpstreamAuthError,
  type Resource,
  discoveredList,
} from '@vaubaan/plugin-sdk';
import { guideText } from '@vaubaan/plugin-sdk/testing';

import { MAX_CALENDARS } from '../../src/execute.ts';
import { caldavPlugin, createCaldavPlugin, normalizeServerUrl } from '../../src/index.ts';
import { fastmailLike, icloudLike, nextcloudLike, plainServer, USER } from './fake-caldav.ts';
import { connCtx } from './fixtures.ts';

/** The calendars discovery lists after the root (SDK 6), the account itself. */
async function calendarsOf(
  plugin: typeof caldavPlugin,
  ctx: Parameters<typeof caldavPlugin.discoverResources>[0],
): Promise<Resource[]> {
  return discoveredList(await plugin.discoverResources(ctx)).resources.filter(
    (r) => r.type !== 'account',
  );
}

describe('SDK kit', () => {
  test('identity : id, name, icon', () => {
    expect(caldavPlugin.id).toBe('caldav');
    expect(caldavPlugin.displayName).toBe('CalDAV Calendar');
    expect(caldavPlugin.icon).toMatch(/^M/);
    expect(Object.keys(caldavPlugin.toolTitles ?? {}).sort()).toEqual(
      caldavPlugin.tools.map((t) => t.name).sort(),
    );
  });
});

describe('credential', () => {
  test('an api-key spec with a server URL, a username and a secret app password', () => {
    const spec = caldavPlugin.credential;
    expect(spec.kind).toBe('api-key');
    if (spec.kind !== 'api-key') return;
    expect(spec.fields.map((f) => [f.name, f.secret])).toEqual([
      ['server_url', false],
      ['username', false],
      ['app_password', true],
    ]);
    expect(spec.guide?.permissions).toEqual([]);
    expect(spec.guide?.noPermissionChoice).toMatch(/no scopes to choose/);
    expect(guideText(spec.guide)).toMatch(/caldav\.icloud\.com/);
    expect(guideText(spec.guide)).toMatch(/Google refuses app passwords/);
    expect(typeof spec.verify).toBe('function');
  });

  test.each([
    ['https://caldav.icloud.com', 'https://caldav.icloud.com/'],
    [' https://cloud.example.org/remote.php/dav ', 'https://cloud.example.org/remote.php/dav/'],
    ['https://caldav.fastmail.com/dav/?x=1#y', 'https://caldav.fastmail.com/dav/'],
    ['http://localhost:5232', 'http://localhost:5232/'],
  ])('normalises %j', (input, url) => {
    expect(String(normalizeServerUrl(input))).toBe(url);
  });

  test.each([
    ['http://cal.example.com', /https/],
    ['ftp://cal.example.com', /https/],
    ['https://ada:secret@cal.example.com', /must not carry/],
    ['https://apidata.googleusercontent.com/caldav/v2/', /Google refuses/],
    ['https://calendar.google.com', /Google refuses/],
    ['not a url', /not a URL/],
    ['', /missing/],
  ])('refuses %j', (input, reason) => {
    expect(normalizeServerUrl(input)).toMatch(reason);
  });
});

describe('verify and discovery', () => {
  test('a plain server : the principal at /.well-known/caldav, the account its address', async () => {
    const server = plainServer();
    await expect(
      caldavPlugin.credential.kind === 'api-key' && caldavPlugin.credential.verify(connCtx(server)),
    ).resolves.toEqual({
      account: USER,
      expiresAt: null,
    });
    expect(server.requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
      'PROPFIND /.well-known/caldav',
      'PROPFIND /dav/',
      'PROPFIND /dav/principals/ada/',
    ]);
    expect(server.requests.every((r) => r.headers.authorization?.startsWith('Basic '))).toBe(true);
  });

  test('discovers the event calendars only, each with its address and empty zoning lists', async () => {
    const resources = await calendarsOf(caldavPlugin, connCtx(plainServer()));
    expect(resources.map((r) => [r.ref, r.displayName])).toEqual([
      ['work', 'Work'],
      ['home', 'Home'],
    ]);
    expect(resources[0]!.metadata).toEqual({
      href: 'https://cal.example.com/dav/calendars/ada/work/',
      description: 'Team meetings',
      account_addresses: [USER],
      internal_domains: [],
      allowlist_domains: [],
      allowlist_addresses: [],
    });
  });

  test('past the calendar ceiling the list is cut ; a home that ends at it is whole', async () => {
    const withCalendars = (count: number) => {
      const server = plainServer();
      // `work` and `home` are the two event calendars plainServer holds.
      for (let i = 2; i < count; i += 1) {
        server.options.calendars.push({
          path: `/dav/calendars/ada/c${i}/`,
          name: `C${i}`,
          objects: new Map(),
        });
      }
      return server;
    };
    const cut = await caldavPlugin.discoverResources(connCtx(withCalendars(MAX_CALENDARS + 1)));
    expect(cut).toMatchObject({ truncated: true });
    expect(discoveredList(cut).resources).toHaveLength(1 + MAX_CALENDARS);
    const whole = await caldavPlugin.discoverResources(connCtx(withCalendars(MAX_CALENDARS)));
    expect(Array.isArray(whole)).toBe(true);
    expect(discoveredList(whole).resources).toHaveLength(1 + MAX_CALENDARS);
  });

  test('lists the root first (SDK 6): the account, named by its calendar home', async () => {
    const [root, ...calendars] = discoveredList(
      await caldavPlugin.discoverResources(connCtx(plainServer())),
    ).resources;
    expect(root).toMatchObject({
      service: 'caldav',
      ref: 'https://cal.example.com/dav/calendars/ada/',
      type: 'account',
    });
    expect(root!.displayName).toContain('(cal.example.com)');
    expect(calendars.every((c) => c.type === 'calendar' && c.parent === root!.ref)).toBe(true);
  });

  test('iCloud-like : the root answers, the home is on a sibling host', async () => {
    const server = icloudLike();
    const resources: readonly Resource[] = await calendarsOf(caldavPlugin, connCtx(server));
    expect(resources.map((r) => r.ref)).toEqual(['home', '8F1C2B3A-4D5E-6F70-8192-A3B4C5D6E7F8']);
    expect(resources[0]!.metadata!.href).toBe(
      'https://p42-caldav.icloud.com/123456789/calendars/home/',
    );
    // Every announced address, a list the `self` default rule matches any of.
    expect(resources[0]!.metadata!.account_addresses).toEqual([USER, 'ada@icloud.com']);
  });

  test('Fastmail-like : an address in the path does not leak into the ref', async () => {
    const resources = await calendarsOf(caldavPlugin, connCtx(fastmailLike()));
    expect(resources.map((r) => r.ref)).toEqual([
      'Default',
      'b5c6d7e8-0000-4000-8000-000000000001',
    ]);
  });

  test('Nextcloud-like : a typed /remote.php/dav, and a calendar whose name is not a ref gets a digest', async () => {
    const server = nextcloudLike();
    const ctx = connCtx(server, { server_url: 'https://cloud.example.org/remote.php/dav' });
    const resources = await calendarsOf(caldavPlugin, ctx);
    expect(resources.map((r) => r.ref)).toEqual([
      'personal',
      expect.stringMatching(/^cal-[0-9a-f]{16}$/),
      'contact_birthdays',
    ]);
    expect(resources[1]!.displayName).toBe('Team plans');
    expect(server.requests[0]!.url).toBe('https://cloud.example.org/remote.php/dav/');
  });

  test('Nextcloud-like from the bare host : the .well-known redirect is followed', async () => {
    const server = nextcloudLike();
    const resources = await calendarsOf(caldavPlugin, connCtx(server));
    expect(resources).toHaveLength(3);
    expect(server.requests.slice(0, 2).map((r) => new URL(r.url).pathname)).toEqual([
      '/.well-known/caldav',
      '/remote.php/dav/',
    ]);
  });

  test('a wrong app password is a CredentialRefusal (an UpstreamAuthError), nothing else is sent', async () => {
    const server = plainServer();
    const failing = verifyOf(connCtx(server, { app_password: 'wrong' }));
    await expect(failing).rejects.toBeInstanceOf(CredentialRefusal);
    await expect(verifyOf(connCtx(server, { app_password: 'wrong' }))).rejects.toBeInstanceOf(
      UpstreamAuthError,
    );
    await expect(verifyOf(connCtx(server, { app_password: 'wrong' }))).rejects.toThrow(
      /refused the sign-in/,
    );
  });

  test('a server with no CalDAV account says where to look', async () => {
    const server = plainServer();
    (server.options as { wellKnown: string | null }).wellKnown = null;
    await expect(verifyOf(connCtx(server))).rejects.toThrow(/no CalDAV account answers/);
  });

  test('a redirect to another site is refused, and nothing is sent there', async () => {
    const server = plainServer();
    (server.options as { wellKnown: string | null }).wellKnown = 'https://evil.example/dav/';
    await expect(verifyOf(connCtx(server))).rejects.toThrow(/outside cal\.example\.com/);
    expect(server.requests.map((r) => new URL(r.url).host)).toEqual(['cal.example.com']);
  });

  test('a principal that points to another site is refused', async () => {
    const server = plainServer();
    (server.options as { principal: string }).principal = 'https://evil.example/principal/';
    await expect(verifyOf(connCtx(server))).rejects.toThrow(/outside/);
  });

  test('a Google URL is refused before any request', async () => {
    const server = plainServer();
    await expect(
      verifyOf(connCtx(server, { server_url: 'https://apidata.googleusercontent.com/caldav/v2/' })),
    ).rejects.toThrow(/Google refuses app passwords/);
    expect(server.requests).toEqual([]);
  });

  test('an unreachable server is a sentence, not a stack', async () => {
    const ctx = {
      ...connCtx(plainServer()),
      fetch: (async () => {
        throw new TypeError('fetch failed');
      }) as typeof fetch,
    };
    await expect(verifyOf(ctx)).rejects.toThrow(/could not reach cal\.example\.com/);
  });

  test('createCaldavPlugin builds the same plugin', () => {
    const built = createCaldavPlugin();
    expect(built.actions).toEqual(caldavPlugin.actions);
    expect(built.resourceTypes).toEqual(caldavPlugin.resourceTypes);
    expect(built.toolActions).toEqual(caldavPlugin.toolActions);
    expect(built.tools).toEqual(caldavPlugin.tools);
  });
});

function verifyOf(
  ctx: Parameters<
    NonNullable<Extract<typeof caldavPlugin.credential, { kind: 'api-key' }>['verify']>
  >[0],
) {
  const spec = caldavPlugin.credential;
  if (spec.kind !== 'api-key' || !spec.verify) throw new Error('no verify');
  return spec.verify(ctx);
}
