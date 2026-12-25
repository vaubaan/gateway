/**
 * A call by a resource's name reads only what the mission reaches (SDK 6.1; P923, threat model
 * A51): `resourceByName` looks among the resources `PartsAccount.reached` names, and the kit's
 * `assertNamesStayInMission` fails a plugin whose split or refusal changes once the account holds
 * resources of the same name outside the mission. On invented plugins: one that resolves names
 * among every resource given (the defect), one that declines a shared name as an unknown one, and
 * one that resolves through `resourceByName`.
 */
import { describe, expect, it } from 'vitest';

import type { Resource } from '@vaubaan/shared';

import {
  declinedOf,
  GIVEN_NAME_MAX,
  givenName,
  resourceByName,
  unknownResource,
  type PartsAccount,
  type PartsOutcome,
  type ResourceType,
  type ServicePlugin,
} from '../../src/index.ts';
import { assertNamesStayInMission, nameIssues } from '../../src/testing/index.ts';

const TYPES: readonly ResourceType[] = [
  { id: 'team', word: { one: 'team', other: 'teams' } },
  { id: 'project', word: { one: 'project', other: 'projects' }, parent: 'team' },
];

const TEAM: Resource = { service: 'acme', ref: 'team', displayName: 'Acme', type: 'team' };
const WEB: Resource = {
  service: 'acme',
  ref: 'p-1',
  displayName: 'web',
  type: 'project',
  parent: 'team',
};
const named = { type: 'project', argument: 'project', value: 'web' };

type Parts = (
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
  account?: PartsAccount,
) => PartsOutcome;

function pluginWith(parts: Parts): ServicePlugin {
  return {
    id: 'acme',
    tools: [{ name: 'acme__read' }],
    resourceTypes: TYPES,
    parts,
    examples: {
      acme__read: [
        { args: { project: 'web' }, resources: [TEAM, WEB] },
        { args: { project: 'p-1' }, resources: [TEAM, WEB] },
        { args: { project: 'blog' }, resources: [TEAM, WEB], expectDenied: true },
      ],
    },
  } as unknown as ServicePlugin;
}

const onProject = (resource: Resource): PartsOutcome => ({
  parts: [{ type: 'project', resource: resource.ref, action: 'acme.read' }],
});

/** By ref among every resource, then by name as `byName` finds it. */
const resolving =
  (
    byName: (
      own: readonly Resource[],
      value: string,
      account?: PartsAccount,
    ) => Resource | { denied: string } | undefined,
  ): Parts =>
  (_tool, args, resources, account) => {
    const own = resources.filter((r) => r.type === 'project');
    const value = String(args.project);
    const byRef = own.find((r) => r.ref === value);
    if (byRef !== undefined) return onProject(byRef);
    const found = byName(own, value, account);
    if (found === undefined) return declinedOf(unknownResource('project', value));
    return 'denied' in found ? declinedOf(found) : onProject(found);
  };

describe('givenName', () => {
  it('reads printable text up to its bound as a name, nothing else', () => {
    for (const value of ['Lumen / app', 'my.site', '..', 'x'.repeat(GIVEN_NAME_MAX)]) {
      expect(givenName(value), value).toBe(value);
    }
    for (const value of ['', 'x\ny', 'a\u0000b', 'x'.repeat(GIVEN_NAME_MAX + 1), 42, null]) {
      expect(givenName(value), String(value)).toBe(null);
    }
  });
});

describe('resourceByName', () => {
  const twin: Resource = { ...WEB, ref: 'p-2' };
  const other: Resource = { ...WEB, ref: 'p-3' };

  it('finds the one resource the mission reaches by that name, whatever bears it outside', () => {
    const account = { fields: {}, reached: ['p-1'] };
    expect(resourceByName([WEB, twin, other], account, (r) => r.displayName === 'web', named)).toBe(
      WEB,
    );
  });

  it('when no reached resource bears it: the one outside that does, else none', () => {
    const account = { fields: {}, reached: ['p-9'] };
    const bearing = (r: Resource) => r.displayName === 'web';
    expect(resourceByName([WEB], account, bearing, named)).toBe(WEB);
    for (const outside of [[], [WEB, twin]]) {
      expect(resourceByName(outside, account, bearing, named)).toBe(undefined);
    }
  });

  it("declines a name several reached resources share, naming the mission's refs alone", () => {
    const account = { fields: {}, reached: ['p-2', 'p-1'] };
    expect(
      resourceByName([WEB, twin, other], account, (r) => r.displayName === 'web', named),
    ).toEqual({
      denied:
        "project: 'web' is the name of several projects of this mission (p-1, p-2); name one with project by its ref.",
    });
  });

  it('takes every resource given as reached when the host names none (execute, tests)', () => {
    expect(resourceByName([WEB], undefined, (r) => r.displayName === 'web', named)).toBe(WEB);
    const shared = resourceByName([WEB, twin], undefined, (r) => r.displayName === 'web', named);
    expect(shared !== undefined && 'denied' in shared && shared.denied).toContain('(p-1, p-2)');
  });
});

describe('assertNamesStayInMission', () => {
  it('fails on a plugin that resolves a name among every resource of the account', () => {
    const plugin = pluginWith(
      resolving((own, value) => {
        const found = own.filter((r) => r.displayName === value);
        return found.length === 1 ? found[0] : undefined;
      }),
    );
    expect(nameIssues(plugin)).toContainEqual(
      expect.stringMatching(
        /^acme__read sample 1: a resource of the same name outside the mission changes the split/,
      ),
    );
    expect(() => assertNamesStayInMission(plugin)).toThrow(/reads what the mission does not reach/);
  });

  it('fails on a plugin that names the refs of every resource sharing the name', () => {
    const plugin = pluginWith(
      resolving((own, value) => {
        const found = own.filter((r) => r.displayName === value);
        if (found.length <= 1) return found[0];
        return { denied: `several: ${found.map((r) => r.ref).join(', ')}` };
      }),
    );
    expect(nameIssues(plugin)).toContainEqual(
      expect.stringMatching(
        /^acme__read sample 1: a resource of the same name outside the mission changes the split/,
      ),
    );
  });

  it('fails on a plugin whose refusal of a value no resource bears changes once one outside bears it', () => {
    const plugin = pluginWith(
      resolving((own, value) => {
        const found = own.filter((r) => r.displayName === value);
        if (found.length === 1) return found[0];
        return found.length > 1 ? { denied: 'project: several bear that name' } : undefined;
      }),
    );
    expect(nameIssues(plugin)).toContainEqual(
      expect.stringMatching(
        /^acme__read sample 3: two resources outside the mission bearing the value change its refusal/,
      ),
    );
  });

  it('passes a plugin that fails closed with a part on every project the account lists', () => {
    const plugin = pluginWith((_tool, _args, resources) => ({
      parts: resources
        .filter((r) => r.type === 'project')
        .map((r) => ({ type: 'project', resource: r.ref, action: 'acme.read' })),
    }));
    expect(nameIssues(plugin)).toEqual([]);
  });

  it('passes a plugin that resolves names through resourceByName', () => {
    const plugin = pluginWith(
      resolving((own, value, account) =>
        resourceByName(own, account, (r) => r.displayName === value, { ...named, value }),
      ),
    );
    expect(nameIssues(plugin)).toEqual([]);
    expect(() => assertNamesStayInMission(plugin)).not.toThrow();
  });
});
