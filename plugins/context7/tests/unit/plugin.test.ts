/**
 * Mandatory test suite of the `context7` plugin : the SDK kit, the frozen
 * upstream surface and the credential. No network.
 */
import { describe, expect, test } from 'vitest';

import { toolPrefixFor } from '@vaubaan/plugin-sdk';
import { assertIdentifiersRefused, type ToolSamples } from '@vaubaan/plugin-sdk/testing';

import upstream from '../../src/upstream-tools.json' with { type: 'json' };
import { API_KEY_FIELD, SERVICE_ID, TOOL, context7Plugin } from '../../src/index.ts';
import { DOCS_RESULT, ctx, index, mcpAnswers } from './support.ts';

/**
 * The table of the identifier proof (handbook) : the plugin's own `examples`
 * (`src/examples.ts`), each sample with its resources.
 */
const SAMPLES: ToolSamples = context7Plugin.examples;

describe('context7 plugin — structural kit', () => {
  test('hostile identifiers are refused by the split and by execute, or never reach a URL', async () => {
    const report = await assertIdentifiersRefused(context7Plugin, SAMPLES, {
      resources: [index],
      routes: [mcpAnswers(DOCS_RESULT)],
      context: (fetch, resources) => ctx(fetch, resources),
      pathIdentifiers: {
        none: 'one JSON-RPC POST to a constant URL; every argument travels in the body',
      },
    });
    expect(report.toolsChecked).toBe(context7Plugin.tools.length);
    // `libraryId` is refused on every hostile value ; the free texts are sent in the body.
    expect(report.refusedBySplit).toBeGreaterThan(0);
  });

  test('the credential is one secret API key, checked before it is stored', () => {
    expect(context7Plugin.credential).toMatchObject({
      kind: 'api-key',
      fields: [{ name: API_KEY_FIELD, secret: true, required: true }],
    });
    const spec = context7Plugin.credential;
    if (spec.kind !== 'api-key') throw new Error('expected an api-key credential');
    expect(typeof spec.verify).toBe('function');
    const pattern = new RegExp(spec.fields[0]!.pattern!);
    expect(pattern.test('ctx7sk-test0123456789abcdefghijklmnopqrstu')).toBe(true);
    for (const bad of [
      'sk-test0123456789abcdef',
      'ctx7sk-short',
      'ctx7sk-has space 0123456789',
      '',
    ]) {
      expect(pattern.test(bad), bad).toBe(false);
    }
  });

  test('no environment anywhere', () => {
    expect('envOf' in context7Plugin).toBe(false);
    // One resource type, the index, with no rule field an environment could hide in.
    expect(context7Plugin.resourceTypes.map((t) => [t.id, t.fields ?? []])).toEqual([
      ['index', []],
    ]);
  });
});

describe('context7 tools — the frozen upstream surface', () => {
  test('exactly the two tools of tools/list, prefixed, with their schemas unchanged', () => {
    const prefix = toolPrefixFor(SERVICE_ID);
    expect(upstream.map((t) => t.name)).toEqual(['resolve-library-id', 'query-docs']);
    expect(context7Plugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
    for (const [i, tool] of context7Plugin.tools.entries()) {
      const source = upstream[i]!;
      expect(tool.name).toBe(`${prefix}${source.name}`);
      expect(tool.description).toBe(source.description);
      expect(tool.inputSchema.properties).toEqual(source.inputSchema.properties);
      expect(tool.inputSchema.required).toEqual(source.inputSchema.required);
    }
  });

  test('the schemas checked live on 2026-10-16', () => {
    const [resolve, query] = context7Plugin.tools;
    expect(Object.keys(resolve!.inputSchema.properties ?? {}).sort()).toEqual([
      'libraryName',
      'query',
    ]);
    expect(resolve!.inputSchema.required).toEqual(['query', 'libraryName']);
    expect(Object.keys(query!.inputSchema.properties ?? {}).sort()).toEqual([
      'language',
      'libraryId',
      'query',
    ]);
    expect(query!.inputSchema.required).toEqual(['libraryId', 'query']);
  });

  test('no upstream alias is declared, so none can be sent', () => {
    const aliases = ['userQuery', 'question', 'context7CompatibleLibraryID', 'libraryID'];
    for (const tool of context7Plugin.tools) {
      const declared = Object.keys(tool.inputSchema.properties ?? {});
      expect(declared.filter((name) => aliases.includes(name))).toEqual([]);
    }
    const query = context7Plugin.tools.find((t) => t.name === TOOL.queryDocs)!;
    expect(Object.keys(query.inputSchema.properties ?? {})).not.toContain('libraryName');
  });

  test('every tool has a title', () => {
    for (const tool of context7Plugin.tools) {
      expect(context7Plugin.toolTitles?.[tool.name], tool.name).toBeTruthy();
    }
  });
});
