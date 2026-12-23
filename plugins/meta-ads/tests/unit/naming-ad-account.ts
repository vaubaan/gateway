/**
 * A call of these suites that names no ad account names the one ad account of its case, as an
 * agent must: since SDK 6 a call names its ad account (`ad_account`, required, never deduced;
 * `sdk6.test.ts` and the "names its ad account" cases test that). A case with none or two is
 * left as written.
 */
import type { ExecuteContext, Resource } from '@vaubaan/plugin-sdk';

import { metaAdsPlugin as metaAdsPluginOf } from '../../src/index.ts';

export function namingAdAccount(
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): Record<string, unknown> {
  if (args.ad_account !== undefined) return { ...args };
  const own = resources.filter(
    (r) => r.service === 'meta-ads' && (r.type ?? 'account') === 'account',
  );
  return own.length === 1 ? { ...args, ad_account: own[0]!.ref } : { ...args };
}

export const metaAdsPlugin: typeof metaAdsPluginOf = {
  ...metaAdsPluginOf,
  parts: (tool, args, resources) =>
    metaAdsPluginOf.parts(tool, namingAdAccount(args, resources), resources),
  execute: (ctx: ExecuteContext, tool, args) =>
    metaAdsPluginOf.execute(ctx, tool, namingAdAccount(args, ctx.resources)),
};
