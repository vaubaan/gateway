/**
 * The Mux plugin : the SDK kit, the split and `execute` against
 * `mockFetch`. No test calls Mux.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import {
  catalogPathNextTo,
  ROOT_UNKNOWN,
  type ExecuteContext,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  assertIdentifiersRefused,
  assertNoWildcard,
  assertPluginWellFormed,
  mockFetch,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import {
  LEFT_OUT_TOOLS,
  MUX_API_BASE,
  SERVICE_ID,
  TOKEN_ID_FIELD,
  TOKEN_SECRET_FIELD,
  TOOL,
} from '../../src/identity.ts';
import defaultExport, {
  EXAMPLE_DEVELOPMENT,
  EXAMPLE_PRODUCTION,
  STREAM_KEY_WITHHELD,
  muxPlugin,
  withholdStreamKeys,
} from '../../src/index.ts';
import underTest from '../../src/index.ts';

const prod = EXAMPLE_PRODUCTION;
const dev = EXAMPLE_DEVELOPMENT;
const ASSET = 'Xw3BnVq01oa4cE00x8c1';
const STREAM = 'Ls02aB9cD8eF7gH6';
const BASIC = `Basic ${Buffer.from('tok-id-123:tok-secret-xyz').toString('base64')}`;

const ctx = (
  fetch: typeof globalThis.fetch,
  resources: readonly Resource[] = [prod],
): ExecuteContext =>
  executeContextOf(underTest, {
    credential: {
      kind: 'api-key',
      fields: { [TOKEN_ID_FIELD]: 'tok-id-123', [TOKEN_SECRET_FIELD]: 'tok-secret-xyz' },
      metadata: {},
    },
    fetch,
    resources,
  });

/** Each part of a call as `<action> on <resource>`. */
const slices = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [prod],
) => {
  const out = muxPlugin.parts(tool, args, resources);
  if ('declined' in out) throw new Error(out.declined);
  return out.parts.map((p) => `${p.action} on ${p.resource}`);
};

/** The actions of a call's parts, each once, sorted. */
const touched = (tool: string, args: Record<string, unknown>): string[] => {
  const out = muxPlugin.parts(tool, args, [prod]);
  if ('declined' in out) throw new Error(out.declined);
  return [...new Set(out.parts.map((p) => p.action))].sort();
};

describe('mux plugin — structural kit', () => {
  test('the root is the environment, the account itself', () => {
    expect(muxPlugin.resourceTypes.map((t) => [t.id, t.parent])).toEqual([[prod.type, undefined]]);
  });

  test('well-formed, no wildcard', () => {
    assertPluginWellFormed(muxPlugin);
    assertNoWildcard(muxPlugin.actions.map((a) => a.id));
  });

  test('hostile identifiers are refused by the split and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(muxPlugin, muxPlugin.examples, {
      resources: [prod],
      context: (fetch, resources) => ctx(fetch, resources),
    });
    expect(report.toolsChecked).toBe(muxPlugin.tools.length);
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.getAsset, argument: 'asset_id' });
  });

  test('the actions are read from a filesystem path next to the plugin module', () => {
    const path = catalogPathNextTo(new URL('../../src/index.ts', import.meta.url), 'actions.yaml');
    expect(path).toBe(fileURLToPath(new URL('../../src/actions.yaml', import.meta.url)));
    expect(existsSync(path)).toBe(true);
  });

  test('the plugin is the default export, and its version is the package version', () => {
    expect(defaultExport).toBe(muxPlugin);
    const manifest: unknown = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    );
    expect(manifest).toMatchObject({ version: muxPlugin.version });
    expect(muxPlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
  });

  test('no tool hands the agent an upload URL Mux signs (spec §2.4, P994)', () => {
    const offered = muxPlugin.tools.map((t) => t.name);
    expect(Object.keys(LEFT_OUT_TOOLS)).toEqual([
      'mux__create_direct_upload',
      'mux__get_direct_upload',
    ]);
    for (const [name, reason] of Object.entries(LEFT_OUT_TOOLS)) {
      expect(offered, name).not.toContain(name);
      expect(reason).toContain('§2.4');
      expect(muxPlugin.parts(name, {}, [prod])).toHaveProperty('declined');
    }
  });

  test('the facts : a public video cannot be unseen, a deletion cannot be undone ; no catch-all', () => {
    const facts = (id: string) => muxPlugin.actions.find((a) => a.id === id)?.facts;
    expect(facts('mux.read-video')?.reversibility).toBe('reversible');
    expect(facts('mux.playback-public')).toMatchObject({ visibility: 'public' });
    expect(facts('mux.asset-delete')?.reversibility).toBe('irreversible');
    expect(muxPlugin.actions.map((a) => a.id)).not.toContain(`${SERVICE_ID}.uncategorized-write`);
  });
});

