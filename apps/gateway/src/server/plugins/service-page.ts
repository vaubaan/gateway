/**
 * The page data of a service's Reference (spec §4.2): the plugin the registry
 * holds — bundled or pinned, so a pinned older plugin shows its own
 * declaration — reduced by `pluginInfo` of `@vaubaan/plugin-page`, the builder
 * the public site runs at build (handbook web-app, "The Reference is the
 * plugin's page"). What only the instance knows goes in the context: its
 * screenshots are served at `/reference/<id>/connect/<file>`, and a declared
 * example its plugin's `parts()` cannot split leaves the calls out instead of
 * failing the page (`lenient`). `null`: the plugin declares no resource types,
 * actions or `parts()`, and has no page.
 *
 * Built once per loaded plugin: the registry's objects live as long as the
 * process, and the page data depends on nothing else.
 */
import { pluginInfo, type PluginInfo } from '@vaubaan/plugin-page/info';
import type { ServicePlugin } from '@vaubaan/plugin-sdk';

import { connectFileUrl } from './connect-files';

const built = new WeakMap<ServicePlugin, PluginInfo | null>();

export function servicePageInfo(plugin: ServicePlugin): PluginInfo | null {
  if (built.has(plugin)) return built.get(plugin) ?? null;
  const info = pluginInfo(plugin, { figureSrc: connectFileUrl, examples: 'lenient' });
  built.set(plugin, info);
  return info;
}
