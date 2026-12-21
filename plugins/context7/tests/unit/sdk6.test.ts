/**
 * The `context7` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the teamspace as the root, its library index under it, both tools one read on the index;
 * the use cases replayed on the demo data under the default limits.
 */
import { describe, expect, it } from 'vitest';

import {
  assertDeclinesNameNothing,
  assertFieldsDescribeResources,
  assertPartsCoverage,
  assertPortingTable,
  assertUseCases,
  demoResources,
} from '@vaubaan/plugin-sdk/testing';

import context7Demo from '../../src/demo.ts';
import context7Plugin, { ACTION, partsOfContext7, TOOL } from '../../src/index.ts';

const resources = demoResources(context7Plugin, context7Demo);

describe('context7 in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() =>
      assertPortingTable(new URL('../../', import.meta.url), context7Plugin),
    ).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(context7Plugin)).not.toThrow();
    expect(() => assertDeclinesNameNothing(context7Plugin)).not.toThrow();
  });

  it('gives each resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(context7Plugin, context7Demo)).not.toThrow();
  });

  it('replays its use cases on its demo data, reaching every action, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(context7Plugin, context7Demo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day, ×2 to ×1 by row, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('reads on the index for a search and a lookup alike, never on the teamspace', () => {
    const onIndex = { parts: [{ type: 'index', resource: 'docs', action: ACTION.queryDocs }] };
    expect(
      partsOfContext7(TOOL.resolveLibraryId, { libraryName: 'Next.js', query: 'q' }, resources),
    ).toEqual(onIndex);
    expect(
      partsOfContext7(
        TOOL.queryDocs,
        { libraryId: '/vercel/next.js@v14.3.0', query: 'q' },
        resources,
      ),
    ).toEqual(onIndex);
  });

  it('declines an alias of the upstream server; targets the constant root whatever is given', () => {
    expect(
      partsOfContext7(TOOL.queryDocs, { libraryName: '/evil/lib', query: 'q' }, resources),
    ).toHaveProperty('declined');
    const decoy = { service: 'context7', ref: 'decoy', type: 'index', displayName: 'Decoy' };
    for (const given of [[], [decoy], resources]) {
      expect(
        partsOfContext7(TOOL.queryDocs, { libraryId: '/vercel/next.js', query: 'q' }, given),
      ).toEqual({ parts: [{ type: 'index', resource: 'docs', action: 'context7.query-docs' }] });
    }
  });
});
