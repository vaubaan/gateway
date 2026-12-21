/**
 * The account's root as `execute` reads it (`ExecuteContext.root`; guide plugin-sdk-6-porting,
 * "The root"; Refacto, 2026-12-21): the one `parts` splits a call on, among every resource the
 * account lists (`withRoot` adds the constant root an account lists without one), whether or not
 * the mission picks the root label. Read at each call from the store. To read only: it is never
 * added to `ctx.resources`, what the mission reaches, so it carries no right. `null` on a 5.x
 * plugin, on an account gone, and when the root is ambiguous (`rootResourceOf`).
 */
import { splitsIntoParts } from '@vaubaan/gateway-core';
import { rootResourceOf, type Resource, type ServicePlugin } from '@vaubaan/plugin-sdk';

import type { AccountsRepo } from '../store/repositories/accounts';
import { missionResourceOf } from './mission-context';
import { withRoot } from './resource-stage';

export async function accountRootOf(
  accounts: Pick<AccountsRepo, 'getById' | 'listResources'>,
  plugin: ServicePlugin,
  accountId: string,
): Promise<Resource | null> {
  if (!splitsIntoParts(plugin)) return null;
  const account = await accounts.getById(accountId);
  if (!account) return null;
  const listed = (await accounts.listResources(accountId)).map((record) =>
    missionResourceOf(account, record),
  );
  const all = withRoot(listed, plugin, {
    id: account.id,
    service: account.service,
    display_name: account.displayName,
  });
  return rootResourceOf(all, plugin.resourceTypes) ?? null;
}