describe('the split, parts()', () => {
  test('reads are read-video only', () => {
    expect(slices(TOOL.getAsset, { asset_id: ASSET })).toEqual(['mux.read-video on env-prod-1']);
    for (const [tool, args] of [
      [TOOL.listAssets, {}],
      [TOOL.listLiveStreams, {}],
      [TOOL.getLiveStream, { live_stream_id: STREAM }],
      [TOOL.getMetric, { metric: 'views' }],
    ] as const) {
      expect(touched(tool, args), tool).toEqual(['mux.read-video']);
    }
  });

  test('importing from an https URL is asset-write ; another scheme is refused', () => {
    expect(touched(TOOL.createAsset, { url: 'https://cdn.example.org/a.mp4' })).toEqual([
      'mux.asset-write',
    ]);
    for (const url of [
      'http://x.org/a.mp4',
      'file:///etc/passwd',
      'https://u:p@x.org/a.mp4',
      'not a url',
    ]) {
      const out = muxPlugin.parts(TOOL.createAsset, { url }, [prod]);
      expect('declined' in out && out.declined, url).toMatch(/^url: expected an https URL/);
    }
  });

  test('a public playback id is playback-write and playback-public ; a signed one playback-write', () => {
    expect(touched(TOOL.createPlaybackId, { asset_id: ASSET, policy: 'public' })).toEqual([
      'mux.playback-public',
      'mux.playback-write',
    ]);
    expect(touched(TOOL.createPlaybackId, { asset_id: ASSET, policy: 'signed' })).toEqual([
      'mux.playback-write',
    ]);
    expect(touched(TOOL.createLiveStream, { playback_policy: 'public' })).toEqual([
      'mux.live-write',
      'mux.playback-public',
      'mux.playback-write',
    ]);
    expect(touched(TOOL.createLiveStream, {})).toEqual(['mux.live-write']);
  });

  test('deleting a video is asset-write and asset-delete ; a live stream live-write and live-delete', () => {
    expect(touched(TOOL.deleteAsset, { asset_id: ASSET })).toEqual([
      'mux.asset-delete',
      'mux.asset-write',
    ]);
    expect(touched(TOOL.deleteLiveStream, { live_stream_id: STREAM })).toEqual([
      'mux.live-delete',
      'mux.live-write',
    ]);
    expect(touched(TOOL.resetStreamKey, { live_stream_id: STREAM })).toEqual(['mux.live-write']);
  });

  test("the environment : the account's own, named or not ; never another, never one of two", () => {
    expect(slices(TOOL.listAssets, { environment: 'env-dev-1' }, [dev])).toEqual([
      'mux.read-video on env-dev-1',
    ]);
    expect(slices(TOOL.listAssets, {}, [dev])).toEqual(['mux.read-video on env-dev-1']);
    expect(muxPlugin.parts(TOOL.listAssets, { environment: 'env-dev-1' }, [prod])).toEqual({
      declined: "'env-dev-1' is not a known environment",
      unknown: { type: 'environment', ref: 'env-dev-1' },
    });
    // Two environments are two accounts: a call is never sent to the one left over.
    expect(muxPlugin.parts(TOOL.listAssets, {}, [prod, dev])).toEqual({ declined: ROOT_UNKNOWN });
  });

  test('an identifier outside its grammar is refused, never escaped', () => {
    for (const hostile of ['..', '%2e%2e', '../', 'a/b', '%2f', '', 7]) {
      const out = muxPlugin.parts(TOOL.getAsset, { asset_id: hostile }, [prod]);
      expect('declined' in out && out.declined).toMatch(/^asset_id: expected a Mux id/);
    }
    expect('declined' in muxPlugin.parts(TOOL.getMetric, { metric: '../x' }, [prod])).toBe(true);
    expect(
      muxPlugin.parts(TOOL.getMetric, { metric: 'views', timeframe: '7 days' }, [prod]),
    ).toMatchObject({
      declined: 'timeframe: expected a duration such as 24:hours or 7:days',
    });
  });

  test('refuses an unknown tool, an undeclared argument, a rename with nothing to change', () => {
    expect(muxPlugin.parts('mux__create_signing_key', {}, [prod])).toEqual({
      declined: "unknown tool 'mux__create_signing_key'",
    });
    const extra = muxPlugin.parts(
      TOOL.createAsset,
      { url: 'https://x.org/a.mp4', playback_policies: ['public'] },
      [prod],
    );
    expect('declined' in extra && extra.declined).toMatch(/playback_policies/);
    expect(muxPlugin.parts(TOOL.updateAsset, { asset_id: ASSET }, [prod])).toEqual({
      declined: 'title or passthrough: nothing to change',
    });
  });
});

