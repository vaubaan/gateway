/**
 * The `supabase` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the account as the root, its projects and preview branches under it, the use cases replayed
 * on the demo data under the default limits, the porting table, and the splits a review asks
 * for (risk model §7).
 */
import { describe, expect, it } from 'vitest';

import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';

import {
  assertDeclinesNameNothing,
  assertFieldsDescribeResources,
  assertPartsCoverage,
  assertPortingTable,
  assertUseCases,
  demoResources,
  risksTouchedByAll,
} from '@vaubaan/plugin-sdk/testing';

import supabaseDemo from '../../src/demo.ts';
import supabasePlugin, {
  ACTION,
  partsOfSupabase,
  supabaseCatalog,
  supabaseExamples,
  TOOL,
} from '../../src/index.ts';
import { classifySupabase } from '../../src/classify.ts';

const resources = demoResources(supabasePlugin, supabaseDemo);
const parts = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfSupabase(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts;
};

/** The 5.x ids renamed to single-dot SDK 6 ids (porting/action-ids.yaml). */
const renamed = (id: string) => id.replace(/^supabase\.(storage|auth|functions)\./, 'supabase.$1-');

describe('supabase in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() =>
      assertPortingTable(new URL('../../', import.meta.url), supabasePlugin),
    ).not.toThrow();
  });

  it('gives every resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(supabasePlugin, supabaseDemo)).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(supabasePlugin)).not.toThrow();
    expect(() => assertDeclinesNameNothing(supabasePlugin)).not.toThrow();
  });

  it('gives, for every sample, the actions the 5.x classifier gave as risks', () => {
    for (const [tool, samples] of Object.entries(supabaseExamples)) {
      for (const sample of samples) {
        if (sample.expectDenied) continue;
        const old = classifySupabase(tool, sample.args, sample.resources ?? []);
        if ('denied' in old) throw new Error(`${tool}: ${old.denied}`);
        const risks = risksTouchedByAll(old.slices, supabaseCatalog.indexed)
          .filter((id) => id !== 'supabase.uncategorized-write')
          .map(renamed);
        const outcome = partsOfSupabase(tool, sample.args, sample.resources ?? []);
        if ('declined' in outcome) throw new Error(`${tool}: ${outcome.declined}`);
        expect(new Set(outcome.parts.map((p) => p.action)), tool).toEqual(new Set(risks));
      }
    }
  });

  it('replays its use cases on its demo data, under its default limits', () => {
    const volumes = assertUseCases(supabasePlugin, supabaseDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day times the row's headroom, rounded up.
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it("lists the mission's projects on the account, and every other call on its project", () => {
    expect(parts(TOOL.listProjects, {})).toEqual([
      { type: 'account', resource: 'account', action: ACTION.listProjects },
    ]);
    expect(parts(TOOL.getAnonKey, { project_ref: 'lumenprodqwertyuiopas' })).toEqual([
      { type: 'project', resource: 'lumenprodqwertyuiopas', action: ACTION.readData },
    ]);
  });

  it('never takes the root for a project', () => {
    const outcome = partsOfSupabase(TOOL.getProject, { project_ref: 'account' }, resources);
    expect('declined' in outcome).toBe(true);
  });

  it('declines list_projects when discovery listed no root', () => {
    const projects = resources.filter((r) => r.type !== 'account');
    expect(partsOfSupabase(TOOL.listProjects, {}, projects)).toEqual({
      declined: ROOT_UNKNOWN,
    });
  });
});
