/**
 * Mandatory suite of the `asana` plugin : the SDK kit (well-formed, no
 * wildcard, catalog coverage, slices on the data model, the identifier
 * proof), the layered deletion, the macro-actions, the identity and the
 * version. No network : `execute` runs against `mockFetch`.
 */
import { describe, expect, test } from 'vitest';

import { catalogPathIssues, parseSlice } from '@vaubaan/plugin-sdk';
import {
  assertCatalogCoverage,
  assertIdentifiersRefused,
  assertLevelsMatchExamples,
  assertSlicesOnDataModel,
  policyFromMacroActions,
  risksTouchedBy,
} from '@vaubaan/plugin-sdk/testing';

import { PAT_FIELD, SERVICE_ID, TOOL } from '../../src/identity.ts';
import { asanaCatalog, asanaPlugin, classifyAsana } from '../../src/index.ts';
import { PROJECT, TASK, TOKEN, project, world } from './fixtures.ts';
import { SAMPLES } from './samples.ts';

describe('asana plugin — structural kit', () => {
  test('every tool classifies to slices the catalog covers, none by the fallback', () => {
    const report = assertCatalogCoverage(asanaPlugin);
    assertSlicesOnDataModel(asanaPlugin, SAMPLES, { resources: [project] });
    expect(catalogPathIssues(asanaPlugin)).toEqual([]);
    const named = asanaCatalog.catalog.risks.filter((r) => !r.fallback).map((r) => r.id);
    expect(report.risksTouched).toEqual(named);
    expect(report.risksTouched).toHaveLength(9);
    expect(report.risksUntouched).toEqual([]);
    expect(report.fallbackHits).toEqual([]);
  });

  test('every permission its examples reach sits at its group’s level : the project list at root', () => {
    assertLevelsMatchExamples(asanaPlugin);
    expect(asanaPlugin.paths.root.word.one).toBe('account');
    const split = asanaCatalog.catalog.risks.find((r) => r.id === 'asana.read-projects-list');
    expect(split?.carries_rights_of).toBe('asana.project-read');
  });

  test('hostile identifiers are refused by classify and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(asanaPlugin, SAMPLES, {
      resources: [project],
      routes: world(),
      context: (fetch, resources) => ({
        credential: { kind: 'api-key', fields: { [PAT_FIELD]: TOKEN }, metadata: {} },
        fetch,
        resources,
      }),
    });
    expect(report.toolsChecked).toBe(asanaPlugin.tools.length);
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.getTask, argument: 'task_gid' });
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.getProject, argument: 'project' });
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.listTasks, argument: 'section' });
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.createTask, argument: 'parent' });
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.deleteTask, argument: 'task_gid' });
  });

  test('the tools are the TOOL table, in order, and the credential is one secret field', () => {
    expect(asanaPlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
    expect(asanaPlugin.credential).toMatchObject({
      kind: 'api-key',
      fields: [{ name: PAT_FIELD, secret: true }],
    });
  });
});

