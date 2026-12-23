import { describe, expect, test } from 'vitest';

import type { Resource } from '@vaubaan/shared';

import type { ExecuteContext, ServicePlugin } from '../../src/plugin.ts';
import {
  PluginAssertionError,
  assertNoWildcard,
  assertPluginWellFormed,
  executeContextOf,
  mockFetch,
} from '../../src/testing/index.ts';
import { ACME_API, acmePlugin } from '../fixtures/acme/acme-plugin.ts';

const staging: Resource = {
  service: 'acme',
  ref: 'sp-1',
  type: 'space',
  displayName: 'Staging space',
};

describe('assertNoWildcard / assertPluginWellFormed', () => {
  test('explicit lists pass, wildcards and sentinels fail', () => {
    expect(() => assertNoWildcard(['acme.read-things', 'acme[prod].thing-write'])).not.toThrow();
    expect(() => assertNoWildcard(['acme.read-things', 'acme.*'])).toThrow(
      /'acme\.\*' is not an explicit RiskId/,
    );
    expect(() => assertNoWildcard(['*'])).toThrow(PluginAssertionError);
    expect(() => assertNoWildcard(['all'])).toThrow(PluginAssertionError);
  });

  test('well-formedness on the fixture', () => {
    expect(() => assertPluginWellFormed(acmePlugin)).not.toThrow();
    expect(() => assertPluginWellFormed({ ...acmePlugin, version: 'x' })).toThrow(
      /version: expected semver/,
    );
    const { parts: _parts, ...withoutParts } = acmePlugin;
    expect(() => assertPluginWellFormed(withoutParts as ServicePlugin)).toThrow(
      /SDK 6: declare parts/,
    );
  });
});

describe('mockFetch', () => {
  const ctx = (fetch: typeof globalThis.fetch): ExecuteContext =>
    executeContextOf(acmePlugin, {
      credential: { kind: 'api-key', fields: { api_key: 'secret-k' }, metadata: {} },
      fetch,
      resources: [staging],
    });

  test('routes by method and URL, records calls, serializes JSON bodies', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${ACME_API}/spaces/sp-1/things`, body: [{ id: 't-1' }] },
      { method: 'PATCH', url: /\/things\/t-9$/, respond: (call) => ({ ok: true, got: call.json }) },
    ]);
    const list = await acmePlugin.execute(ctx(fetch), 'acme__list_things', { space: 'sp-1' });
    expect(list.content[0]).toEqual({ type: 'text', text: '[{"id":"t-1"}]' });
    const upd = await acmePlugin.execute(ctx(fetch), 'acme__update_thing', {
      space: 'sp-1',
      thing_id: 't-9',
      name: 'new',
    });
    expect(JSON.parse((upd.content[0] as { text: string }).text)).toEqual({
      ok: true,
      got: { name: 'new' },
    });

    expect(fetch.calls).toHaveLength(2);
    expect(fetch.calls[0]!.method).toBe('GET');
    expect(fetch.calls[0]!.headers.authorization).toBe('Bearer secret-k');
    expect(fetch.calls[1]!.body).toBe('{"name":"new"}');
  });

  test('an unmatched request rejects — no accidental network', async () => {
    const fetch = mockFetch([]);
    await expect(
      acmePlugin.execute(ctx(fetch), 'acme__list_things', { space: 'sp-1' }),
    ).rejects.toThrow(
      /mockFetch: unexpected GET https:\/\/api\.acme\.test\/v1\/spaces\/sp-1\/things/,
    );
  });

  test('status codes drive UpstreamAuthError and pending() tracks `times`', async () => {
    const fetch = mockFetch([
      { url: /things$/, status: 401, body: { message: 'bad credentials' }, times: 1 },
      { url: /spaces$/, body: [{ id: 'sp-1', name: 'Staging' }], times: 2 },
    ]);
    await expect(
      acmePlugin.execute(ctx(fetch), 'acme__list_things', { space: 'sp-1' }),
    ).rejects.toMatchObject({
      name: 'UpstreamAuthError',
      upstreamStatus: 401,
    });
    expect(fetch.pending()).toHaveLength(1);
    const resources = await acmePlugin.discoverResources(ctx(fetch));
    expect(resources).toEqual([
      { service: 'acme', ref: 'sp-1', displayName: 'Staging', type: 'space' },
    ]);
    expect(fetch.pending()).toHaveLength(1);
    await acmePlugin.discoverResources(ctx(fetch));
    expect(fetch.pending()).toHaveLength(0);
    // Exhausted route no longer answers.
    await expect(acmePlugin.discoverResources(ctx(fetch))).rejects.toThrow(/unexpected GET/);
  });

  test('accepts Request objects, Headers and text bodies', async () => {
    const fetch = mockFetch([
      { url: 'https://x.test/echo', body: 'pong', headers: { 'x-trace': '1' } },
    ]);
    const res = await fetch(
      new Request('https://x.test/echo', {
        method: 'POST',
        body: 'ping',
        headers: new Headers({ 'X-Agent': 'a' }),
      }),
    );
    expect(await res.text()).toBe('pong');
    expect(res.headers.get('x-trace')).toBe('1');
    expect(fetch.calls[0]).toMatchObject({
      method: 'POST',
      body: 'ping',
      headers: { 'x-agent': 'a' },
      json: undefined,
    });
  });
});
