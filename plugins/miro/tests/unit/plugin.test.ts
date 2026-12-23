/**
 * Mandatory suite of the `miro` plugin : the SDK kit (definition, identifier
 * proof), the resource tree and the actions, the credential, the tool surface built from
 * the upstream list. No network.
 */
import { describe, expect, test } from 'vitest';

import { isBrokeredSpec } from '@vaubaan/plugin-sdk';
import { assertIdentifiersRefused } from '@vaubaan/plugin-sdk/testing';

import {
  BOARD_LOCATOR,
  LEFT_OUT_UPSTREAM_TOOLS,
  LOCATOR,
  MIRO_OAUTH,
  TELEMETRY_ARGUMENTS,
  TOOL,
  UPSTREAM_TOOL,
  WITHHELD_ARGUMENTS,
} from '../../src/identity.ts';
import { toolDrift } from '../../src/execute.ts';
import { miroPlugin } from '../../src/index.ts';
import { EXAMPLE_BOARD, EXAMPLE_TEAM } from '../../src/examples.ts';
import {
  UPSTREAM_TOOL_LIST,
  declarationsOf,
  readUpstreamToolList,
  type UpstreamTool,
} from '../../src/tools.ts';
import { SAMPLES, context, mcpRoute, textResult, workshop } from './fixtures.ts';

