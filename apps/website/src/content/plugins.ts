/**
 * The plugin catalog of the site (website spec §2.3), built from the
 * repository at build time and nowhere else: a plugin is listed because its
 * folder exists under `plugins/`. Each plugin is loaded the way the gateway
 * loads it — its package's entry module, whose `definePlugin` validates the
 * declaration and whose actions are read from `actions.yaml` by the plugin
 * SDK's loader — and reduced to plain data by the page's own builder,
 * `pluginInfo` of `@vaubaan/plugin-page/info`, the one the gateway's Reference
 * runs too; a plugin without resource types, actions and `parts()` has no page
 * and is not listed. What is the site's alone is here: the folders, the
 * packages, the examples' source file, where a screenshot of a connect guide
 * is served, and the use cases: the site reads each plugin's demo
 * (`src/demo.ts`) and replays it with the test kit, which a gateway never
 * does (ADR plugin-sdk-6…, D7; website spec §2.3 section 6).
 *
 * Folders whose name starts with `_` are kits, not plugins (`_template`):
 * `discoverPluginDirs` of `@vaubaan/plugin-page/load`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { pluginInfo, type PluginInfo, type UseCasesInfo } from '@vaubaan/plugin-page/info';
import { discoverPluginDirs, importDemo, importPlugin } from '@vaubaan/plugin-page/load';
import { allSteps } from '@vaubaan/plugin-page/page-data';
import { GUIDE_SCREENSHOT_DIR, type PluginDemo, type ServicePlugin } from '@vaubaan/plugin-sdk';
import { replayUseCases } from '@vaubaan/plugin-sdk/testing';

import { siteDir } from './outputs';

export * from '@vaubaan/plugin-page/info';
export { allSteps } from '@vaubaan/plugin-page/page-data';
export { discoverPluginDirs, importDemo, importPlugin } from '@vaubaan/plugin-page/load';

/**
 * The use cases of a plugin replayed on its demo data, as the page shows them; `null` for a
 * plugin without the SDK 6 declaration. Throws when a call of a use case does not split into
 * declared parts: the site does not publish a busy day the plugin's own test kit refuses.
 */
export function useCasesOf(plugin: ServicePlugin, demo: PluginDemo): UseCasesInfo | null {
  const { resourceTypes, actions, toolActions } = plugin;
  const parts = plugin.parts?.bind(plugin);
  if (!resourceTypes || !actions || !toolActions || !parts) return null;
  const replay = replayUseCases(
    {
      id: plugin.id,
      resourceTypes,
      actions,
      toolActions,
      tools: plugin.tools,
      ...(plugin.creatingTools ? { creatingTools: plugin.creatingTools } : {}),
      parts,
    },
    demo,
  );
  if (replay.issues.length > 0) {
    throw new Error(
      `plugin '${plugin.id}': its use cases do not replay:\n  - ${replay.issues.join('\n  - ')}`,
    );
  }
  return {
    cases: demo.useCases.map((c) => ({
      id: c.id,
      title: c.title,
      runsPerBusyDay: c.runsPerBusyDay,
    })),
    busyDay: Object.fromEntries(
      replay.volumes.filter((v) => v.busyDay > 0).map((v) => [v.action, v.busyDay]),
    ),
  };
}

/** Where the site serves a screenshot of a plugin's connect guide. */
export function connectFigureSrc(pluginId: string, file: string): string {
  return `/plugins/${pluginId}/connect/${file}`;
}

/** The figures of a plugin, as `[public path, source file]` for the build to copy. */
export function connectFigureFiles(
  plugin: Pick<PluginInfo, 'dir' | 'credentials'>,
): [string, string][] {
  return plugin.credentials.flatMap((c) =>
    allSteps(c).flatMap((step) =>
      step.figure
        ? [
            [
              step.figure.src.replace(/^\//, ''),
              `${siteDir(plugin)}/${GUIDE_SCREENSHOT_DIR}/${step.figure.file}`,
            ] as [string, string],
          ]
        : [],
    ),
  );
}

/** The plain data of one plugin of the repository, as the site shows it; `null`: it has no page. */
export function sitePluginInfo(
  plugin: ServicePlugin,
  dir: string,
  packageName: string,
  examplesSource: string | null = null,
  demo: PluginDemo | null = null,
): PluginInfo | null {
  const useCases = demo ? useCasesOf(plugin, demo) : null;
  return pluginInfo(plugin, {
    figureSrc: connectFigureSrc,
    dir,
    packageName,
    examplesSource,
    ...(useCases ? { useCases } : {}),
  });
}

/** Every plugin of the repository, sorted by id. */
export async function loadPlugins(repoRoot: string): Promise<PluginInfo[]> {
  const plugins: PluginInfo[] = [];
  for (const dir of discoverPluginDirs(repoRoot)) {
    const pkg = JSON.parse(readFileSync(join(repoRoot, dir, 'package.json'), 'utf8')) as {
      name?: unknown;
    };
    const plugin = await importPlugin(repoRoot, dir);
    const examples = `${dir}/src/examples.ts`;
    const info = sitePluginInfo(
      plugin,
      dir,
      typeof pkg.name === 'string' ? pkg.name : dir,
      existsSync(join(repoRoot, examples)) ? examples : null,
      await importDemo(repoRoot, dir),
    );
    if (info) plugins.push(info);
  }
  return plugins.sort((a, b) => a.id.localeCompare(b.id));
}
