/**
 * The Mux plugin : the SDK kit, the classifier and `execute` against
 * `mockFetch`. No test calls Mux.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import {
  catalogPathIssues,
  catalogPathNextTo,
  parseSlice,
  ROOT_UNKNOWN,
  serializeSlice,
  type ExecuteContext,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  assertCatalogCoverage,
  assertIdentifiersRefused,
  assertLevelsMatchExamples,
  assertNoWildcard,
  assertPluginWellFormed,
  assertSlicesOnDataModel,
  mockFetch,
  policyFromMacroActions,
  risksTouchedBy,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import {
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
  classifyMux,
  muxCatalog,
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

const slices = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [prod],
) => {
  const out = classifyMux(tool, args, resources);
  if ('denied' in out) throw new Error(out.denied);
  return out.slices.map(serializeSlice);
};

const touched = (tool: string, args: Record<string, unknown>): string[] =>
  [
    ...new Set(
      slices(tool, args).flatMap((s) => [...risksTouchedBy(parseSlice(s), muxCatalog.indexed)]),
    ),
  ].sort();

describe('mux plugin — structural kit', () => {
  test('every permission its examples touch sits at its group’s level: the environment', () => {
    assertLevelsMatchExamples(muxPlugin);
    expect(muxPlugin.paths.root.word.one).toBe('account');
  });

  test('well-formed, no wildcard', () => {
    assertPluginWellFormed(muxPlugin);
    assertNoWildcard(muxPlugin);
  });

  test('every tool classifies to slices the catalog covers, never the fallback', () => {
    const report = assertCatalogCoverage(muxPlugin);
    assertSlicesOnDataModel(muxPlugin, muxPlugin.examples, { resources: [prod] });
    expect(catalogPathIssues(muxPlugin)).toEqual([]);
    const risks = muxCatalog.catalog.risks;
    expect(report.risksTouched).toEqual(risks.filter((r) => !r.fallback).map((r) => r.id));
    expect(report.risksUntouched).toEqual([]);
    expect(report.fallbackHits).toEqual([]);
  });

  test('hostile identifiers are refused by classify and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(muxPlugin, muxPlugin.examples, {
      resources: [prod],
      context: (fetch, resources) => ctx(fetch, resources),
    });
    expect(report.toolsChecked).toBe(muxPlugin.tools.length);
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.getAsset, argument: 'asset_id' });
  });

  test('the catalog is read from a filesystem path next to the plugin module', () => {
    const path = catalogPathNextTo(new URL('../../src/index.ts', import.meta.url));
    expect(path).toBe(fileURLToPath(new URL('../../src/risk-catalog.yaml', import.meta.url)));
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

  test('macro-actions : at Careful a public video waits for a yes and a deletion is not accepted', () => {
    const gatesAt = (level: 'careful' | 'trusting') =>
      Object.fromEntries(
        policyFromMacroActions(muxPlugin, {
          read: level,
          publish: level,
          delete: level,
          live: level,
        }).map((line) => [line.risk_id, line.gate]),
      );
    const careful = gatesAt('careful');
    expect(careful).toMatchObject({ 'mux.read-video': 'auto', 'mux.playback-public': 'approval' });
    // An irreversible deletion is not accepted at Careful (risk model §4.6), asked at Trusting.
    expect(Object.keys(careful)).not.toContain('mux.asset-delete');
    expect(gatesAt('trusting')).toMatchObject({ 'mux.asset-delete': 'approval' });
    expect(Object.keys(careful)).not.toContain(`${SERVICE_ID}.uncategorized-write`);
  });
});

describe('classifyMux', () => {
  test('reads touch read-video only', () => {
    expect(slices(TOOL.getAsset, { asset_id: ASSET })).toEqual([
      `mux.environment[env-prod-1].asset[${ASSET}].R`,
    ]);
    for (const [tool, args] of [
      [TOOL.listAssets, {}],
      [TOOL.getDirectUpload, { upload_id: 'Up01' }],
      [TOOL.listLiveStreams, {}],
      [TOOL.getLiveStream, { live_stream_id: STREAM }],
      [TOOL.getMetric, { metric: 'views' }],
    ] as const) {
      expect(touched(tool, args), tool).toEqual(['mux.read-video']);
    }
  });

  test('importing from an https URL touches asset-write ; another scheme is refused', () => {
    expect(touched(TOOL.createAsset, { url: 'https://cdn.example.org/a.mp4' })).toEqual([
      'mux.asset-write',
    ]);
    for (const url of [
      'http://x.org/a.mp4',
      'file:///etc/passwd',
      'https://u:p@x.org/a.mp4',
      'not a url',
    ]) {
      const out = classifyMux(TOOL.createAsset, { url }, [prod]);
      expect('denied' in out && out.denied, url).toMatch(/^url: expected an https URL/);
    }
  });

  test('a public playback id touches playback-write and playback-public ; a signed one playback-write', () => {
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

  test('deleting a video touches asset-write and asset-delete ; a live stream live-write and live-delete', () => {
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
      'mux.environment[env-dev-1].asset[*].R',
    ]);
    expect(slices(TOOL.listAssets, {}, [dev])).toEqual(['mux.environment[env-dev-1].asset[*].R']);
    expect(classifyMux(TOOL.listAssets, { environment: 'env-dev-1' }, [prod])).toEqual({
      denied:
        "environment: 'env-dev-1' is not the environment of this account; leave environment out, the call runs on the account's own",
    });
    // Two environments are two accounts: a call is never sent to the one left over.
    expect(classifyMux(TOOL.listAssets, {}, [prod, dev])).toEqual({ denied: ROOT_UNKNOWN });
  });

  test('an identifier outside its grammar is refused, never escaped', () => {
    for (const hostile of ['..', '%2e%2e', '../', 'a/b', '%2f', '', 7]) {
      const out = classifyMux(TOOL.getAsset, { asset_id: hostile }, [prod]);
      expect('denied' in out && out.denied).toMatch(/^asset_id: expected a Mux id/);
    }
    expect('denied' in classifyMux(TOOL.getMetric, { metric: '../x' }, [prod])).toBe(true);
    expect(
      classifyMux(TOOL.getMetric, { metric: 'views', timeframe: '7 days' }, [prod]),
    ).toMatchObject({
      denied: 'timeframe: expected a duration such as 24:hours or 7:days',
    });
  });

  test('refuses an unknown tool, an undeclared argument, a rename with nothing to change', () => {
    expect(classifyMux('mux__create_signing_key', {}, [prod])).toEqual({
      denied: "unknown tool 'mux__create_signing_key'",
    });
    const extra = classifyMux(
      TOOL.createAsset,
      { url: 'https://x.org/a.mp4', playback_policies: ['public'] },
      [prod],
    );
    expect('denied' in extra && extra.denied).toMatch(/playback_policies/);
    expect(classifyMux(TOOL.updateAsset, { asset_id: ASSET }, [prod])).toEqual({
      denied: 'title or passthrough: nothing to change',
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
