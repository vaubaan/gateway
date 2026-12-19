/**
 * The start step that gives every account the Unsorted label of each resource type its plugin
 * grants (risk model §4.7; handbook labels-migration, "Unsorted, the label of what no rule
 * places"). Migration 0073 made one per type the store knew; a plugin may grant a type no label
 * or resource of an account held yet, or a new plugin version add one. Idempotent: a later start
 * finds every one and writes nothing. Connecting an account does the same for the new one
 * (`unsortedLevelsOf`, in `connect.ts`).
 */
import type { PluginRegistry } from '@vaubaan/plugin-sdk';

import { unsortedLevelsOf } from '../accounts/label-placement';
import { labelPathsOf } from '../accounts/level-scope';
import type { Logger } from '../logging/logger';
import type { Store } from '../store/index';

export async function unsortedAtStart(input: {
  readonly store: Store;
  readonly registry: PluginRegistry;
  readonly logger: Logger;
}): Promise<number> {
  let made = 0;
  for (const account of await input.store.accounts.list()) {
    const plugin = input.registry.get(account.service)?.plugin;
    made += input.store.accountSorting.ensureUnsortedLabels(
      account.id,
      unsortedLevelsOf(plugin ? labelPathsOf(plugin) : null),
    );
  }
  if (made > 0) input.logger.info('unsorted labels made at start', { labels: made });
  return made;
}
