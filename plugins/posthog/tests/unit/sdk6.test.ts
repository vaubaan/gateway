/**
 * The `posthog` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the account as the root, its projects under it, the use cases replayed on the demo data
 * under the default limits, the porting table, and the splits a review asks for (risk
 * model §7).
 */
import { describe, expect, it } from 'vitest';

import {
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertPartsCoverage,
  assertPortingTable,
  assertUseCases,
  demoResources,
  risksTouchedByAll,
} from '@vaubaan/plugin-sdk/testing';

import posthogDemo from '../../src/demo.ts';
import posthogPlugin, {
  classifyPosthog,
  posthogCatalog,
  posthogExamples,
  ACTION,
  partsOfPosthog,
  TOOL,
} from '../../src/index.ts';

const resources = demoResources(posthogPlugin, posthogDemo);
const parts = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfPosthog(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts;
};

describe('posthog in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() =>
      assertPortingTable(new URL('../../', import.meta.url), posthogPlugin),
    ).not.toThrow();
  });

  it('gives every resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(posthogPlugin, posthogDemo)).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(posthogPlugin)).not.toThrow();
    expect(() =>
      assertDeclinesTellNothing(posthogPlugin, {
        noFacts:
          'discovery writes no fact on the organization or its projects, only their ids and names',
      }),
    ).not.toThrow();
  });

  it('gives, for every sample, the actions the 5.x classifier gave as risks', () => {
    for (const [tool, samples] of Object.entries(posthogExamples)) {
      for (const sample of samples) {
        if (sample.expectDenied) continue;
        const old = classifyPosthog(tool, sample.args, sample.resources ?? []);
        if ('denied' in old) throw new Error(`${tool}: ${old.denied}`);
        const risks = risksTouchedByAll(old.slices, posthogCatalog.indexed).filter(
          (id) => id !== 'posthog.uncategorized-write',
        );
        const outcome = partsOfPosthog(tool, sample.args, sample.resources ?? []);
        if ('declined' in outcome) throw new Error(`${tool}: ${outcome.declined}`);
        expect(new Set(outcome.parts.map((p) => p.action)), tool).toEqual(new Set(risks));
      }
    }
  });

  it('replays its use cases on its demo data, under its default limits', () => {
    const volumes = assertUseCases(posthogPlugin, posthogDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day times the row's headroom, rounded up.
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('puts every part on the project the call names, never on the account', () => {
    expect(parts(TOOL.executeSql, { project: '41002', query: 'select 1' })).toEqual([
      { type: 'project', resource: '41002', action: ACTION.readEvents },
    ]);
  });

  it('keeps a flag delete with the flag write', () => {
    expect(parts(TOOL.deleteFeatureFlag, { project: '41001', id: 9 }).map((p) => p.action)).toEqual(
      [ACTION.flagWrite, ACTION.flagDelete],
    );
  });

  it('never deduces the project, even when the account has one, and never takes the root for one', () => {
    const missing = {
      declined:
        "project: argument missing; name one with project. The mission's catalog (GET /mcp/catalog) lists the projects you can name.",
    };
    expect(partsOfPosthog(TOOL.dashboardsGetAll, {}, resources)).toEqual(missing);
    const one = resources.filter((r) => r.ref !== resources.at(-1)!.ref);
    expect(partsOfPosthog(TOOL.dashboardsGetAll, {}, one)).toEqual(missing);
    expect(partsOfPosthog(TOOL.dashboardsGetAll, { project: 'account' }, resources)).toEqual({
      declined: 'project: expected the numeric id of a PostHog project',
    });
  });
});
