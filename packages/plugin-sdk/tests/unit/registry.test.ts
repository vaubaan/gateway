import { describe, expect, test } from 'vitest';

import {
  PluginRegistry,
  PluginRegistryError,
  createRegistry,
  serviceIconOf,
} from '../../src/registry.ts';
import type { GitRemoteCapability } from '../../src/git/remote.ts';
import type { ServicePlugin } from '../../src/plugin.ts';
import { acmePlugin, acmeTools } from '../fixtures/acme/acme-plugin.ts';

/** A second valid plugin, derived from acme with another id. */
function cloneAs(id: string, overrides: Partial<ServicePlugin> = {}): ServicePlugin {
  const prefix = `${id.replaceAll('-', '_')}__`;
  const action = (s: string) => s.replace(/^acme\./, `${id}.`);
  const tool = (s: string) => s.replace('acme__', prefix);
  return {
    ...acmePlugin,
    id,
    displayName: id.toUpperCase(),
    tools: acmeTools.map((t) => ({ ...t, name: tool(t.name) })),
    actions: acmePlugin.actions.map((a) => ({
      ...a,
      id: action(a.id),
      ...(a.replacedBy ? { replacedBy: action(a.replacedBy) } : {}),
    })),
    toolActions: Object.fromEntries(
      Object.entries(acmePlugin.toolActions).map(([t, ids]) => [tool(t), ids.map(action)]),
    ),
    parts(name, args, resources, account) {
      const outcome = acmePlugin.parts(name.replace(prefix, 'acme__'), args, resources, account);
      return 'parts' in outcome
        ? { parts: outcome.parts.map((part) => ({ ...part, action: action(part.action) })) }
        : outcome;
    },
    ...overrides,
  };
}

const beta = cloneAs('beta-cloud');

describe('PluginRegistry — derivations', () => {
  const registry = createRegistry([acmePlugin, beta]);

  test('ids in registration order, size, has/get/require', () => {
    expect(registry.ids).toEqual(['acme', 'beta-cloud']);
    expect(registry.size).toBe(2);
    expect(registry.has('acme')).toBe(true);
    expect(registry.get('nope')).toBeUndefined();
    expect(registry.require('beta-cloud').plugin.displayName).toBe('BETA-CLOUD');
    expect(() => registry.require('nope')).toThrow(
      /Unknown service 'nope' \(known: acme, beta-cloud\)/,
    );
  });

  test('serviceForTool: exact name, prefix rule for unlisted tools, null otherwise', () => {
    expect(registry.serviceForTool('acme__list_things')?.plugin.id).toBe('acme');
    expect(registry.serviceForTool('beta_cloud__update_thing')?.plugin.id).toBe('beta-cloud');
    expect(registry.serviceForTool('beta_cloud__not_declared')?.plugin.id).toBe('beta-cloud');
    expect(registry.serviceForTool('gamma__x')).toBeNull();
    expect(registry.serviceForTool('no_separator')).toBeNull();
  });

  test('toolDeclarations concatenates every plugin', () => {
    expect(registry.toolDeclarations().map((t) => t.name)).toEqual([
      'acme__list_things',
      'acme__update_thing',
      'beta_cloud__list_things',
      'beta_cloud__update_thing',
    ]);
  });

  test('labels for the UI', () => {
    expect(registry.labels()).toEqual([
      {
        id: 'acme',
        displayName: 'Acme',
        version: '1.2.3',
        description: 'Fixture service.',
        icon: null,
        summary: null,
      },
      {
        id: 'beta-cloud',
        displayName: 'BETA-CLOUD',
        version: '1.2.3',
        description: 'Fixture service.',
        icon: null,
        summary: null,
      },
    ]);
  });

  test('labels carry the summary of the service reference when the plugin has one', () => {
    const withSummary = new PluginRegistry([
      { ...acmePlugin, summary: 'One account is one Acme account.' },
    ]);
    expect(withSummary.labels()[0]?.summary).toBe('One account is one Acme account.');
  });

  test('labels carry the icon of the service when the plugin declares one, with its colour', () => {
    const withIcon = new PluginRegistry([{ ...acmePlugin, icon: 'M12 2 22 22H2Z' }]);
    expect(withIcon.labels()[0]?.icon).toEqual({ path: 'M12 2 22 22H2Z', color: null });
    const coloured = new PluginRegistry([
      { ...acmePlugin, icon: 'M12 2 22 22H2Z', iconColor: '#635BFF' },
    ]);
    expect(coloured.labels()[0]?.icon).toEqual({ path: 'M12 2 22 22H2Z', color: '#635BFF' });
    // A colour without an icon draws nothing: no mark.
    expect(serviceIconOf({ iconColor: '#635BFF' })).toBeNull();
  });

  test('idEnum is a non-empty tuple', () => {
    expect(registry.idEnum()).toEqual(['acme', 'beta-cloud']);
    expect(() => new PluginRegistry([]).idEnum()).toThrow(/empty/);
  });

  test('registered plugin exposes its prefix and tool names', () => {
    const r = registry.require('beta-cloud');
    expect(r.toolPrefix).toBe('beta_cloud__');
    expect([...r.toolNames]).toEqual(['beta_cloud__list_things', 'beta_cloud__update_thing']);
  });

  test('brokerProviderOf / brokerProviders: the OAuth brokers the plugins need', () => {
    const brokered = (id: string) =>
      cloneAs(id, {
        credential: {
          kind: 'oauth2',
          broker: { provider: 'google' },
          scopes: ['all'],
          scopeUses: [
            { name: 'all', access: 'read-write', tools: [...cloneAs(id).tools.map((t) => t.name)] },
          ],
        },
      });
    const withBrokers = createRegistry([acmePlugin, brokered('gamma'), brokered('delta')]);
    expect(withBrokers.brokerProviderOf('acme')).toBeNull();
    expect(withBrokers.brokerProviderOf('gamma')).toBe('google');
    expect(withBrokers.brokerProviders()).toEqual(['google']);
    expect(registry.brokerProviders()).toEqual([]);
  });

  test('gitRemoteOf / gitRemotes: any number of plugins declare a git remote, each reached by its own id', () => {
    const remoteOf = (id: string): GitRemoteCapability => ({
      fetchTool: `${id}__git_fetch`,
      pushTool: `${id}__git_push`,
      pushRisk: `${id}.thing-write`,
      repositoryOf: (path) => path,
      upstream: () => Promise.reject(new Error('not called')),
      review: () => Promise.reject(new Error('not called')),
    });
    const withRemote = (id: string): ServicePlugin => {
      const plugin = cloneAs(id);
      return {
        ...plugin,
        gitRemote: remoteOf(id),
        toolActions: {
          ...plugin.toolActions,
          [`${id}__git_fetch`]: [`${id}.read-things`],
          [`${id}__git_push`]: [`${id}.thing-write`],
        },
      };
    };
    const withRemotes = createRegistry([withRemote('gamma'), acmePlugin, withRemote('delta')]);
    expect(withRemotes.gitRemotes().map((r) => r.plugin.id)).toEqual(['gamma', 'delta']);
    expect(withRemotes.gitRemoteOf('delta')?.plugin.gitRemote?.pushTool).toBe('delta__git_push');
    expect(withRemotes.gitRemoteOf('acme')).toBeNull();
    expect(withRemotes.gitRemoteOf('nope')).toBeNull();
    expect(registry.gitRemotes()).toEqual([]);
  });
});

