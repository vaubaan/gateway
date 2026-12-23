/**
 * The `vercel` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the team is the root, its projects under it, each project's environments under it (risk
 * model §2.3); the use cases replayed on the demo data under the default limits. A wrong
 * split is a security hole (risk model §7): the cases below are the ones a review asks for.
 */
import { describe, expect, it } from 'vitest';

import { ROOT_UNKNOWN, type PartsOutcome, type Resource } from '@vaubaan/plugin-sdk';
import {
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertPartsCoverage,
  assertUseCases,
  demoResources,
  executeContextOf,
  mockFetch,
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
/** What execute answers on `on`, with a fetch that fails the test on any request. */
const executeRefusal = async (
  tool: string,
  args: Record<string, unknown>,
  on: readonly Resource[],
) => {
  const fetch = mockFetch([]);
  const ctx = executeContextOf(vercelPlugin, {
    credential: {
      kind: 'api-key',
      fields: { token: 'vcp_secret', team_id: 'team_abc' },
      metadata: {},
    },
    fetch,
    resources: on,
  });
  const result = await vercelPlugin.execute(ctx, tool, args);
  expect(fetch.calls).toHaveLength(0);
  expect(result.isError).toBe(true);
  return (result.content[0] as { text: string }).text;
};
const project = (action: string) => ({ type: 'project', resource: 'prj_web', action });

describe('vercel in SDK 6', () => {
  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(vercelPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(vercelPlugin)).not.toThrow();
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

  it('splits a variable written with an empty target on every environment, with the fan-out, as when absent', () => {
    expect(parts(TOOL.upsertEnvVar, { ...web, key: 'K', value: 'v', target: [] })).toEqual({
      parts: [
        env('production', ACTION.envVarWrite),
        env('preview', ACTION.envVarWrite),
        env('development', ACTION.envVarWrite),
        project(ACTION.envVarFanOut),
      ],
    });
  });

  it.each([
    [['preview', 'Production']],
    [['preview', 'prod']],
    [['nope']],
    [['preview', 42]],
    [['preview', null]],
    [[['production']]],
    ['preview'],
    [null],
    [{ 0: 'preview' }],
    [true],
  ])(
    'declines a variable written with the unreadable target %j, never split on its readable part',
    (target) => {
      expect(parts(TOOL.upsertEnvVar, { ...web, key: 'K', value: 'v', target })).toEqual({
        declined:
          "target: expected an array of 'production', 'preview' or 'development' (omit it for all three)",
      });
    },
  );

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

  it('declines a name two projects of the account share exactly as a name no project bears, in parts and in execute', async () => {
    const docs = resources.find((r) => r.ref === 'prj_docs')!;
    // A project of the same name in another team, in the mission or not.
    const twin: Resource = { ...docs, ref: 'prj_docs_twin' };
    const account = [...resources, twin];
    const shared = partsOfVercel(TOOL.getProject, { projectId: 'docs' }, account);
    const unknown = partsOfVercel(TOOL.getProject, { projectId: 'blog' }, account);
    expect(shared).toEqual({
      declined: "'docs' is not a known project",
      unknown: { type: 'project', ref: 'docs' },
    });
    // Word for word the decline of a name no project bears, the value given aside.
    expect('declined' in shared && shared.declined.replace('docs', 'blog')).toBe(
      'declined' in unknown && unknown.declined,
    );
    const sharedText = await executeRefusal(TOOL.getProject, { projectId: 'docs' }, account);
    const unknownText = await executeRefusal(TOOL.getProject, { projectId: 'blog' }, account);
    expect(sharedText.replace('docs', 'blog')).toBe(unknownText);
    expect(sharedText).toMatch(/'docs' is not a known project$/);
    expect(sharedText).not.toMatch(/more than one|by its id/);
  });

  it('splits a name no other project bears, declines it once a twin appears, and splits the project by its ref', () => {
    const docs = resources.find((r) => r.ref === 'prj_docs')!;
    const twin: Resource = { ...docs, ref: 'prj_docs_twin' };
    const onDocs = {
      parts: [{ type: 'project', resource: 'prj_docs', action: ACTION.readProject }],
    };
    expect(parts(TOOL.getProject, { projectId: 'docs' })).toEqual(onDocs);
    expect(
      partsOfVercel(TOOL.getProject, { projectId: 'docs' }, [...resources, twin]),
    ).toMatchObject({ declined: "'docs' is not a known project" });
    expect(partsOfVercel(TOOL.getProject, { projectId: 'prj_docs' }, [...resources, twin])).toEqual(
      onDocs,
    );
  });
});

// SDK `unknownResource`: `value` is the agent's value as given. A project named by its name
// splits as named by its id, and a decline cites the name, never the id it resolved to (the
// defect Supabase's branch tools had, Lot 7, 2026-12-23): over every sample naming a project,
// with each project of the account in its place.
describe('vercel in SDK 6: a project named by its name', () => {
  /** The outcome by id, as the same call by name reads: the name wherever the id was cited. */
  const citingName = (outcome: PartsOutcome, ref: string, name: string): PartsOutcome =>
    !('declined' in outcome)
      ? outcome
      : {
          declined: outcome.declined.split(`'${ref}'`).join(`'${name}'`),
          ...(outcome.unknown === undefined
            ? {}
            : {
                unknown:
                  outcome.unknown.ref === ref ? { ...outcome.unknown, ref: name } : outcome.unknown,
              }),
        };

  it('splits and declines as by its id, a decline citing the name given, never the id', () => {
    let calls = 0;
    for (const [tool, samples] of Object.entries(vercelPlugin.examples ?? {})) {
      for (const sample of samples) {
        const on = sample.resources ?? [];
        const named = on.filter((r) => r.type === 'project' && r.displayName !== r.ref);
        if (!named.some((r) => r.ref === sample.args.projectId)) continue;
        for (const { ref, displayName: name } of named) {
          const byRef = partsOfVercel(tool, { ...sample.args, projectId: ref }, on);
          const byName = partsOfVercel(tool, { ...sample.args, projectId: name }, on);
          expect(byName, `${tool} by '${name}'`).toEqual(citingName(byRef, ref, name));
          calls += 1;
        }
      }
    }
    expect(calls).toBeGreaterThan(0);
  });
});
