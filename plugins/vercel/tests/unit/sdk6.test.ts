/**
 * The `vercel` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the team is the root, its projects under it, each project's environments under it (risk
 * model §2.3); the use cases replayed on the demo data under the default limits. A wrong
 * split is a security hole (risk model §7): the cases below are the ones a review asks for.
 */
import { describe, expect, it } from 'vitest';

import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';
import {
  assertFieldsDescribeResources,
  assertDeclinesNameNothing,
  assertPartsCoverage,
  assertPortingTable,
  assertQualifiers,
  assertUseCases,
  demoResources,
} from '@vaubaan/plugin-sdk/testing';

import vercelDemo from '../../src/demo.ts';
import vercelPlugin, { ACTION, PROJECT_ID_MISSING, partsOfVercel, TOOL } from '../../src/index.ts';

const resources = demoResources(vercelPlugin, vercelDemo);
const web = { projectId: 'prj_web' };
const parts = (tool: string, args: Record<string, unknown>) => partsOfVercel(tool, args, resources);
const env = (name: string, action: string) => ({
  type: 'environment',
  resource: `prj_web:${name}`,
  action,
});
const project = (action: string) => ({ type: 'project', resource: 'prj_web', action });

describe('vercel in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() =>
      assertPortingTable(new URL('../../', import.meta.url), vercelPlugin),
    ).not.toThrow();
  });

  it('converts each 5.x qualifier to the label of its environment, never to the project', () => {
    const conversion = assertQualifiers(new URL('../../', import.meta.url), vercelPlugin);
    expect(conversion?.qualifiers.map((q) => [q.qualifier, q.label])).toEqual([
      ['prod', 'production'],
      ['preview', 'preview'],
      ['development', 'development'],
    ]);
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(vercelPlugin)).not.toThrow();
    expect(() => assertDeclinesNameNothing(vercelPlugin)).not.toThrow();
  });

  it('gives each resource one value of each of its fields: no field should be a type', () => {
    assertFieldsDescribeResources(vercelPlugin, vercelDemo);
  });

  it('replays its use cases on its demo data, under its default limits', () => {
    const volumes = assertUseCases(vercelPlugin, vercelDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day times its row's headroom, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('deploys on production: the tool takes no target', () => {
    expect(parts(TOOL.deployToVercel, web)).toEqual({
      parts: [env('production', ACTION.deploy)],
    });
  });

  it('writes a variable on each environment of its target, all three and the fan-out when absent', () => {
    expect(parts(TOOL.upsertEnvVar, { ...web, key: 'K', value: 'v', target: ['preview'] })).toEqual(
      { parts: [env('preview', ACTION.envVarWrite)] },
    );
    expect(parts(TOOL.upsertEnvVar, { ...web, key: 'K', value: 'v' })).toEqual({
      parts: [
        env('production', ACTION.envVarWrite),
        env('preview', ACTION.envVarWrite),
        env('development', ACTION.envVarWrite),
        project(ACTION.envVarFanOut),
      ],
    });
  });

  it('deletes a variable on every environment whatever the hint', () => {
    const outcome = parts(TOOL.deleteEnvVar, { ...web, id: 'env_1', target: ['preview'] });
    expect('parts' in outcome && outcome.parts.map((p) => p.resource)).toEqual([
      'prj_web:production',
      'prj_web:preview',
      'prj_web:development',
      'prj_web',
    ]);
  });

  it('reads on the project when the call names no environment, with its baseline read', () => {
    expect(parts(TOOL.getRuntimeLogs, { ...web, environment: 'production' })).toEqual({
      parts: [project(ACTION.readDeployment), project(ACTION.readProject)],
    });
    expect(parts(TOOL.listEnvVars, { ...web, decrypt: true })).toEqual({
      parts: [
        project(ACTION.readEnvVar),
        project(ACTION.readEnvVarPlaintext),
        project(ACTION.readProject),
      ],
    });
  });

  it('puts the team tools on the root, and declines them when the root is unknown', () => {
    expect(parts(TOOL.listProjects, {})).toEqual({
      parts: [{ type: 'team', resource: 'team_nordwind', action: ACTION.readAccount }],
    });
    const noRoot = resources.filter((r) => r.type !== 'team');
    expect(partsOfVercel(TOOL.listTeams, {}, noRoot)).toEqual({ declined: ROOT_UNKNOWN });
  });

  it('names one project of two only when the call names it, and never counts them', () => {
    expect(parts(TOOL.getProject, {})).toEqual({ declined: PROJECT_ID_MISSING });
    expect(parts(TOOL.getProject, { projectId: 'docs' })).toEqual({
      parts: [{ type: 'project', resource: 'prj_docs', action: ACTION.readProject }],
    });
  });
});
