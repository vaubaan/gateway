/**
 * Structural test (ADR plugin-contract-and-credential-spec): the part of the
 * plugin contract that reads the same for every plugin, held once over every
 * plugin of the repository instead of copied into each plugin's tests.
 *
 * One test per rule; each collects the plugins that break it and expects
 * none. What a plugin's own tests keep is what is specific to it: its tool
 * table, its credential, its resource types and actions, the replay of its use
 * cases on its demo data (`plugin-use-cases.test.ts` holds that each does).
 *
 * `definePlugin` already refuses, at import, a definition whose SDK 6
 * declaration is unsound (one root, one parent per other type, each action on
 * one declared type: `sdk6Issues`): the first rule — every package imports and
 * exports its plugin — is what makes those checks run for every plugin.
 * The version against `package.json` is `plugin-versions.test.ts`.
 */
import { isRecord, toolPrefixFor } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';
import { PLUGIN_FOLDERS, serviceIdOf } from './plugin-sources';

/** Every plugin package of the repository; the template is held by its own tests. */
const FOLDERS = PLUGIN_FOLDERS.filter((folder) => folder !== '_template');

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const looksLikePlugin = (value: unknown): boolean =>
  isRecord(value) && typeof value.id === 'string' && Array.isArray(value.tools);

describe('the plugin contract, held for every plugin of the repository', () => {
  it('finds every plugin, each in its own folder', () => {
    expect(REPOSITORY_PLUGINS.length).toBeGreaterThan(0);
    expect(FOLDERS.map(serviceIdOf).sort()).toEqual(REPOSITORY_PLUGINS.map((p) => p.id).sort());
  });

  it('every package imports, and its plugin is the default export and the only plugin it exports', async () => {
    const offenders: string[] = [];
    for (const folder of FOLDERS) {
      const id = serviceIdOf(folder);
      let module: Record<string, unknown>;
      try {
        module = (await import(`@vaubaan/plugin-${id}`)) as Record<string, unknown>;
      } catch (error) {
        offenders.push(`${id}: does not import: ${messageOf(error)}`);
        continue;
      }
      const plugin = REPOSITORY_PLUGINS.find((p) => p.id === id);
      if (module.default !== plugin) offenders.push(`${id}: the default export is not the plugin`);
      for (const [name, value] of Object.entries(module)) {
        if (name !== 'default' && looksLikePlugin(value) && value !== module.default) {
          offenders.push(`${id}: exports '${name}', a plugin that is not its default export`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('tool names are derived from the service id, once, and each has a title', () => {
    const offenders = REPOSITORY_PLUGINS.flatMap((plugin) => {
      const prefix = toolPrefixFor(plugin.id);
      const names = plugin.tools.map((tool) => tool.name);
      const titled = Object.keys(plugin.toolTitles ?? {});
      return [
        ...names.filter((name) => !name.startsWith(prefix)).map((name) => `${name}: no prefix`),
        ...names.filter((name, i) => names.indexOf(name) !== i).map((name) => `${name}: twice`),
        ...names.filter((name) => !titled.includes(name)).map((name) => `${name}: no title`),
      ].map((issue) => `${plugin.id}: ${issue}`);
    });
    expect(offenders).toEqual([]);
  });
});
