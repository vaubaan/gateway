/**
 * Mandatory test suite of a plugin : the SDK kit plus the split's refusals.
 * No network : `execute` runs against `mockFetch`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import {
  UpstreamProtocolError,
  catalogPathNextTo,
  toolPrefixFor,
  type ExecuteContext,
  type PartsOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  assertIdentifiersRefused,
  assertPluginWellFormed,
  mockFetch,
  type ToolSamples,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import { MALFORMED_WIDGET_ID, WORKSPACE_MISSING } from '../../src/call.ts';
import { TEMPLATE_API_BASE } from '../../src/execute.ts';
import { API_KEY_FIELD, SERVICE_ID, TOOL } from '../../src/identity.ts';
import { ACTION } from '../../src/parts.ts';
import { WORKSPACE_TYPE } from '../../src/resource-types.ts';
import defaultExport, { templateActions, templatePlugin } from '../../src/index.ts';
import underTest from '../../src/index.ts';

const staging: Resource = { service: SERVICE_ID, ref: 'ws-stg', displayName: 'Staging' };
const prod: Resource = { service: SERVICE_ID, ref: 'ws-prd', displayName: 'Prod' };

describe('template plugin — structural kit', () => {
  test('well-formed', () => {
    assertPluginWellFormed(templatePlugin);
  });

  // The table of the identifier proof : the plugin's own `examples` (`src/examples.ts`),
  // each sample with its resources (`tests/unit/sdk6.test.ts` runs the split's coverage on it).
  const SAMPLES: ToolSamples = templatePlugin.examples;

  // What is executed is what was split : every string argument of every
  // sample above is fed the hostile identifiers, through `parts` and through
  // `execute`. Keep this test when you copy the template ; your samples feed it.
  test('hostile identifiers are refused by the split and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(templatePlugin, SAMPLES, {
      resources: [staging],
      context: (fetch, resources) => ({
        credential: { kind: 'api-key', fields: { [API_KEY_FIELD]: 'k-123' }, metadata: {} },
        fetch,
        resources,
      }),
    });
    expect(report.toolsChecked).toBe(templatePlugin.tools.length);
    // The workspace and the widget id are segments of the request path.
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.getWidget, argument: 'widget_id' });
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.getWidget, argument: 'workspace' });
  });

  test('the actions are read from a filesystem path next to the plugin module', () => {
    // Same computation as src/index.ts, from the test's own location : the
    // path must exist on disk (vitest here ; `next build` and the standalone
    // server are covered by apps/gateway/tests/integration/standalone-plugin-catalogs.test.ts).
    // The expected path is computed from this file too, so a copy of the
    // template needs no edit here whatever its folder is called.
    const path = catalogPathNextTo(new URL('../../src/index.ts', import.meta.url), 'actions.yaml');
    expect(path).toBe(fileURLToPath(new URL('../../src/actions.yaml', import.meta.url)));
    expect(existsSync(path)).toBe(true);
    expect(templatePlugin.id).toBe(SERVICE_ID);
    expect(templatePlugin.actions).toBe(templateActions);
    expect(templateActions.map((a) => a.id)).toEqual([
      `${SERVICE_ID}.read-widgets`,
      `${SERVICE_ID}.widget-write`,
      `${SERVICE_ID}.widget-delete`,
    ]);
  });

  test('tool names are derived from the service id, once', () => {
    const prefix = toolPrefixFor(SERVICE_ID);
    expect(templatePlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
    expect(Object.values(TOOL).every((name) => name.startsWith(prefix))).toBe(true);
    expect(templatePlugin.credential).toMatchObject({
      kind: 'api-key',
      fields: [{ name: API_KEY_FIELD, secret: true }],
    });
  });

  test('the plugin is the default export, and its version is the package version', () => {
    // The gateway imports the default export ; telemetry reports `version`,
    // so the two places it is written must never disagree.
    expect(defaultExport).toBe(templatePlugin);
    const manifest: unknown = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    );
    expect(manifest).toMatchObject({ version: templatePlugin.version });
  });
});

describe('partsOfTemplate', () => {
  const partsOf = (
    tool: string,
    args: Record<string, unknown>,
    resources: readonly Resource[] = [staging],
  ): PartsOutcome => templatePlugin.parts(tool, args, resources);
  const onWorkspace = (resource: string, action: string): PartsOutcome => ({
    parts: [{ type: WORKSPACE_TYPE, resource, action }],
  });

  test('list → one read part on the named workspace, one of the mission resources', () => {
    expect(partsOf(TOOL.listWidgets, { workspace: 'ws-prd' }, [staging, prod])).toEqual(
      onWorkspace('ws-prd', ACTION.read),
    );
  });

  test('a named workspace outside the mission resources is refused', () => {
    // The mission holds `ws-stg` only : naming `ws-prd` must not split
    // (and must not silently fall back to the single resource).
    // The decline names the unknown value, so the host can ask for the resource.
    const unknownPrd: PartsOutcome = {
      declined: "'ws-prd' is not a known workspace",
      unknown: { type: WORKSPACE_TYPE, ref: 'ws-prd' },
    };
    expect(partsOf(TOOL.listWidgets, { workspace: 'ws-prd' }, [staging])).toEqual(unknownPrd);
    expect(partsOf(TOOL.updateWidget, { workspace: 'ws-prd', widget_id: 'w1' }, [staging])).toEqual(
      unknownPrd,
    );
    // A resource of another service carrying the same ref does not count.
    const foreign: Resource = { service: 'other', ref: 'ws-prd', displayName: 'Foreign' };
    expect(partsOf(TOOL.listWidgets, { workspace: 'ws-prd' }, [staging, foreign])).toEqual(
      unknownPrd,
    );
  });

  test('update → one write part on the workspace of the widget', () => {
    expect(partsOf(TOOL.updateWidget, { workspace: 'ws-stg', widget_id: 'w7', name: 'n' })).toEqual(
      onWorkspace('ws-stg', ACTION.write),
    );
  });

  test('delete → the delete action alone, never a write as well', () => {
    // A label may allow a change without a delete : the two are separate actions.
    expect(partsOf(TOOL.deleteWidget, { workspace: 'ws-stg', widget_id: 'w7' })).toEqual(
      onWorkspace('ws-stg', ACTION.delete),
    );
  });

  test('a call that names no workspace is refused, even when the mission holds only one', () => {
    expect(partsOf(TOOL.getWidget, { widget_id: 'w1' }, [staging])).toEqual({
      declined: WORKSPACE_MISSING,
    });
  });

  test('refuses an ambiguous or malformed workspace, a malformed id, an unknown tool', () => {
    expect(partsOf(TOOL.listWidgets, {}, [staging, prod])).toEqual({ declined: WORKSPACE_MISSING });
    expect(partsOf(TOOL.listWidgets, {}, [])).toEqual({ declined: WORKSPACE_MISSING });
    expect(partsOf(TOOL.listWidgets, { workspace: 'a b' }, [staging])).toEqual({
      declined: 'workspace: malformed ref',
    });
    expect(partsOf(TOOL.listWidgets, { workspace: 42 }, [staging])).toEqual({
      declined: 'workspace: malformed ref',
    });
    expect(partsOf(TOOL.getWidget, { workspace: 'ws-stg' }, [staging])).toEqual({
      declined: MALFORMED_WIDGET_ID,
    });
    const unknown = `${toolPrefixFor(SERVICE_ID)}delete_all`;
    expect(partsOf(unknown, { workspace: 'ws-stg' }, [staging])).toEqual({
      declined: `unknown tool '${unknown}'`,
    });
  });

  test('an identifier that is not one path segment is refused, never escaped', () => {
    // `..` would survive `encodeURIComponent` and be removed by the URL
    // parser : the request would hit the workspace while the part named a widget.
    for (const hostile of ['..', '.', 'a/b', 'a%2Fb', 'w 1', '', 'x'.repeat(65), 7, null]) {
      expect(
        partsOf(TOOL.getWidget, { workspace: 'ws-stg', widget_id: hostile }, [staging]),
      ).toEqual({ declined: MALFORMED_WIDGET_ID });
      expect(
        partsOf(TOOL.updateWidget, { workspace: 'ws-stg', widget_id: hostile, name: 'n' }, [
          staging,
        ]),
      ).toEqual({ declined: MALFORMED_WIDGET_ID });
    }
    const dotted: Resource = { service: SERVICE_ID, ref: '..', displayName: 'Dots' };
    expect(partsOf(TOOL.listWidgets, { workspace: '..' }, [dotted])).toEqual({
      declined: 'workspace: malformed ref',
    });
  });
});

describe('executeTemplate with mockFetch', () => {
  const ctx = (
    fetch: typeof globalThis.fetch,
    resources: readonly Resource[] = [staging],
  ): ExecuteContext =>
    executeContextOf(underTest, {
      credential: { kind: 'api-key', fields: { [API_KEY_FIELD]: 'k-123' }, metadata: {} },
      fetch,
      resources,
    });

  test('sends the bearer, returns the service payload as text', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${TEMPLATE_API_BASE}/workspaces/ws-stg/widgets`,
        body: [{ id: 'w1' }],
      },
    ]);
    const result = await templatePlugin.execute(ctx(fetch), TOOL.listWidgets, {
      workspace: 'ws-stg',
    });
    expect(result.isError).toBeUndefined();
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual([{ id: 'w1' }]);
    expect(fetch.calls[0]!.headers.authorization).toBe('Bearer k-123');
  });

  test('PATCH carries the JSON body', async () => {
    const fetch = mockFetch([
      { method: 'PATCH', url: /widgets\/w1$/, respond: (c) => ({ renamed: c.json }) },
    ]);
    await templatePlugin.execute(ctx(fetch), TOOL.updateWidget, {
      workspace: 'ws-stg',
      widget_id: 'w1',
      name: 'New',
    });
    expect(fetch.calls[0]!.json).toEqual({ name: 'New' });
  });

  test('DELETE : a 204 without content becomes a confirmation', async () => {
    const fetch = mockFetch([{ method: 'DELETE', url: /widgets\/w1$/, status: 204 }]);
    const result = await templatePlugin.execute(ctx(fetch), TOOL.deleteWidget, {
      workspace: 'ws-stg',
      widget_id: 'w1',
    });
    expect(result.isError).toBeUndefined();
    expect(result.content).toEqual([
      { type: 'text', text: JSON.stringify({ deleted: 'w1' }, null, 2) },
    ]);
  });

  test('a service failure is thrown : 401 as UpstreamAuthError, another status as UpstreamHttpError', async () => {
    const fetch = mockFetch([{ url: /widgets$/, status: 401, body: { error: 'nope' } }]);
    await expect(
      templatePlugin.execute(ctx(fetch), TOOL.listWidgets, { workspace: 'ws-stg' }),
    ).rejects.toMatchObject({
      name: 'UpstreamAuthError',
      upstreamStatus: 401,
    });
    const broken = mockFetch([{ url: /widgets$/, status: 503, body: { error: 'down' } }]);
    await expect(
      templatePlugin.execute(ctx(broken), TOOL.listWidgets, { workspace: 'ws-stg' }),
    ).rejects.toMatchObject({ name: 'UpstreamHttpError', status: 503 });
  });

  test('discoverResources lists the account, then each workspace under it', async () => {
    const fetch = mockFetch([
      {
        url: `${TEMPLATE_API_BASE}/workspaces`,
        body: [
          { id: 'ws-1', name: 'One', plan: 'team' },
          { id: 'ws-2', name: 'Two' },
        ],
      },
    ]);
    expect(await templatePlugin.discoverResources(ctx(fetch))).toEqual([
      { service: SERVICE_ID, ref: 'account', displayName: 'Your account', type: 'account' },
      {
        service: SERVICE_ID,
        ref: 'ws-1',
        displayName: 'One',
        type: 'workspace',
        parent: 'account',
        fields: { plan: 'team' },
      },
      {
        service: SERVICE_ID,
        ref: 'ws-2',
        displayName: 'Two',
        type: 'workspace',
        parent: 'account',
      },
    ]);
  });

  test('discoverResources refuses a payload that is not a workspace list', async () => {
    const fetch = mockFetch([
      { url: `${TEMPLATE_API_BASE}/workspaces`, body: { data: [{ id: 'ws-1' }] } },
    ]);
    // A service failure (`UpstreamProtocolError`, HTTP 502 for the host), never a plain `Error`.
    await expect(templatePlugin.discoverResources(ctx(fetch))).rejects.toThrow(
      new UpstreamProtocolError('template GET /workspaces: unexpected answer'),
    );
  });

  test('execute resolves the workspace like the split : outside the mission, nothing is sent', async () => {
    const fetch = mockFetch([]);
    // Declined by the executor : an `isError` result, never a throw (a throw is a service failure).
    const foreign = await templatePlugin.execute(ctx(fetch), TOOL.listWidgets, {
      workspace: 'ws-prd',
    });
    expect(foreign.isError).toBe(true);
    expect(foreign.content).toEqual([
      {
        type: 'text',
        text: "'ws-prd' is not a known workspace",
      },
    ]);
    const ambiguous = await templatePlugin.execute(
      ctx(fetch, [staging, prod]),
      TOOL.listWidgets,
      {},
    );
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.content).toEqual([{ type: 'text', text: WORKSPACE_MISSING }]);
    expect(fetch.calls).toHaveLength(0);
  });

  test("execute applies the split's identifier check : nothing is sent for an unsafe id", async () => {
    const fetch = mockFetch([]);
    for (const tool of [TOOL.getWidget, TOOL.updateWidget, TOOL.deleteWidget]) {
      const result = await templatePlugin.execute(ctx(fetch), tool, {
        workspace: 'ws-stg',
        widget_id: '..',
        name: 'n',
      });
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([{ type: 'text', text: MALFORMED_WIDGET_ID }]);
    }
    const unnamed = await templatePlugin.execute(ctx(fetch), TOOL.updateWidget, {
      workspace: 'ws-stg',
      widget_id: 'w1',
    });
    expect(unnamed.isError).toBe(true);
    const unknown = await templatePlugin.execute(
      ctx(fetch),
      `${toolPrefixFor(SERVICE_ID)}delete_all`,
      { workspace: 'ws-stg' },
    );
    expect(unknown.isError).toBe(true);
    expect(fetch.calls).toHaveLength(0);
  });

  test('discoverResources refuses a workspace id no call could name', async () => {
    const fetch = mockFetch([
      { url: `${TEMPLATE_API_BASE}/workspaces`, body: [{ id: 'a/b', name: 'Odd' }] },
    ]);
    await expect(templatePlugin.discoverResources(ctx(fetch))).rejects.toThrow(
      /not a path-safe identifier/,
    );
  });

  test('execute never falls back to the single mission workspace : nothing is sent', async () => {
    const fetch = mockFetch([]);
    const result = await templatePlugin.execute(ctx(fetch), TOOL.listWidgets, {});
    expect(result.content).toEqual([{ type: 'text', text: WORKSPACE_MISSING }]);
    expect(fetch.calls).toHaveLength(0);
  });

  test('a credential without the declared secret field is refused before any request', async () => {
    const fetch = mockFetch([]);
    const noKey: ExecuteContext = {
      ...ctx(fetch),
      credential: { kind: 'api-key', fields: {}, metadata: {} },
    };
    await expect(
      templatePlugin.execute(noKey, TOOL.listWidgets, { workspace: 'ws-stg' }),
    ).rejects.toThrow(new RegExp(`'${API_KEY_FIELD}'`));
    expect(fetch.calls).toHaveLength(0);
  });
});