describe('executeMux with mockFetch', () => {
  test('sends Basic auth and returns the answer', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${MUX_API_BASE}/video/v1/assets/${ASSET}`,
        body: { data: { id: ASSET } },
      },
    ]);
    const result = await muxPlugin.execute(ctx(fetch), TOOL.getAsset, { asset_id: ASSET });
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual({
      data: { id: ASSET },
    });
    expect(fetch.calls[0]!.headers.authorization).toBe(BASIC);
  });

  test('an imported video gets no playback policy', async () => {
    const fetch = mockFetch([
      { method: 'POST', url: `${MUX_API_BASE}/video/v1/assets`, body: { data: {} } },
    ]);
    await muxPlugin.execute(ctx(fetch), TOOL.createAsset, {
      url: 'https://x.org/a.mp4',
      title: 'T',
    });
    expect(fetch.calls[0]!.json).toEqual({
      inputs: [{ url: 'https://x.org/a.mp4' }],
      meta: { title: 'T' },
    });
  });

  test('no stream key reaches the agent, at any depth', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        url: `${MUX_API_BASE}/video/v1/live-streams/${STREAM}/reset-stream-key`,
        body: {
          data: {
            id: STREAM,
            stream_key: 'sk-secret',
            simulcast_targets: [{ stream_key: 'sk-2' }],
          },
        },
      },
    ]);
    const result = await muxPlugin.execute(ctx(fetch), TOOL.resetStreamKey, {
      live_stream_id: STREAM,
    });
    const text = (result.content[0] as { text: string }).text;
    expect(text).not.toMatch(/sk-secret|sk-2/);
    expect(JSON.parse(text)).toEqual({
      data: {
        id: STREAM,
        stream_key: STREAM_KEY_WITHHELD,
        simulcast_targets: [{ stream_key: STREAM_KEY_WITHHELD }],
      },
    });
    expect(withholdStreamKeys([{ stream_key: 'x' }])).toEqual([
      { stream_key: STREAM_KEY_WITHHELD },
    ]);
  });

  test('a metric query sends the timeframe as Mux array syntax', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${MUX_API_BASE}/data/v1/metrics/views/overall?timeframe%5B%5D=7%3Adays`,
        body: { data: {} },
      },
    ]);
    await muxPlugin.execute(ctx(fetch), TOOL.getMetric, { metric: 'views', timeframe: '7:days' });
    expect(fetch.calls).toHaveLength(1);
  });

  test('a deletion answered 204 becomes a confirmation', async () => {
    const fetch = mockFetch([
      { method: 'DELETE', url: `${MUX_API_BASE}/video/v1/assets/${ASSET}`, status: 204 },
    ]);
    const result = await muxPlugin.execute(ctx(fetch), TOOL.deleteAsset, { asset_id: ASSET });
    expect(result.isError).toBeUndefined();
  });

  test('outside the mission, or with an unsafe id, nothing is sent', async () => {
    const fetch = mockFetch([]);
    expect(
      (await muxPlugin.execute(ctx(fetch), TOOL.listAssets, { environment: 'env-dev-1' })).isError,
    ).toBe(true);
    for (const hostile of ['..', '%2e%2e', '../', '%2f']) {
      expect(
        (await muxPlugin.execute(ctx(fetch), TOOL.deleteAsset, { asset_id: hostile })).isError,
      ).toBe(true);
    }
    expect(fetch.calls).toHaveLength(0);
  });

  test('discoverResources : the environment the token works in', async () => {
    const fetch = mockFetch([
      {
        url: `${MUX_API_BASE}/system/v1/whoami`,
        body: {
          data: {
            permissions: ['video:read', 'video:write'],
            organization_name: 'Acme',
            organization_id: 'org1',
            environment_type: 'production',
            environment_name: 'Production',
            environment_id: 'env-prod-1',
            access_token_name: 'gateway',
          },
        },
      },
    ]);
    expect(await muxPlugin.discoverResources(ctx(fetch))).toEqual([
      {
        service: SERVICE_ID,
        ref: 'env-prod-1',
        type: 'environment',
        displayName: 'Production',
        metadata: { environmentType: 'production' },
      },
    ]);
  });
});
