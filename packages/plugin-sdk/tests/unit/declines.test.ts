/**
 * The kit's check that a refusal of `parts()` tells nothing of the account's other resources
 * (`assertDeclinesNameNothing`; handbook plugin-sdk-6-porting, "What a refusal of parts()
 * says"), on invented plugins: one that names what its resources' metadata carries, one that
 * counts, one that takes the only resource for the one missing, and one that does none of it.
 */
import { describe, expect, it } from 'vitest';

import type { Resource } from '@vaubaan/shared';

import type { PartsOutcome, ResourceType, ServicePlugin } from '../../src/index.ts';
import { assertDeclinesNameNothing, declineIssues } from '../../src/testing/index.ts';

const TYPES: readonly ResourceType[] = [
  { id: 'team', word: { one: 'team', other: 'teams' } },
  { id: 'deploy', word: { one: 'deploy', other: 'deploys' }, parent: 'team' },
];

const TEAM: Resource = { service: 'acme', ref: 'team', displayName: 'Acme', type: 'team' };
/** A deploy whose metadata carries its project, as Railway's environments carry theirs. */
const DEPLOY: Resource = {
  service: 'acme',
  ref: 'd-1',
  displayName: 'web/staging',
  type: 'deploy',
  parent: 'team',
  metadata: { project: { id: 'p-1', name: 'web' } },
};
const PROJECT_ID = 'p-1';

type Parts = (
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
) => PartsOutcome;

function pluginWith(parts: Parts): ServicePlugin {
  return {
    id: 'acme',
    tools: [{ name: 'acme__deploy' }],
    resourceTypes: TYPES,
    parts,
    examples: {
      acme__deploy: [
        { args: { project: PROJECT_ID }, resources: [TEAM, DEPLOY] },
        { args: { project: 'p-unknown' }, resources: [TEAM, DEPLOY], expectDenied: true },
      ],
    },
  } as unknown as ServicePlugin;
}

/** The projects the deploys' metadata names, as a reader of discovery facts finds them. */
const projectsOf = (resources: readonly Resource[]) =>
  resources.flatMap((r) => {
    const project = r.metadata?.project as { id: string; name: string } | undefined;
    return project === undefined ? [] : [project];
  });

const found = (resources: readonly Resource[], id: unknown) =>
  resources.find((r) => (r.metadata?.project as { id?: string } | undefined)?.id === id);

const onDeploy = (deploy: Resource): PartsOutcome => ({
  parts: [{ resource: deploy.ref, type: 'deploy', action: 'acme.deploy' }],
});

describe('assertDeclinesNameNothing', () => {
  it('fails on a plugin that names the projects its resources carry in their metadata', () => {
    const plugin = pluginWith((_tool, args, resources) => {
      const deploy = found(resources, args.project);
      if (deploy !== undefined) return onDeploy(deploy);
      const names = projectsOf(resources).map((p) => `${p.name} (${p.id})`);
      return { declined: `project: not one of ${names.join(', ')}` };
    });
    expect(declineIssues(plugin)).toContain(
      'acme__deploy sample 2: the decline names a resource the call does not name',
    );
    expect(() => assertDeclinesNameNothing(plugin)).toThrow(/reads the account's other resources/);
  });

  it('fails on a plugin that counts them', () => {
    const plugin = pluginWith((_tool, args, resources) => {
      const deploy = found(resources, args.project);
      return deploy !== undefined
        ? onDeploy(deploy)
        : { declined: `project: ${projectsOf(resources).length} projects — name one` };
    });
    expect(declineIssues(plugin)).toContainEqual(
      expect.stringMatching(/^acme__deploy sample 2: the decline depends on the account's other/),
    );
  });

  it('fails on a plugin that declines only when the account holds more', () => {
    const plugin = pluginWith((_tool, args, resources) => {
      const deploys = resources.filter((r) => r.type === 'deploy');
      if (deploys.length > 1) return { declined: 'project: several deploys, name the project' };
      const deploy = found(resources, args.project);
      return deploy !== undefined ? onDeploy(deploy) : { declined: 'project: unknown' };
    });
    expect(declineIssues(plugin)).toContainEqual(
      expect.stringMatching(/^acme__deploy sample 1: the decline depends on .*\(its parts \//),
    );
  });

  it('reports a plugin that does not split, rather than passing it', () => {
    const { parts: _none, ...unsplit } = pluginWith(() => ({ declined: 'x' }));
    expect(declineIssues(unsplit as ServicePlugin)).toEqual([
      'SDK 6: the plugin declares no parts',
    ]);
  });

  it('fails on a plugin that takes the only resource for the one missing', () => {
    const plugin = pluginWith((_tool, args, resources) => {
      const deploys = resources.filter((r) => r.type === 'deploy');
      const deploy = args.project === undefined && deploys.length === 1 ? deploys[0] : undefined;
      const named = deploy ?? found(resources, args.project);
      return named !== undefined ? onDeploy(named) : { declined: 'project: argument missing' };
    });
    expect(declineIssues(plugin)).toContain(
      "acme__deploy sample 1 without project: the account's only resource is taken for the one missing",
    );
  });

  it('passes a plugin that names nothing and takes nothing in place of what is missing', () => {
    const plugin = pluginWith((_tool, args, resources) => {
      if (args.project === undefined) {
        return { declined: 'project: argument missing; name one with project.' };
      }
      const deploy = found(resources, args.project);
      return deploy !== undefined
        ? onDeploy(deploy)
        : { declined: `project: '${String(args.project)}' is not a known project.` };
    });
    expect(declineIssues(plugin)).toEqual([]);
    expect(() => assertDeclinesNameNothing(plugin)).not.toThrow();
  });
});
