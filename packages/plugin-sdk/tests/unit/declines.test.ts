/**
 * The kit's check that a refusal of `parts()` tells nothing of the account's other resources
 * (`assertDeclinesTellNothing`; handbook plugin-sdk-6-porting, "What a refusal of parts()
 * says"), on invented plugins: one that names what its resources' metadata carries, one that
 * counts, one that takes the only resource for the one missing, one that states a fact of a
 * resource or words its refusal after one, one whose samples carry no fact, and one that does
 * none of it.
 */
import { describe, expect, it } from 'vitest';

import type { Resource } from '@vaubaan/shared';

import {
  declinedOf,
  unknownResource,
  type PartsOutcome,
  type ResourceType,
  type ServicePlugin,
} from '../../src/index.ts';
import { assertDeclinesTellNothing, declineIssues } from '../../src/testing/index.ts';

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

describe('assertDeclinesTellNothing', () => {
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
    expect(() => assertDeclinesTellNothing(plugin)).toThrow(
      /tells what the mission does not reach/,
    );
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
        : declinedOf(unknownResource('deploy', String(args.project)));
    });
    expect(declineIssues(plugin)).toEqual([]);
    expect(() => assertDeclinesTellNothing(plugin)).not.toThrow();
  });
});

/** An ad account whose metadata carries its ceiling, as Meta Ads' accounts carry theirs. */
const ADS: Resource = {
  service: 'acme',
  ref: 'act-1',
  displayName: 'Ads',
  type: 'deploy',
  parent: 'team',
  metadata: { ceiling: '50', currency: 'EUR' },
};

function pluginOn(resources: readonly Resource[], parts: Parts): ServicePlugin {
  return {
    id: 'acme',
    tools: [{ name: 'acme__spend' }],
    resourceTypes: TYPES,
    parts,
    examples: {
      acme__spend: [
        { args: { account: 'act-1', amount: 10 }, resources },
        { args: { account: 'act-1', amount: 900 }, resources, expectDenied: true },
      ],
    },
  } as unknown as ServicePlugin;
}

const ceilingOf = (resources: readonly Resource[]) =>
  Number(resources.find((r) => r.ref === 'act-1')?.metadata?.ceiling);

const onAds: PartsOutcome = {
  parts: [{ resource: 'act-1', type: 'deploy', action: 'acme.spend' }],
};

describe('assertDeclinesTellNothing: no fact either', () => {
  it('fails on a plugin that states a fact of a resource in its refusal', () => {
    const plugin = pluginOn([TEAM, ADS], (_tool, args, resources) =>
      Number(args.amount) <= ceilingOf(resources)
        ? onAds
        : { declined: `amount: over the ceiling of ${String(ceilingOf(resources))} EUR` },
    );
    expect(declineIssues(plugin)).toContainEqual(
      expect.stringMatching(/^acme__spend sample 2: the decline states a fact of a resource/),
    );
    expect(() => assertDeclinesTellNothing(plugin)).toThrow(
      /tells what the mission does not reach/,
    );
  });

  it('fails on a plugin whose refusal reads differently as a fact changes', () => {
    const plugin = pluginOn([TEAM, ADS], (_tool, args, resources) => {
      if (Number(args.amount) <= 100) return onAds;
      return { declined: ceilingOf(resources) < 100 ? 'amount: far too high' : 'amount: too high' };
    });
    expect(declineIssues(plugin)).toContainEqual(
      expect.stringMatching(
        /^acme__spend sample 2: the decline depends on the facts of a resource/,
      ),
    );
  });

  it('fails on a plugin none of whose declined samples carries a fact: the check would prove nothing', () => {
    const bare = { ...ADS, metadata: undefined };
    const plugin = pluginOn([TEAM, bare], (_tool, args) =>
      Number(args.amount) <= 100 ? onAds : { declined: 'amount: above what this mission allows' },
    );
    expect(declineIssues(plugin)).toContainEqual(
      expect.stringMatching(/^no declined sample carries a fact, so the check proves nothing/),
    );
  });

  it('passes it once it declares, with a reason, that its resources hold no fact', () => {
    const bare = { ...ADS, metadata: undefined };
    const plugin = pluginOn([TEAM, bare], (_tool, args) =>
      Number(args.amount) <= 100 ? onAds : { declined: 'amount: above what this mission allows' },
    );
    expect(declineIssues(plugin, { noFacts: 'its accounts carry no fact' })).toEqual([]);
    expect(declineIssues(plugin, { noFacts: '  ' })).toContain('declares noFacts without a reason');
  });

  it('fails on an exemption its declined samples belie: they carry facts', () => {
    const plugin = pluginOn([TEAM, ADS], (_tool, args) =>
      Number(args.amount) <= 100 ? onAds : { declined: 'amount: above what this mission allows' },
    );
    expect(declineIssues(plugin)).toEqual([]);
    expect(declineIssues(plugin, { noFacts: 'none' })).toContainEqual(
      expect.stringMatching(/^declares noFacts \("none"\) but 1 declined sample\(s\) carry facts/),
    );
  });
});

describe('assertDeclinesTellNothing: an unknown value through unknownResource', () => {
  /** Declines an account the sample's resources do not hold, in the plugin's own words or not. */
  const declining = (decline: (account: string) => PartsOutcome): ServicePlugin =>
    pluginOn([TEAM, ADS], (_tool, args, resources) =>
      resources.some((r) => r.ref === args.account) ? onAds : decline(String(args.account)),
    );
  const withUnknown = (plugin: ServicePlugin): ServicePlugin => ({
    ...plugin,
    examples: {
      acme__spend: [
        ...(plugin.examples?.['acme__spend'] ?? []).filter((s) => s.expectDenied !== true),
        { args: { account: 'act-404', amount: 10 }, resources: [TEAM, ADS], expectDenied: true },
      ],
    },
  });

  it('fails on a plugin that says a value is not a known resource in its own words', () => {
    const plugin = withUnknown(
      declining((account) => ({ declined: `account: '${account}' is not a known ad account` })),
    );
    expect(declineIssues(plugin)).toContainEqual(
      expect.stringMatching(
        /^acme__spend sample 2: the decline says a value is not a known resource without unknownResource/,
      ),
    );
  });

  it("fails on one that says it is not the account's own in its own words", () => {
    const plugin = withUnknown(
      declining((account) => ({ declined: `'${account}' is not the ad account of this team` })),
    );
    expect(declineIssues(plugin)).toContainEqual(expect.stringMatching(/without unknownResource/));
  });

  it('passes one that says it with unknownResource, which carries the type and the value', () => {
    const plugin = withUnknown(
      declining((account) => declinedOf(unknownResource('deploy', account))),
    );
    expect(declineIssues(plugin)).toEqual([]);
    expect(declinedOf(unknownResource('deploy', 'act-404'))).toEqual({
      declined: "'act-404' is not a known deploy",
      unknown: { type: 'deploy', ref: 'act-404' },
    });
  });
});
