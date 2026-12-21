/**
 * The `asana` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the account as the root, its workspaces under it, the projects under each; the use cases
 * replayed on the demo data under the default limits. A wrong split is a security hole
 * (risk model §7): the cases below are the ones a review asks for.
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
import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';

import asanaDemo from '../../src/demo.ts';
import asanaPlugin, { ACTION, partsOfAsana, TOOL } from '../../src/index.ts';

const resources = demoResources(asanaPlugin, asanaDemo);
const WEBSITE = '1209000000000101';
const TASK = '1209000000000301';
const actions = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfAsana(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts.map((part) => `${part.type}:${part.resource}:${part.action}`);
};

describe('asana in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() => assertPortingTable(new URL('../../', import.meta.url), asanaPlugin)).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(asanaPlugin)).not.toThrow();
    expect(() => assertDeclinesNameNothing(asanaPlugin)).not.toThrow();
  });

  it('gives each resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(asanaPlugin, asanaDemo)).not.toThrow();
  });

  it('replays its use cases on its demo data, reaching every action, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(asanaPlugin, asanaDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day, ×2 to ×1 by row, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('lists the projects on the account, the root discovery listed', () => {
    expect(actions(TOOL.listProjects, {})).toEqual([
      `account:1209000000000001:${ACTION.readProjectsList}`,
    ]);
    const withoutRoot = resources.filter((r) => r.type !== 'account');
    expect(partsOfAsana(TOOL.listProjects, {}, withoutRoot)).toEqual({ declined: ROOT_UNKNOWN });
  });

  it('keeps the layered splits of 5.x: a rewrite and a deletion are also a change', () => {
    expect(actions(TOOL.updateTask, { project: WEBSITE, task_gid: TASK, completed: true })).toEqual(
      [`project:${WEBSITE}:${ACTION.taskUpdate}`],
    );
    expect(actions(TOOL.updateTask, { project: WEBSITE, task_gid: TASK, name: 'x' })).toEqual([
      `project:${WEBSITE}:${ACTION.taskUpdate}`,
      `project:${WEBSITE}:${ACTION.taskRewrite}`,
    ]);
    expect(actions(TOOL.deleteTask, { project: WEBSITE, task_gid: TASK })).toEqual([
      `project:${WEBSITE}:${ACTION.taskUpdate}`,
      `project:${WEBSITE}:${ACTION.taskDelete}`,
    ]);
  });

  it('never takes the account or a workspace for a project', () => {
    expect(partsOfAsana(TOOL.getProject, { project: '1209000000000010' }, resources)).toEqual({
      declined:
        "project: '1209000000000010' is not a known Asana project; name one with project. asana__list_projects lists the ones you can name.",
    });
    expect(partsOfAsana(TOOL.getProject, {}, resources)).toHaveProperty('declined');
  });
});
