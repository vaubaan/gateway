/**
 * The `asana` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the account as the root, its workspaces under it, the projects under each; the use cases
 * replayed on the demo data under the default limits. A wrong split is a security hole
 * (risk model §7): the cases below are the ones a review asks for.
 */
import { describe, expect, it } from 'vitest';

import {
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertNamesStayInMission,
  assertPartsCoverage,
  assertUseCases,
  demoResources,
  mockFetch,
} from '@vaubaan/plugin-sdk/testing';
import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';

import asanaDemo from '../../src/demo.ts';
import asanaPlugin, { ACTION, partsOfAsana, TOOL } from '../../src/index.ts';
import { ctx } from './fixtures.ts';

const resources = demoResources(asanaPlugin, asanaDemo);
const WEBSITE = '1209000000000101';
const TASK = '1209000000000301';
const actions = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfAsana(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts.map((part) => `${part.type}:${part.resource}:${part.action}`);
};

/** The reason parts declines a call with, and that execute answers it with that reason, sending nothing. */
const declinedBoth = async (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfAsana(tool, args, resources);
  if (!('declined' in outcome)) throw new Error(`${tool}: split, expected a decline`);
  const fetch = mockFetch([]);
  const result = await asanaPlugin.execute(ctx(fetch, resources), tool, args);
  expect(fetch.calls, tool).toHaveLength(0);
  expect(result.isError, tool).toBe(true);
  expect((result.content[0] as { text: string }).text, tool).toBe(outcome.declined);
  return outcome.declined;
};

describe('asana in SDK 6', () => {
  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(asanaPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(asanaPlugin)).not.toThrow();
    expect(() => assertNamesStayInMission(asanaPlugin)).not.toThrow();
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
      declined: "'1209000000000010' is not a known project",
      unknown: { type: 'project', ref: '1209000000000010' },
    });
    expect(partsOfAsana(TOOL.getProject, {}, resources)).toHaveProperty('declined');
  });

  it('declines a task list whose limit, completed_since or offset is outside its grammar, and execute sends none', async () => {
    const on = { project: WEBSITE };
    for (const bad of ['yesterday', '2026-11-01', '2026-11-01T00:00:00', 5]) {
      expect(await declinedBoth(TOOL.listTasks, { ...on, completed_since: bad })).toMatch(
        /^completed_since:/,
      );
    }
    for (const bad of [0, 101, 2.5, '10']) {
      expect(await declinedBoth(TOOL.listTasks, { ...on, limit: bad })).toMatch(/^limit:/);
    }
    for (const bad of ['..', '.', 'a/b', 'a b', 'x?y', '', 'x'.repeat(1025), 3]) {
      expect(await declinedBoth(TOOL.listTasks, { ...on, offset: bad })).toMatch(/^offset:/);
    }
    for (const good of [
      { completed_since: 'now' },
      { completed_since: '2026-11-01T00:00:00Z' },
      { limit: 1 },
      { limit: 100 },
    ]) {
      expect(partsOfAsana(TOOL.listTasks, { ...on, ...good }, resources)).toHaveProperty('parts');
    }
  });

  it('declines a task created with no name, a bad due_on, a NUL in notes, or both a section and a parent', async () => {
    const on = { project: WEBSITE };
    expect(await declinedBoth(TOOL.createTask, on)).toMatch(/^name:/);
    expect(await declinedBoth(TOOL.createTask, { ...on, name: 'a\nb' })).toMatch(/^name:/);
    expect(await declinedBoth(TOOL.createTask, { ...on, name: 'n', due_on: '20/11/2026' })).toMatch(
      /^due_on:/,
    );
    expect(await declinedBoth(TOOL.createTask, { ...on, name: 'n', notes: 'a\u0000b' })).toMatch(
      /^notes:/,
    );
    expect(
      await declinedBoth(TOOL.createTask, {
        ...on,
        name: 'n',
        section: '1209000000000401',
        parent: TASK,
      }),
    ).toMatch(/^section and parent/);
  });

  it('declines a comment with no text', async () => {
    const on = { project: WEBSITE, task_gid: TASK };
    expect(await declinedBoth(TOOL.addComment, on)).toMatch(/^text:/);
    expect(await declinedBoth(TOOL.addComment, { ...on, text: '' })).toMatch(/^text:/);
    expect(
      partsOfAsana(TOOL.addComment, { ...on, text: 'line one\nline two' }, resources),
    ).toHaveProperty('parts');
  });
});
