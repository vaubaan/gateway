/**
 * Structural test (ADR plugin-contract-and-credential-spec): the part of the
 * plugin contract that reads the same for every plugin, held once over every
 * plugin of the repository instead of copied into each plugin's tests.
 *
 * One test per rule; each collects the plugins that break it and expects
 * none. What a plugin's own tests keep is what is specific to it: its tool
 * table, its credential, its data model's entities, its risks, the coverage
 * and identifier proofs of the SDK kit on its samples.
 *
 * `definePlugin` already refuses, at import, a definition whose data model or
 * catalog is unsound (`pluginIssues`): the first rule — every package imports
 * and exports its plugin — is what makes those checks run for every plugin.
 * The version against `package.json` is `plugin-versions.test.ts`.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import {
  catalogPathNextTo,
  isRecord,
  loadCatalogFile,
  parseSlice,
  serializeSlice,
  toolPrefixFor,
  validateDataModel,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';
import { assertNoWildcard, assertPluginWellFormed } from '@vaubaan/plugin-sdk/testing';
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';
import { PLUGIN_FOLDERS, PLUGINS, serviceIdOf } from './plugin-sources';

/** Every plugin package of the repository; the template is held by its own tests. */
const FOLDERS = PLUGIN_FOLDERS.filter((folder) => folder !== '_template');

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The plugin folder of a plugin: the folder whose package is `@vaubaan/plugin-<id>`. */
function folderOf(plugin: ServicePlugin): string {
  const folder = FOLDERS.find((name) => serviceIdOf(name) === plugin.id);
  if (folder === undefined) throw new Error(`no folder under plugins/ holds '${plugin.id}'`);
  return folder;
}

const looksLikePlugin = (value: unknown): boolean =>
  isRecord(value) && typeof value.id === 'string' && typeof value.classify === 'function';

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

  it('well-formed, no wildcard', () => {
    const offenders = REPOSITORY_PLUGINS.flatMap((plugin) => {
      try {
        assertPluginWellFormed(plugin);
        assertNoWildcard(plugin);
        return [];
      } catch (error) {
        return [`${plugin.id}: ${messageOf(error)}`];
      }
    });
    expect(offenders).toEqual([]);
  });

  it('every entity.parent references an existing entity in the same plane', () => {
    const offenders = REPOSITORY_PLUGINS.flatMap((plugin) =>
      validateDataModel(plugin.dataModel).map((issue) => `${plugin.id}: ${issue}`),
    );
    expect(offenders).toEqual([]);
  });

  /** Whether a plugin declares the SDK 6 contract: any of its members (as definePlugin reads it). */
  const declaresSdk6 = (plugin: ServicePlugin): boolean =>
    [plugin.resourceTypes, plugin.actions, plugin.toolActions, plugin.parts].some(
      (member) => member !== undefined,
    );

  it('the catalog is read from a filesystem path next to the plugin module', () => {
    const offenders = REPOSITORY_PLUGINS.flatMap((plugin) => {
      const src = join(PLUGINS, folderOf(plugin), 'src');
      const path = catalogPathNextTo(pathToFileURL(join(src, 'index.ts')));
      if (path !== join(src, 'risk-catalog.yaml')) return [`${plugin.id}: path ${path}`];
      if (!existsSync(path)) return [`${plugin.id}: no ${path}`];
      const issues: string[] = [];
      const { catalog: file } = loadCatalogFile(path);
      // definePlugin takes the 5.x qualifiers out of the catalog it builds for an SDK 6 plugin;
      // the source keeps them as the record stores hold (handbook plugin-sdk-6-porting, "The
      // 5.x record stays in the source"). A 5.x plugin is compared as it is.
      const catalog = declaresSdk6(plugin)
        ? {
            ...file,
            risks: file.risks.map(
              ({ acceptable_in_envs: _envs, vector_overrides: _overrides, ...risk }) => risk,
            ),
          }
        : file;
      if (catalog.service !== plugin.id) issues.push(`${plugin.id}: catalog of ${catalog.service}`);
      if (!isDeepStrictEqual(plugin.catalog, catalog)) {
        issues.push(`${plugin.id}: the plugin's catalog is not the one next to its module`);
      }
      const fallback = catalog.risks.find((risk) => risk.fallback);
      if (fallback !== undefined && fallback.id !== `${plugin.id}.uncategorized-write`) {
        issues.push(`${plugin.id}: fallback '${fallback.id}'`);
      }
      return issues;
    });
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

  it('emitted slices parse back (round-trip), on every example of every tool', () => {
    const offenders = REPOSITORY_PLUGINS.flatMap((plugin) =>
      Object.entries(plugin.examples ?? {}).flatMap(([tool, calls]) =>
        calls.flatMap((call, i) => {
          const outcome = plugin.classify(tool, call.args, call.resources ?? []);
          if ('denied' in outcome) return [];
          return outcome.slices
            .map(serializeSlice)
            .filter((slice) => serializeSlice(parseSlice(slice)) !== slice)
            .map((slice) => `${tool} #${i + 1}: '${slice}'`);
        }),
      ),
    );
    expect(offenders).toEqual([]);
  });
});
