/**
 * `executeContextOf` — the context a plugin test hands `execute`, with the account's root as
 * the host sets it (`ExecuteContext.root`; guide plugin-sdk-6-porting, "The root"): read by
 * `rootResourceOf` among the resources given, over the plugin's `resourceTypes`, so a test
 * builds no root by hand and none goes silently missing.
 */
import type { ExecuteContext, ServicePlugin } from '../plugin.ts';
import { rootResourceOf } from '../resource-types.ts';

export function executeContextOf(
  plugin: ServicePlugin,
  context: Omit<ExecuteContext, 'root'>,
): ExecuteContext {
  return { ...context, root: rootResourceOf(context.resources, plugin.resourceTypes) ?? null };
}
