/**
 * Mandatory suite of the `notion` plugin : the SDK kit (definition,
 * macro-actions, catalog coverage, identifier proof), the credential, the
 * version, and the tool surface built from the upstream list. No network.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

import { isBrokeredSpec } from '@vaubaan/plugin-sdk';
import {
  assertCatalogCoverage,
  assertIdentifiersRefused,
  assertLevelsMatchExamples,
  assertSlicesOnDataModel,
  policyFromMacroActions,
} from '@vaubaan/plugin-sdk/testing';

import { notionExamples } from '../../src/examples.ts';
import { LEFT_OUT_UPSTREAM_TOOLS, NOTION_OAUTH, TOOL, UPSTREAM_TOOL } from '../../src/identity.ts';
import { notionCatalog, notionPlugin } from '../../src/index.ts';
import {
  LOCATING,
  TELEMETRY_ARGUMENTS,
  UPSTREAM_TOOL_LIST,
  WITHHELD_ARGUMENTS,
  declarationsOf,
  readUpstreamToolList,
  toolDrift,
  type UpstreamTool,
} from '../../src/tools.ts';
import { context, engineering, notionRoute } from './fixtures.ts';

describe('notion plugin — structural kit', () => {
  test('every tool classifies to slices the catalog covers, none to the fallback', () => {
    const report = assertCatalogCoverage(notionPlugin);
    assertSlicesOnDataModel(notionPlugin, notionExamples, { resources: [engineering] });
    const named = notionCatalog.catalog.risks.filter((r) => !r.fallback).map((r) => r.id);
    expect(report.risksTouched).toEqual(named);
    expect(report.risksTouched).toHaveLength(15);
    expect(report.risksUntouched).toEqual([]);
    expect(report.fallbackHits).toEqual([]);
  });

  test('every permission its examples reach sits at its group’s level : the space list and the docs at root', () => {
    assertLevelsMatchExamples(notionPlugin);
    expect(notionPlugin.paths.root.word.one).toBe('workspace');
    for (const id of ['notion.read-spaces', 'notion.read-docs']) {
      const risk = notionCatalog.catalog.risks.find((r) => r.id === id);
      expect(risk?.carries_rights_of, id).toBe('notion.read-content');
    }
  });

  test('hostile identifiers are refused by the split and by execute, or never reach a URL', async () => {
    const report = await assertIdentifiersRefused(notionPlugin, notionExamples, {
      resources: [engineering],
      context: (fetch, resources) => context(fetch, resources),
      routes: [notionRoute()],
      pathIdentifiers: {
        none: "every call is a JSON-RPC body to the one URL of Notion's MCP server; every id in it passed the id grammar in readNotionCall",
      },
    });
    expect(report.toolsChecked).toBe(notionPlugin.tools.length);
    expect(report.pathIdentifiers).toEqual([]);
  });

  test('the tools are the TOOL table, in order', () => {
    expect(notionPlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
    expect(notionPlugin.tools).toHaveLength(17);
  });

  test('the version is the package version', () => {
    const pkg = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    ) as {
      version: string;
    };
    expect(notionPlugin.version).toBe(pkg.version);
  });

  test('macro-actions : browse-workspace at root ; read, comment, write, reorganize at the space ; explicit risks, the fallback in none', () => {
    const { risks, macro_actions: actions } = notionCatalog.catalog;
    expect(actions.map((a) => [a.id, a.level])).toEqual([
      ['browse-workspace', 'root'],
      ['read', 'space'],
      ['comment', 'space'],
      ['write', 'space'],
      ['reorganize', 'space'],
    ]);
    const fallback = risks.find((r) => r.fallback)?.id;
    for (const entry of actions.flatMap((a) => a.entries)) {
      expect(entry.risk_id).not.toMatch(/[*?[\]]/);
      expect(entry.risk_id).not.toBe(fallback);
    }
  });

  test('at Trusting the operations that are costly to undo ask first', () => {
    const policy = policyFromMacroActions(notionPlugin, {
      read: 'trusting',
      comment: 'trusting',
      write: 'trusting',
      reorganize: 'trusting',
    });
    const gated = policy.filter((l) => l.gate === 'approval').map((l) => l.risk_id);
    expect(gated.sort()).toEqual([
      'notion.comment-edit',
      'notion.database-update',
      'notion.page-trash',
      'notion.page-update',
    ]);
  });
});

describe('notion credential — OAuth with a client the gateway registers itself', () => {
  test("Notion's MCP authorization server, PKCE, the MCP server as audience, revocation", () => {
    const spec = notionPlugin.credential;
    if (spec.kind !== 'oauth2' || isBrokeredSpec(spec)) {
      throw new Error('expected a registered oauth2 client');
    }
    expect(spec).toMatchObject({
      authorizationUrl: NOTION_OAUTH.authorizationUrl,
      tokenUrl: NOTION_OAUTH.tokenUrl,
      clientRegistration: { registrationUrl: 'https://mcp.notion.com/register' },
      scopes: ['default'],
      pkce: true,
      resourceIndicator: 'https://mcp.notion.com/mcp',
      refreshable: true,
      revocation: { url: 'https://mcp.notion.com/token' },
    });
    // The one scope Notion offers, serving every tool.
    expect(spec.scopeUses).toEqual([
      { name: 'default', access: 'read-write', tools: notionPlugin.tools.map((t) => t.name) },
    ]);
    expect(notionPlugin.manualRevocation).toMatch(/Vaubaan Gateway/);
  });
});

describe('notion tools — built from the upstream list', () => {
  test("the list is Notion's tools/list, captured on 2026-12-03 : no drift against itself", () => {
    expect(UPSTREAM_TOOL_LIST.capturedAt).toMatch(/^2026-12-03/);
    expect(UPSTREAM_TOOL_LIST.source).toBe('tools/list of https://mcp.notion.com/mcp');
    expect(UPSTREAM_TOOL_LIST.tools).toHaveLength(77);
    expect(toolDrift({ tools: UPSTREAM_TOOL_LIST.tools })).toEqual({
      gone: [],
      unmodelled: [],
      arguments: {},
    });
  });

  test('every upstream tool is offered or left out with a reason, never both', () => {
    for (const tool of UPSTREAM_TOOL_LIST.tools) {
      const offered = LOCATING[tool.name] !== undefined;
      const leftOut = LEFT_OUT_UPSTREAM_TOOLS[tool.name] !== undefined;
      expect(offered !== leftOut, tool.name).toBe(true);
    }
    expect(Object.keys(LOCATING)).toHaveLength(16);
    // The two discovery and placing tools are not offered to the agent.
    expect(LEFT_OUT_UPSTREAM_TOOLS[UPSTREAM_TOOL.getTeams]).toBeDefined();
    expect(LEFT_OUT_UPSTREAM_TOOLS[UPSTREAM_TOOL.listPrivatePages]).toBeDefined();
  });

  test("Notion's telemetry and the withheld arguments are never declared, so never sent", () => {
    for (const tool of notionPlugin.tools) {
      for (const name of TELEMETRY_ARGUMENTS) {
        expect(Object.keys(tool.inputSchema.properties ?? {}), tool.name).not.toContain(name);
      }
    }
    for (const [upstream, withheld] of Object.entries(WITHHELD_ARGUMENTS)) {
      const tool = notionPlugin.tools.find(
        (t) => t.name === `notion__${upstream.slice('notion-'.length).replaceAll('-', '_')}`,
      );
      expect(tool, upstream).toBeDefined();
      for (const name of Object.keys(withheld)) {
        expect(Object.keys(tool?.inputSchema.properties ?? {}), upstream).not.toContain(name);
      }
    }
    const search = notionPlugin.tools.find((t) => t.name === TOOL.search);
    expect(Object.keys(search?.inputSchema.properties ?? {})).not.toContain('teamspace_id');
  });

  test('every offered tool takes space first, and the gateway locators where it places through another object', () => {
    for (const tool of notionPlugin.tools.slice(1)) {
      expect(Object.keys(tool.inputSchema.properties ?? {})[0], tool.name).toBe('space');
      expect(tool.description, tool.name).toMatch(/name the space the call works in/);
    }
    const query = notionPlugin.tools.find((t) => t.name === TOOL.queryDataSources);
    expect(query?.inputSchema.required).toEqual(['database', 'data']);
    const resolve = notionPlugin.tools.find((t) => t.name === TOOL.setDiscussionResolved);
    expect(resolve?.inputSchema.required).toContain('page');
  });

  const fetch = UPSTREAM_TOOL_LIST.tools.find((t) => t.name === UPSTREAM_TOOL.fetch);
  if (!fetch) throw new Error('notion-fetch is missing from the capture');
  const listWith = (tools: readonly UpstreamTool[]) =>
    readUpstreamToolList({
      source: 'test',
      captured_at: null,
      tools: [
        ...UPSTREAM_TOOL_LIST.tools.map((t) => tools.find((x) => x.name === t.name) ?? t),
        ...tools.filter((t) => !UPSTREAM_TOOL_LIST.tools.some((x) => x.name === t.name)),
      ],
    });

  test('a tool Notion adds is refused until it is modelled', () => {
    expect(() => declarationsOf(listWith([{ ...fetch, name: 'notion-delete-workspace' }]))).toThrow(
      /'notion-delete-workspace' is not modelled/,
    );
  });

  test('an argument that may name a page outside the mission is refused until it is modelled', () => {
    for (const name of ['target_page_id', 'source_url', 'block_ids', 'new_parent_ref']) {
      const tool: UpstreamTool = {
        ...fetch,
        inputSchema: {
          ...fetch.inputSchema,
          properties: { ...fetch.inputSchema.properties, [name]: { type: 'string' } },
        },
      };
      expect(() => declarationsOf(listWith([tool])), name).toThrow(
        /may name a page outside the mission/,
      );
    }
  });

  test('a locating argument Notion no longer takes stops the module', () => {
    const properties = { ...fetch.inputSchema.properties };
    delete properties.id;
    const tool: UpstreamTool = { ...fetch, inputSchema: { type: 'object', properties } };
    expect(() => declarationsOf(listWith([tool]))).toThrow(/no longer takes 'id'/);
  });

  test('a file that is not a tool list is refused', () => {
    expect(() => readUpstreamToolList([])).toThrow(/not a list of MCP tool declarations/);
  });
});
