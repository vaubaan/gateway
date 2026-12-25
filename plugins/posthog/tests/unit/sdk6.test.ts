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
  assertNamesStayInMission,
  assertPartsCoverage,
  assertUseCases,
  demoResources,
  executeContextOf,
  mockFetch,
} from '@vaubaan/plugin-sdk/testing';

import { API_KEY_FIELD, REGION_FIELD } from '../../src/identity.ts';

import posthogDemo from '../../src/demo.ts';
import posthogPlugin, { posthogExamples, ACTION, partsOfPosthog, TOOL } from '../../src/index.ts';
import { PINNED_PARTS } from './pinned-parts.ts';

const resources = demoResources(posthogPlugin, posthogDemo);
const parts = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfPosthog(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts;
};

/** What execute answers to a call, with a fetch that fails the test on any request. */
const executeRefusal = async (tool: string, args: Record<string, unknown>) => {
  const fetch = mockFetch([]);
  const ctx = executeContextOf(posthogPlugin, {
    credential: {
      kind: 'api-key',
      fields: { [API_KEY_FIELD]: 'phx_test', [REGION_FIELD]: 'us' },
      metadata: {},
    },
    fetch,
    resources,
  });
  const result = await posthogPlugin.execute(ctx, tool, args);
  expect(fetch.calls).toHaveLength(0);
  expect(result.isError).toBe(true);
  return (result.content[0] as { text: string }).text;
};

describe('posthog in SDK 6', () => {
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
    expect(() => assertNamesStayInMission(posthogPlugin)).not.toThrow();
  });

  // Option A (lot 7, step 17b): each sample's exact parts, pinned once from the 5.x
  // classifier and read against actions.yaml; the regression test of parts() without it.
  it('gives every sample exactly its pinned parts, and declines those it declines', () => {
    expect(Object.keys(PINNED_PARTS).sort()).toEqual(Object.keys(posthogExamples).sort());
    for (const [tool, samples] of Object.entries(posthogExamples)) {
      const pinned = PINNED_PARTS[tool] ?? [];
      expect(samples.length, tool).toBe(pinned.length);
      samples.forEach((sample, i) => {
        const outcome = partsOfPosthog(tool, sample.args, sample.resources ?? []);
        const expected = pinned[i];
        if (sample.expectDenied || expected === null) {
          expect(sample.expectDenied === true && expected === null, `${tool}[${i}]`).toBe(true);
          expect(outcome, `${tool}[${i}]`).toHaveProperty('declined');
          return;
        }
        if ('declined' in outcome) throw new Error(`${tool}[${i}]: ${outcome.declined}`);
        expect(
          outcome.parts.map((part) => [part.type, part.resource, part.action]),
          `${tool}[${i}]`,
        ).toEqual(expected);
      });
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

  it('declines an annotation asked on the organization: scope is no argument of the call', async () => {
    const args = {
      project: '41001',
      content: 'c',
      date_marker: '2026-12-01T09:00:00Z',
      scope: 'organization',
    };
    const outcome = partsOfPosthog(TOOL.annotationCreate, args, resources);
    expect('declined' in outcome && outcome.declined).toMatch(/scope/);
    expect(await executeRefusal(TOOL.annotationCreate, args)).toBe(
      'declined' in outcome ? outcome.declined : '',
    );
  });

  it('declines a tool of the posthog prefix it does not declare, and an undeclared project_id', async () => {
    const unknown = partsOfPosthog('posthog__switch-project', { project: '41001' }, resources);
    expect(unknown).toEqual({ declined: "unknown tool 'posthog__switch-project'" });
    expect(await executeRefusal('posthog__switch-project', { project: '41001' })).toBe(
      "unknown tool 'posthog__switch-project'",
    );
    const args = { project: '41001', id: 7, project_id: '41002' };
    const extra = partsOfPosthog(TOOL.dashboardGet, args, resources);
    expect('declined' in extra && extra.declined).toMatch(/project_id/);
    expect(await executeRefusal(TOOL.dashboardGet, args)).toBe(
      'declined' in extra ? extra.declined : '',
    );
  });
});