describe('asana catalog — layering and macro-actions', () => {
  const touched = (tool: string, args: Record<string, unknown>) => {
    const out = classifyAsana(tool, args, [project]);
    if ('denied' in out) throw new Error(out.denied);
    return [...new Set(out.slices.flatMap((s) => risksTouchedBy(s, asanaCatalog.indexed)))].sort();
  };

  test('a deletion touches task-update and task-delete ; a change touches task-update alone', () => {
    expect(touched(TOOL.deleteTask, { project: PROJECT, task_gid: TASK })).toEqual([
      'asana.task-delete',
      'asana.task-update',
    ]);
    expect(touched(TOOL.updateTask, { project: PROJECT, task_gid: TASK, completed: true })).toEqual(
      ['asana.task-update'],
    );
  });

  test('rewriting a name or a description touches task-update and task-rewrite, never task-delete', () => {
    for (const change of [
      { name: 'n' },
      { notes: 'd' },
      { notes: '' },
      { name: 'n', due_on: null },
    ]) {
      expect(touched(TOOL.updateTask, { project: PROJECT, task_gid: TASK, ...change })).toEqual([
        'asana.task-rewrite',
        'asana.task-update',
      ]);
    }
    for (const change of [
      { assignee: null },
      { due_on: '2026-12-01' },
      { section: '1300000000000001' },
    ]) {
      expect(touched(TOOL.updateTask, { project: PROJECT, task_gid: TASK, ...change })).toEqual([
        'asana.task-update',
      ]);
    }
    expect(touched(TOOL.deleteTask, { project: PROJECT, task_gid: TASK })).not.toContain(
      'asana.task-rewrite',
    );
  });

  test("task-read carries Asana's search ceiling, 60 calls a minute", () => {
    const entry = asanaCatalog.catalog.risks.find((r) => r.id === 'asana.task-read');
    expect(entry?.infra_limits).toEqual({ calls_per_minute_max: 60 });
    const limited = asanaCatalog.catalog.risks.filter((r) => r.infra_limits !== undefined);
    expect(limited.map((r) => r.id)).toEqual(['asana.task-read']);
  });

  test('a comment, a creation and the reads each touch their own risk', () => {
    expect(touched(TOOL.addComment, { project: PROJECT, task_gid: TASK, text: 'x' })).toEqual([
      'asana.comment-create',
    ]);
    expect(touched(TOOL.createTask, { project: PROJECT, name: 'n' })).toEqual([
      'asana.task-create',
    ]);
    expect(touched(TOOL.listComments, { project: PROJECT, task_gid: TASK })).toEqual([
      'asana.comment-read',
    ]);
    expect(touched(TOOL.getTask, { project: PROJECT, task_gid: TASK })).toEqual([
      'asana.task-read',
    ]);
    expect(touched(TOOL.listSections, { project: PROJECT })).toEqual(['asana.project-read']);
    expect(touched(TOOL.listProjects, {})).toEqual(['asana.read-projects-list']);
    // The fallback is reachable by pattern only.
    expect(risksTouchedBy(parseSlice('asana.project[1].unknown.W'), asanaCatalog.indexed)).toEqual([
      'asana.uncategorized-write',
    ]);
  });

  test('macro-actions : browse-projects at root ; read, work, clean-up at the project ; the fallback in none', () => {
    const actions = asanaCatalog.catalog.macro_actions;
    expect(actions.map((a) => [a.id, a.level])).toEqual([
      ['browse-projects', 'root'],
      ['read', 'project'],
      ['work', 'project'],
      ['clean-up', 'project'],
    ]);
    const ids = actions.flatMap((a) => a.entries.map((e) => e.risk_id));
    expect(ids).not.toContain(`${SERVICE_ID}.uncategorized-write`);
  });

  test('at Careful, reading comments, rewriting and deleting tasks ask first', () => {
    const policy = policyFromMacroActions(asanaPlugin, {
      read: 'careful',
      work: 'careful',
      'clean-up': 'careful',
    });
    const gates = Object.fromEntries(policy.map((line) => [line.risk_id, line.gate]));
    expect(gates).toEqual({
      'asana.project-read': 'auto',
      'asana.task-read': 'auto',
      'asana.comment-read': 'approval',
      'asana.task-create': 'auto',
      'asana.task-update': 'auto',
      'asana.task-rewrite': 'approval',
      'asana.comment-create': 'auto',
      'asana.task-delete': 'approval',
    });
  });

  test('at Trusting, only rewriting and deleting ask first', () => {
    const policy = policyFromMacroActions(asanaPlugin, {
      read: 'trusting',
      work: 'trusting',
      'clean-up': 'trusting',
    });
    const gated = policy.filter((l) => l.gate === 'approval').map((l) => l.risk_id);
    expect(gated.sort()).toEqual(['asana.task-delete', 'asana.task-rewrite']);
    // The search ceiling holds whatever the trust level multiplies.
    expect(policy.find((l) => l.risk_id === 'asana.task-read')?.rate_limit.max).toBeLessThanOrEqual(
      60,
    );
  });

  test('at Autonomous everything runs freely', () => {
    const policy = policyFromMacroActions(asanaPlugin, {
      read: 'autonomous',
      work: 'autonomous',
      'clean-up': 'autonomous',
    });
    expect(policy.every((line) => line.gate === 'auto')).toBe(true);
  });
});
