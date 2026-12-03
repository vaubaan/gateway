/**
 * The catalog seen through the matcher : which risk each slice touches, no
 * overlap between write patterns, no environment anywhere.
 */
import { describe, expect, test } from 'vitest';

import { parseSlice } from '@vaubaan/plugin-sdk';
import { risksTouchedBy } from '@vaubaan/plugin-sdk/testing';

import { classifyNotion } from '../../src/classify.ts';
import { notionDataModel } from '../../src/data-model.ts';
import { notionExamples } from '../../src/examples.ts';
import { notionCatalog, notionPlugin } from '../../src/index.ts';
import { engineering } from './fixtures.ts';

describe('notion catalog', () => {
  test('every realistic call touches exactly one named risk per slice', () => {
    for (const [tool, samples] of Object.entries(notionExamples)) {
      for (const sample of samples) {
        if (sample.expectDenied) continue;
        const out = classifyNotion(tool, sample.args, sample.resources ?? [engineering]);
        if ('denied' in out) throw new Error(`${tool}: ${out.denied}`);
        for (const slice of out.slices) {
          const risks = risksTouchedBy(slice, notionCatalog.indexed);
          expect(risks, tool).toHaveLength(1);
          expect(risks[0], tool).not.toBe('notion.uncategorized-write');
        }
      }
    }
  });

  test('the write patterns do not overlap', () => {
    const probe: Record<string, string> = {
      'notion.page-create': 'notion.space[s].page.W',
      'notion.page-update': 'notion.space[s].page[p].W',
      'notion.page-move': 'notion.space[s].page[p].move.W',
      'notion.page-trash': 'notion.space[s].page[p].trash.W',
      'notion.page-restore': 'notion.space[s].page[p].restore.W',
      'notion.database-create': 'notion.space[s].database.W',
      'notion.database-update': 'notion.space[s].database[d].W',
      'notion.entry-create': 'notion.space[s].database[d].entry.W',
      'notion.comment-create': 'notion.space[s].page[p].comment.W',
      'notion.comment-edit': 'notion.space[s].page[p].comment[c].W',
    };
    const writes = notionCatalog.catalog.risks.filter(
      (r) => !r.fallback && [r.matches].flat().every((m) => m.endsWith('.W')),
    );
    expect(Object.keys(probe).sort()).toEqual(writes.map((r) => r.id).sort());
    for (const [risk, slice] of Object.entries(probe)) {
      expect(risksTouchedBy(parseSlice(slice), notionCatalog.indexed), slice).toEqual([risk]);
    }
    for (const [slice, risk] of [
      ['notion.space[s].page[p].subpage.W', 'notion.page-create'],
      ['notion.space[s].page[p].duplicate.W', 'notion.page-create'],
      ['notion.space[s].page[p].comment[d].reply.W', 'notion.comment-create'],
    ] as const) {
      expect(risksTouchedBy(parseSlice(slice), notionCatalog.indexed), slice).toEqual([risk]);
    }
  });

  test('reads are never priced as writes', () => {
    for (const [slice, risk] of [
      ['notion.space[s].R', 'notion.read-content'],
      ['notion.space[s].page[p].R', 'notion.read-content'],
      ['notion.space[s].database[d].entry[*].R', 'notion.query-databases'],
      ['notion.space[s].page[p].comment[*].R', 'notion.read-comments'],
    ] as const) {
      expect(risksTouchedBy(parseSlice(slice), notionCatalog.indexed), slice).toEqual([risk]);
    }
  });

  test('no environment : no env-scoped entity, risk, override or hook', () => {
    const entities = notionDataModel.planes.flatMap((p) => p.entities);
    expect(entities.some((e) => e.envScopable)).toBe(false);
    for (const risk of notionCatalog.catalog.risks) {
      expect(risk.acceptable_in_envs, risk.id).toBeUndefined();
      expect(risk.vector_overrides, risk.id).toBeUndefined();
    }
    expect('envOf' in notionPlugin).toBe(false);
  });
});
