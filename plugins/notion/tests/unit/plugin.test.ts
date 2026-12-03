/**
 * Mandatory suite of the `notion` plugin : the SDK kit (well-formed, no
 * wildcard, macro-actions, catalog coverage, the identifier proof), the identity and the
 * version. No network : `execute` runs against `mockFetch`.
 */
import { describe, expect, test } from 'vitest';

import {
  assertCatalogCoverage,
  assertIdentifiersRefused,
  assertSlicesOnDataModel,
  policyFromMacroActions,
} from '@vaubaan/plugin-sdk/testing';

import { API_TOKEN_FIELD, TOOL } from '../../src/identity.ts';
import { notionCatalog, notionPlugin } from '../../src/index.ts';
import { SAMPLES } from './samples.ts';
import { DISCUSSION, TOKEN, echoWrites, pageRoot, world } from './fixtures.ts';

describe('notion plugin — structural kit', () => {
  test('every tool classifies to slices the catalog covers, none by the fallback', () => {
    const report = assertCatalogCoverage(notionPlugin);
    assertSlicesOnDataModel(notionPlugin, SAMPLES, { resources: [pageRoot] });
    const named = notionCatalog.catalog.risks.filter((r) => !r.fallback).map((r) => r.id);
    expect(report.risksTouched).toEqual(named);
    expect(report.risksTouched).toHaveLength(18);
    expect(report.risksUntouched).toEqual([]);
    expect(report.fallbackHits).toEqual([]);
  });

  test('hostile identifiers are refused by classify and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(notionPlugin, SAMPLES, {
      resources: [pageRoot],
      routes: [
        ...world(),
        {
          method: 'GET',
          url: /\/comments\?/,
          body: { results: [{ id: DISCUSSION, discussion_id: DISCUSSION }], has_more: false },
        },
        { method: 'POST', url: /\/search$/, body: { results: [], has_more: false } },
        {
          method: 'GET',
          url: /\/children\?/,
          body: { object: 'list', results: [], has_more: false },
        },
        echoWrites,
      ],
      context: (fetch, resources) => ({
        credential: { kind: 'api-key', fields: { [API_TOKEN_FIELD]: TOKEN }, metadata: {} },
        fetch,
        resources,
      }),
    });
    expect(report.toolsChecked).toBe(notionPlugin.tools.length);
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.getPage, argument: 'page_id' });
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.deleteBlock, argument: 'block_id' });
    expect(report.pathIdentifiers).toContainEqual({
      tool: TOOL.queryDataSource,
      argument: 'data_source_id',
    });
  });

  test('the tools are the TOOL table, in order', () => {
    expect(notionPlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
  });

  test('macro-actions : read, comment, write, build, reorganize ; explicit risks, the fallback in none', () => {
    const { risks, macro_actions: actions } = notionCatalog.catalog;
    expect(actions.map((a) => a.id)).toEqual(['read', 'comment', 'write', 'build', 'reorganize']);
    const fallback = risks.find((r) => r.fallback)?.id;
    for (const entry of actions.flatMap((a) => a.entries)) {
      expect(entry.risk_id).not.toMatch(/[*?[\]]/);
      expect(entry.risk_id).not.toBe(fallback);
    }
  });

  test('at Trusting the destructive operations ask first ; everything else runs freely', () => {
    const policy = policyFromMacroActions(notionPlugin, {
      read: 'trusting',
      comment: 'trusting',
      write: 'trusting',
      build: 'trusting',
      reorganize: 'trusting',
    });
    const gated = policy.filter((l) => l.gate === 'approval').map((l) => l.risk_id);
    expect(gated.sort()).toEqual([
      'notion.block-delete',
      'notion.block-update',
      'notion.page-trash',
      'notion.root-trash',
      'notion.schema-delete',
    ]);
    // Deleting and trashing live in reorganize alone.
    const others = notionCatalog.catalog.macro_actions
      .filter((a) => a.id !== 'reorganize')
      .flatMap((a) => a.entries.map((e) => e.risk_id));
    expect(others).not.toContain('notion.page-trash');
    expect(others).not.toContain('notion.block-delete');
    expect(others).not.toContain('notion.schema-delete');
  });

  test('at Careful a database and a view are created without a yes ; a schema change waits for one', () => {
    const policy = policyFromMacroActions(notionPlugin, {
      build: 'careful',
      reorganize: 'careful',
    });
    const gate = (risk: string) => policy.find((l) => l.risk_id === risk)?.gate;
    expect(gate('notion.database-create')).toBe('auto');
    expect(gate('notion.view-create')).toBe('auto');
    expect(gate('notion.schema-update')).toBe('approval');
    expect(gate('notion.schema-delete')).toBe('approval');
  });
});