describe('PluginRegistry — conflicts', () => {
  test('the same id twice', () => {
    expect(() => createRegistry([acmePlugin, acmePlugin])).toThrow(PluginRegistryError);
    expect(() => createRegistry([acmePlugin, acmePlugin])).toThrow(/registered twice/);
  });

  test('a tool outside the plugin prefix is rejected before any cross-plugin check', () => {
    const legal = cloneAs('thief');
    const stolen: ServicePlugin = {
      ...legal,
      tools: [...legal.tools, { ...acmeTools[0]!, name: 'acme__list_things' }],
    };
    expect(() => createRegistry([acmePlugin, stolen])).toThrow(
      /plugin 'thief': tools\[2\]\.name 'acme__list_things' must start with 'thief__'/,
    );
  });

  test('an ill-formed plugin is reported with its id', () => {
    const broken = cloneAs('broken', { version: 'latest' });
    expect(() => createRegistry([broken])).toThrow(/plugin 'broken': version: expected semver/);
  });

  test('a build still carrying a 5.x member is refused by name, at start and when added', () => {
    // A built plugin is a plain object: the host's own check refuses it, whatever its SDK copy said.
    const built = { ...cloneAs('stale'), classify: () => ({ denied: 'SDK 5' }) } as ServicePlugin;
    expect(() => createRegistry([built])).toThrow(
      "plugin 'stale': classify: removed in SDK 6, use parts",
    );
    const registry = createRegistry([acmePlugin]);
    expect(() => registry.register(built)).toThrow(
      "plugin 'stale': classify: removed in SDK 6, use parts",
    );
    expect(() =>
      registry.replace({
        ...acmePlugin,
        version: '9.9.9',
        resourceCreatingTools: [],
      } as ServicePlugin),
    ).toThrow("plugin 'acme': resourceCreatingTools: removed in SDK 6, use creatingTools");
    expect(registry.ids).toEqual(['acme']);
    expect(registry.get('acme')?.plugin).toBe(acmePlugin);
  });
});

describe('PluginRegistry — replace (a version swapped while the instance runs)', () => {
  test('swaps the entry in place: the new version serves its tools, the order stays', () => {
    const registry = createRegistry([acmePlugin, beta]);
    const dropped = acmePlugin.tools[0]!.name;
    // The new version drops a tool, and deprecates the action only that tool carried.
    const newer: ServicePlugin = {
      ...acmePlugin,
      version: '9.9.9',
      tools: acmePlugin.tools.slice(1),
      toolActions: { acme__update_thing: ['acme.thing-write'] },
      actions: acmePlugin.actions.map((a) =>
        a.id === 'acme.read-things' ? { ...a, deprecated: true } : a,
      ),
    };
    const registered = registry.replace(newer);
    expect(registered.plugin.version).toBe('9.9.9');
    expect(registry.get('acme')?.plugin).toBe(newer);
    expect(registry.ids).toEqual(['acme', 'beta-cloud']);
    expect(registry.serviceForTool(acmePlugin.tools[1]!.name)?.plugin).toBe(newer);
    // A tool the new version no longer declares falls to the prefix rule, on the new version.
    expect(registry.serviceForTool(dropped)?.plugin).toBe(newer);
  });

  test('an ill-formed version is refused and the registry stays as it was', () => {
    const registry = createRegistry([acmePlugin]);
    expect(() => registry.replace({ ...acmePlugin, version: 'latest' })).toThrow(
      PluginRegistryError,
    );
    expect(registry.get('acme')?.plugin).toBe(acmePlugin);
    expect(registry.serviceForTool('acme__list_things')?.plugin).toBe(acmePlugin);
  });

  test('replacing an id the registry does not hold is refused', () => {
    const registry = createRegistry([acmePlugin]);
    expect(() => registry.replace(beta)).toThrow(/not registered/);
    expect(registry.ids).toEqual(['acme']);
  });
});
