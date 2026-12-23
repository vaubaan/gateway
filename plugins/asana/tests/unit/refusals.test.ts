/**
 * The refusals of the `asana` split, branch by branch : unknown tool, project
 * outside the mission, ambiguous or missing project, malformed identifier or
 * value. `parts` and `execute` read a call with the same `readCall`
 * (`src/call.ts`), so what is declined here is never sent.
 */
import { describe, expect, test } from 'vitest';

import { toolPrefixFor, type Resource } from '@vaubaan/plugin-sdk';

import { SERVICE_ID, TOOL } from '../../src/identity.ts';
import { partsOfAsana } from '../../src/index.ts';
import {
  BARE_PROJECT,
  OTHER_PROJECT,
  PROJECT,
  SECTION,
  TASK,
  bareProject,
  otherProject,
  project,
} from './fixtures.ts';

const denied = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [project],
) => {
  const out = partsOfAsana(tool, args, resources);
  return 'declined' in out ? out.declined : null;
};

test('an absent project is never deduced, even with one project given', () => {
  expect(denied(TOOL.getTask, { task_gid: TASK })).toBe(
    'project: argument missing; name one with project. asana__list_projects lists the ones you can name.',
  );
});

describe('partsOfAsana — refusals', () => {
  test('an unknown tool', () => {
    const unknown = `${toolPrefixFor(SERVICE_ID)}delete_project`;
    expect(denied(unknown, { project: PROJECT })).toBe(`unknown tool '${unknown}'`);
  });

  test('a project outside the mission, of another service, missing or ambiguous', () => {
    const unknown = `'${OTHER_PROJECT}' is not a known project`;
    expect(denied(TOOL.getProject, { project: OTHER_PROJECT })).toBe(unknown);
    const foreign: Resource = { service: 'other', ref: OTHER_PROJECT, displayName: 'x' };
    expect(denied(TOOL.getProject, { project: OTHER_PROJECT }, [project, foreign])).toBe(unknown);
    const missing =
      'project: argument missing; name one with project. asana__list_projects lists the ones you can name.';
    expect(denied(TOOL.getProject, {}, [project, otherProject])).toBe(missing);
    expect(denied(TOOL.getProject, {}, [])).toBe(missing);
    expect(denied(TOOL.listProjects, {}, [])).toBe('list_projects: no Asana project can be listed');
  });

  test('a malformed project, task, section, parent or assignee gid', () => {
    for (const hostile of ['..', 'a/b', '%2f', '12 3', '', '1'.repeat(33), 12, null]) {
      expect(denied(TOOL.getProject, { project: hostile })).toMatch(
        /^project: missing or malformed/,
      );
      expect(denied(TOOL.getTask, { project: PROJECT, task_gid: hostile })).toMatch(
        /^task_gid: missing or malformed/,
      );
      expect(denied(TOOL.listTasks, { project: PROJECT, section: hostile })).toMatch(/^section:/);
      expect(denied(TOOL.createTask, { project: PROJECT, name: 'n', parent: hostile })).toMatch(
        /^parent:/,
      );
      expect(denied(TOOL.createTask, { project: PROJECT, name: 'n', assignee: hostile })).toMatch(
        /^assignee:/,
      );
    }
    // An email address is never an assignee : the split parses no address.
    expect(
      denied(TOOL.createTask, { project: PROJECT, name: 'n', assignee: 'ana@example.org' }),
    ).toMatch(/^assignee:/);
    expect(denied(TOOL.getTask, { project: PROJECT })).toMatch(/^task_gid:/);
  });

  test('a resource whose ref is not a gid is unusable', () => {
    const odd: Resource = { service: SERVICE_ID, ref: 'not-a-gid', displayName: 'x' };
    expect(denied(TOOL.listProjects, {}, [odd])).toBe(
      'list_projects: no Asana project can be listed',
    );
  });

  test('list_tasks : completed_since, limit and offset have their grammars', () => {
    for (const bad of ['yesterday', '2026-11-01', '2026-11-01T00:00:00', 5]) {
      expect(denied(TOOL.listTasks, { project: PROJECT, completed_since: bad })).toMatch(
        /^completed_since:/,
      );
    }
    expect(denied(TOOL.listTasks, { project: PROJECT, completed_since: 'now' })).toBeNull();
    for (const bad of [0, 101, 2.5, '10']) {
      expect(denied(TOOL.listTasks, { project: PROJECT, limit: bad })).toMatch(/^limit:/);
    }
    for (const bad of ['..', '.', 'a/b', 'a b', 'x?y', '', 'x'.repeat(1025), 3]) {
      expect(denied(TOOL.listTasks, { project: PROJECT, offset: bad })).toMatch(/^offset:/);
    }
  });

  test('search_tasks : text bounded on one line, completed a boolean, a workspace known', () => {
    expect(denied(TOOL.searchTasks, { project: PROJECT })).toMatch(/^text:/);
    expect(denied(TOOL.searchTasks, { project: PROJECT, text: 'a\nb' })).toMatch(/^text:/);
    expect(denied(TOOL.searchTasks, { project: PROJECT, text: 'x'.repeat(501) })).toMatch(/^text:/);
    expect(denied(TOOL.searchTasks, { project: PROJECT, text: 'x', completed: 'yes' })).toMatch(
      /^completed:/,
    );
    expect(denied(TOOL.searchTasks, { project: BARE_PROJECT, text: 'x' }, [bareProject])).toBe(
      `project '${BARE_PROJECT}': its workspace is unknown; refresh the account`,
    );
  });

  test('create_task : a name, a date, never section and parent together', () => {
    expect(denied(TOOL.createTask, { project: PROJECT })).toMatch(/^name:/);
    expect(denied(TOOL.createTask, { project: PROJECT, name: 'a\nb' })).toMatch(/^name:/);
    expect(denied(TOOL.createTask, { project: PROJECT, name: 'n', due_on: '20/11/2026' })).toMatch(
      /^due_on:/,
    );
    expect(denied(TOOL.createTask, { project: PROJECT, name: 'n', notes: 'a\u0000b' })).toMatch(
      /^notes:/,
    );
    expect(
      denied(TOOL.createTask, { project: PROJECT, name: 'n', section: SECTION, parent: TASK }),
    ).toMatch(/^section and parent/);
  });

  test('update_task : at least one change, each in its grammar ; null clears', () => {
    expect(denied(TOOL.updateTask, { project: PROJECT, task_gid: TASK })).toMatch(
      /^nothing to change/,
    );
    expect(denied(TOOL.updateTask, { project: PROJECT, task_gid: TASK, completed: 1 })).toMatch(
      /^completed:/,
    );
    expect(denied(TOOL.updateTask, { project: PROJECT, task_gid: TASK, due_on: 'soon' })).toMatch(
      /^due_on:/,
    );
    expect(denied(TOOL.updateTask, { project: PROJECT, task_gid: TASK, assignee: 'x' })).toMatch(
      /^assignee:/,
    );
    expect(denied(TOOL.updateTask, { project: PROJECT, task_gid: TASK, name: '' })).toMatch(
      /^name:/,
    );
    for (const change of [
      { due_on: null },
      { assignee: null },
      { notes: '' },
      { section: SECTION },
    ]) {
      expect(denied(TOOL.updateTask, { project: PROJECT, task_gid: TASK, ...change })).toBeNull();
    }
  });

  test('add_comment : a text', () => {
    expect(denied(TOOL.addComment, { project: PROJECT, task_gid: TASK })).toMatch(/^text:/);
    expect(denied(TOOL.addComment, { project: PROJECT, task_gid: TASK, text: '' })).toMatch(
      /^text:/,
    );
    expect(
      denied(TOOL.addComment, { project: PROJECT, task_gid: TASK, text: 'line one\nline two' }),
    ).toBeNull();
  });
});