describe('miro plugin — structural kit', () => {
  test('the root is the team ; boards are under it', () => {
    expect(miroPlugin.resourceTypes.map((t) => [t.id, t.word.one, t.parent])).toEqual([
      ['team', 'team', undefined],
      ['board', 'board', 'team'],
    ]);
  });

  test('the actions keep the ids of catalogs 1 and 2, each with a per-minute ceiling', () => {
    const ids = miroPlugin.actions.map((a) => a.id);
    for (const id of [
      'miro.read-boards',
      'miro.read-board-content',
      'miro.content-write',
      'miro.bulk-create',
      'miro.item-delete',
      'miro.frame-delete',
      'miro.read-format-guide',
      'miro.board-create',
    ]) {
      expect(ids).toContain(id);
    }
    for (const action of miroPlugin.actions) {
      expect(action.rateCeiling?.calls, action.id).toBeGreaterThan(0);
      expect(action.rateCeiling?.windowSeconds, action.id).toBe(60);
    }
  });

  test('hostile identifiers are refused by the split and by execute, or never reach a URL', async () => {
    const report = await assertIdentifiersRefused(miroPlugin, SAMPLES, {
      resources: [workshop],
      context: (fetch, resources) => context(fetch, resources),
      routes: [mcpRoute(() => textResult('ok'))],
      pathIdentifiers: {
        none: "every call is a JSON-RPC body to the one URL of Miro's MCP server; the board URL inside it is written by the gateway from the ref the split read (identifiers.test.ts)",
      },
    });
    expect(report.toolsChecked).toBe(miroPlugin.tools.length);
    expect(report.pathIdentifiers).toEqual([]);
  });

  test('the tools are the TOOL table, in order', () => {
    expect(miroPlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
    expect(miroPlugin.tools).toHaveLength(28);
    expect(miroPlugin.creatingTools).toEqual([TOOL.boardCreate]);
  });

  test('no environment anywhere : no rule field names one', () => {
    for (const type of miroPlugin.resourceTypes) {
      expect(
        (type.fields ?? []).map((f) => f.name),
        type.id,
      ).not.toContain('env');
    }
  });
});

describe('miro credential — OAuth with a client the gateway registers itself', () => {
  test("Miro's MCP authorization server, PKCE, the MCP server as audience, two scopes", () => {
    expect(miroPlugin.credential).toMatchObject({
      kind: 'oauth2',
      authorizationUrl: MIRO_OAUTH.authorizationUrl,
      tokenUrl: MIRO_OAUTH.tokenUrl,
      clientRegistration: { registrationUrl: 'https://mcp.miro.com/register' },
      scopes: ['boards:read', 'boards:write'],
      pkce: true,
      resourceIndicator: 'https://mcp.miro.com/',
      clientAuthMethod: 'client_secret_post',
      refreshable: true,
    });
  });

  test('nothing to declare : the gateway registers its client, and no revocation endpoint (Miro publishes none)', () => {
    const spec = miroPlugin.credential;
    if (spec.kind !== 'oauth2' || isBrokeredSpec(spec))
      throw new Error('expected a registered oauth2 client');
    expect(spec.clientRegistration.registrationUrl).toMatch(/^https:\/\//);
    expect(spec.revocation).toBeUndefined();
    expect(miroPlugin.manualRevocation).toMatch(/Vaubaan Gateway/);
  });
});

describe('miro tools — built from the upstream list', () => {
  test("the list is Miro's tools/list, captured on 2026-11-19 : no drift against itself", () => {
    expect(UPSTREAM_TOOL_LIST.capturedAt).toBe('2026-11-19');
    expect(UPSTREAM_TOOL_LIST.source).toBe('tools/list of https://mcp.miro.com/');
    // 42 listed for the capturing team, and 10 of the previous capture its features hide.
    expect(UPSTREAM_TOOL_LIST.tools).toHaveLength(52);
    expect(toolDrift({ tools: UPSTREAM_TOOL_LIST.tools })).toEqual({
      gone: [],
      unmodelled: [],
      arguments: {},
    });
  });

  test('every upstream tool is offered or left out with a reason, never both', () => {
    for (const tool of UPSTREAM_TOOL_LIST.tools) {
      const offered = LOCATOR[tool.name] !== undefined;
      const leftOut = LEFT_OUT_UPSTREAM_TOOLS[tool.name] !== undefined;
      expect(offered !== leftOut, tool.name).toBe(true);
    }
    expect(Object.keys(LOCATOR)).toHaveLength(27);
    expect(Object.keys(LEFT_OUT_UPSTREAM_TOOLS)).toHaveLength(25);
    // Every upload URL stays out : a presigned URL is a credential of its own.
    for (const name of [
      UPSTREAM_TOOL.imageGetUploadUrl,
      'canvas_get_html_upload_url',
      'prototype_get_upload_url',
    ]) {
      expect(LEFT_OUT_UPSTREAM_TOOLS[name], name).toMatch(/upload URL/);
    }
    for (const name of [
      UPSTREAM_TOOL.boardSearchBoards,
      UPSTREAM_TOOL.userWhoAmI,
      'board_move',
      'board_move_to_team',
      'board_restore',
      'space_share',
      'user_search_organization_users',
      'get_brand_context',
    ]) {
      expect(LEFT_OUT_UPSTREAM_TOOLS[name], name).toBeDefined();
    }
  });

  test("Miro's telemetry of the agent's host is never declared, so never sent", () => {
    for (const tool of UPSTREAM_TOOL_LIST.tools) {
      for (const name of TELEMETRY_ARGUMENTS) {
        expect(Object.keys(tool.inputSchema.properties), tool.name).toContain(name);
        expect(tool.inputSchema.required ?? [], tool.name).not.toContain(name);
      }
    }
    for (const tool of miroPlugin.tools) {
      for (const name of TELEMETRY_ARGUMENTS) {
        expect(Object.keys(tool.inputSchema.properties ?? {}), tool.name).not.toContain(name);
      }
    }
  });

  test('withheld arguments are not declared, and prototype_create takes its HTML inline', () => {
    for (const [upstream, withheld] of Object.entries(WITHHELD_ARGUMENTS)) {
      const tool = miroPlugin.tools.find((t) => t.name === `miro__${upstream}`);
      expect(tool, upstream).toBeDefined();
      for (const name of Object.keys(withheld)) {
        expect(Object.keys(tool?.inputSchema.properties ?? {}), upstream).not.toContain(name);
      }
    }
    const prototype = miroPlugin.tools.find((t) => t.name === TOOL.prototypeCreate);
    expect(prototype?.inputSchema.required).toEqual(['board', 'html_contents']);
    expect(prototype?.description).toMatch(/give the screens as html_contents/);
  });

  test("the gateway's schema takes board and item_id, never miro_url", () => {
    for (const tool of miroPlugin.tools) {
      const properties = tool.inputSchema.properties ?? {};
      expect(Object.keys(properties), tool.name).not.toContain(BOARD_LOCATOR);
    }
    const read = miroPlugin.tools.find((t) => t.name === TOOL.imageGetData);
    expect(read?.inputSchema.required).toEqual(['board', 'item_id']);
    const create = miroPlugin.tools.find((t) => t.name === TOOL.boardCreate);
    expect(Object.keys(create?.inputSchema.properties ?? {})).toEqual([
      'name',
      'description',
      'icon_emoji',
    ]);
    const roles = miroPlugin.tools.find((t) => t.name === TOOL.contentItemListRoles);
    expect(Object.keys(roles?.inputSchema.properties ?? {})).not.toContain('content_item_url');
    expect(roles?.inputSchema.required).toEqual(['board']);
    const search = miroPlugin.tools.find((t) => t.name === TOOL.canvasSearch);
    expect(search?.inputSchema.required).toEqual(['board', 'result_mode']);
    expect(search?.description).toMatch(/name the board with board/);
  });

  const base: UpstreamTool = {
    name: UPSTREAM_TOOL.canvasSearch,
    description: 'Search.',
    inputSchema: {
      type: 'object',
      properties: { miro_url: { type: 'string' }, query: { type: 'string' } },
      required: ['miro_url'],
    },
  };
  const listWith = (tools: readonly UpstreamTool[]) =>
    readUpstreamToolList({
      source: 'test',
      captured_at: null,
      tools: UPSTREAM_TOOL_LIST.tools.map((t) => tools.find((x) => x.name === t.name) ?? t),
    });

  test('a tool Miro adds is refused until it is modelled', () => {
    const list = readUpstreamToolList({
      source: 'test',
      captured_at: '2026-10-21',
      tools: [...UPSTREAM_TOOL_LIST.tools, { ...base, name: 'board_delete' }],
    });
    expect(() => declarationsOf(list)).toThrow(/'board_delete' is not modelled/);
  });

  test('an argument that may name another board is refused until it is modelled', () => {
    for (const name of ['target_board', 'parent_url', 'board_id', 'frame_ids']) {
      const tool: UpstreamTool = {
        ...base,
        inputSchema: {
          ...base.inputSchema,
          properties: { ...base.inputSchema.properties, [name]: { type: 'string' } },
        },
      };
      expect(() => declarationsOf(listWith([tool])), name).toThrow(/may name another board/);
    }
  });

  test('a board tool without the locator is refused until its locator is modelled', () => {
    const tool: UpstreamTool = {
      ...base,
      inputSchema: { type: 'object', properties: { board_url: { type: 'string' } } },
    };
    expect(() => declarationsOf(listWith([tool]))).toThrow(/may name another board/);
    const bare: UpstreamTool = { ...base, inputSchema: { type: 'object', properties: {} } };
    expect(() => declarationsOf(listWith([bare]))).toThrow(/has no 'miro_url' argument/);
  });

  test('an argument the gateway requires that Miro no longer takes stops the module', () => {
    const prototype = UPSTREAM_TOOL_LIST.tools.find((t) => t.name === 'prototype_create');
    if (!prototype) throw new Error('prototype_create is missing from the capture');
    const properties = { ...prototype.inputSchema.properties };
    delete properties.html_contents;
    const tool: UpstreamTool = {
      ...prototype,
      inputSchema: { ...prototype.inputSchema, properties },
    };
    expect(() => declarationsOf(listWith([tool]))).toThrow(/no longer takes 'html_contents'/);
  });

  test('a file that is not a tool list is refused', () => {
    expect(() => readUpstreamToolList([])).toThrow(/not a list of MCP tool declarations/);
    expect(() =>
      readUpstreamToolList({ source: 'x', captured_at: null, tools: [{ name: 1 }] }),
    ).toThrow();
  });
});

describe('miro excluded tools — refused by name', () => {
  test('each excluded tool is no MCP tool and its split is declined, naming the tool', () => {
    const excluded = Object.keys(miroPlugin.excludedTools ?? {});
    expect(excluded).toHaveLength(Object.keys(LEFT_OUT_UPSTREAM_TOOLS).length);
    const offered = new Set(miroPlugin.tools.map((t) => t.name));
    for (const tool of excluded) {
      expect(offered.has(tool), tool).toBe(false);
      expect(miroPlugin.parts(tool, {}, [EXAMPLE_TEAM, EXAMPLE_BOARD]), tool).toEqual({
        declined: `unknown tool '${tool}'`,
      });
    }
  });
});
