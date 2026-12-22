/**
 * The template plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the two checks every plugin's tests run — the split covered by the samples, and the use
 * cases replayed on the demo data under the default limits — and the split tool by tool (a
 * wrong split is a security hole, risk model §7).
 */
import { describe, expect, it } from 'vitest';

import { definePlugin } from '@vaubaan/plugin-sdk';
import {
  assertFieldsDescribeResources,
  assertDeclinesTellNothing,
  assertPartsCoverage,
  assertUseCases,
  partsCoverageIssues,
} from '@vaubaan/plugin-sdk/testing';

import templateDemo from '../../src/demo.ts';
import templatePlugin, {
  ACTION,
  EXAMPLE_PROD,
  EXAMPLE_STAGING,
  partsOfTemplate,
  TOOL,
} from '../../src/index.ts';

describe('the template in SDK 6', () => {
  it('covers every tool and every action with its samples, and its declines name nothing', () => {
    expect(() => assertPartsCoverage(templatePlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(templatePlugin)).not.toThrow();
  });

  it('names, in the kit, a sample resource without a resource type or with an undeclared one: the gateway would store neither', () => {
    const [tool, samples] = Object.entries(templatePlugin.examples ?? {}).find(
      ([, list]) => (list[0]?.resources ?? []).length > 0,
    ) ?? [undefined, undefined];
    if (tool === undefined || samples === undefined) throw new Error('a sample with resources');
    const [first, ...others] = samples;
    const [resource, ...rest] = first?.resources ?? [];
    if (first === undefined || resource === undefined) throw new Error('a sample resource');
    const { type: _dropped, ...untyped } = resource;
    const withResources = (resources: typeof first.resources) => ({
      ...templatePlugin,
      examples: { ...templatePlugin.examples, [tool]: [{ ...first, resources }, ...others] },
    });
    expect(partsCoverageIssues(withResources([untyped, ...rest]))).toContain(
      `examples.${tool}[0].resources[0].type: 'undefined' is no resource type: the gateway stores no resource without one`,
    );
    expect(
      partsCoverageIssues(withResources([{ ...resource, type: 'region' }, ...rest])),
    ).toContain(
      `examples.${tool}[0].resources[0].type: 'region' is no resource type: the gateway stores no resource without one`,
    );
  });

  it('gives each resource one value of each of its fields: no field should be a type', () => {
    assertFieldsDescribeResources(templatePlugin, templateDemo);
  });

  it('replays its use cases on its demo data, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(templatePlugin, templateDemo);
    // Risk model §4.6: a busy day of the use cases, ×2 to ×1 by row, rounded up (defaultLimitFrom).
    for (const volume of volumes.filter((v) => v.suggestedLimit !== undefined)) {
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('splits each call into one part on its workspace, a delete apart from a write', () => {
    const both = [EXAMPLE_STAGING, EXAMPLE_PROD];
    expect(
      partsOfTemplate(TOOL.deleteWidget, { workspace: 'ws-prd', widget_id: 'w1' }, both),
    ).toEqual({
      parts: [{ type: 'workspace', resource: 'ws-prd', action: ACTION.delete }],
    });
    expect(partsOfTemplate(TOOL.updateWidget, { widget_id: 'w1' }, both)).toEqual({
      declined: 'workspace: argument missing; name one with workspace.',
    });
    expect(partsOfTemplate(TOOL.getWidget, { workspace: 'ws-stg' }, both)).toEqual({
      declined: 'widget_id: missing or malformed',
    });
  });
});

describe('the qualifiers of a ported plugin', () => {
  it('are left out of the catalog definePlugin builds: no 5.x reader shows them', () => {
    const [first, ...rest] = templatePlugin.catalog.risks;
    if (first === undefined) throw new Error('a catalog with risks');
    const qualified = {
      ...templatePlugin,
      catalog: {
        ...templatePlugin.catalog,
        risks: [
          { ...first, acceptable_in_envs: ['prod'], vector_overrides: { prod: { blast: 'env' } } },
          ...rest,
        ],
      },
    } as unknown as typeof templatePlugin;
    const built = definePlugin(qualified);
    expect(built.catalog.risks[0]).not.toHaveProperty('acceptable_in_envs');
    expect(built.catalog.risks[0]).not.toHaveProperty('vector_overrides');
    expect(built.catalog.risks[0]?.id).toBe(first.id);
    expect(built.catalog.risks).toHaveLength(templatePlugin.catalog.risks.length);
  });
});
