/**
 * The start step that gives each label one resource type (intent "Keep each label to one
 * resource type"; plan `planLabelTypes`), run by every start after the resource tree's steps,
 * once the plugins are loaded and before the first request. Once done it matches nothing: a
 * later start finds every label typed and writes nothing.
 *
 * When something changes: one audit entry per account (`account-sorting-changed`, the start as
 * its author), naming each label typed and each twin made, and one line in the start log. An
 * account whose plugin is not loaded waits for a start that loads it.
 */
import { STARTUP_ACTOR_ID, type AuditWriter } from '@vaubaan/gateway-core';
import type { PluginRegistry } from '@vaubaan/plugin-sdk';

import type { SelfResource } from '../config';
import { isSelfResource } from '../config/self-resources';
import type { Logger } from '../logging/logger';
import type { Store } from '../store/index';
import { planLabelTypes, type AccountLabelTypes } from './label-types';

export async function labelTypesAtStart(input: {
  readonly store: Pick<Store, 'accounts' | 'accountSorting' | 'labelTypes'>;
  readonly registry: Pick<PluginRegistry, 'get'>;
  readonly selfResources: readonly Pick<SelfResource, 'service' | 'ref'>[];
  readonly audit: AuditWriter;
  readonly logger: Logger;
  readonly now?: () => Date;
}): Promise<AccountLabelTypes[]> {
  const now = (input.now ?? (() => new Date()))();
  const done: AccountLabelTypes[] = [];
  for (const account of await input.store.accounts.list()) {
    const paths = input.registry.get(account.service)?.plugin.paths;
    if (!paths || paths.grant.length < 2) continue;
    const sorting = input.store.accountSorting.sortingOf(account.id);
    const live = (await input.store.accounts.listResources(account.id)).filter(
      (r) => r.staleSince === null && !isSelfResource(input.selfResources, account.service, r.ref),
    );
    const plan = planLabelTypes({
      accountId: account.id,
      grant: paths.grant,
      wordOf: (level) => paths.levels.find((l) => l.entity === level)?.word.other ?? level,
      sorting,
      live,
    });
    if (plan === null) continue;
    input.store.labelTypes.apply(plan);
    done.push(plan);
    try {
      await input.audit.write({
        kind: 'admin',
        ts: now.toISOString(),
        user_id: STARTUP_ACTOR_ID,
        act: 'account-sorting-changed',
        object: { type: 'account', id: account.id },
        before: null,
        after: {
          label_types: {
            typed: plan.typed.map((l) => ({ label: l.name, level: l.level })),
            split: plan.split.map((l) => ({
              label: l.name,
              level: l.level,
              twins: l.twins.map((t) => ({ label: t.name, level: t.level })),
            })),
          },
        },
      });
    } catch (err) {
      input.logger.error('audit entry not written for the label types start step', {
        account_id: account.id,
        err,
      });
    }
  }
  if (done.length > 0) {
    input.logger.info('label types start step run: each label holds one resource type', {
      accounts: done.map((plan) => ({
        account_id: plan.accountId,
        typed: plan.typed.map((l) => `${l.name}: ${l.level}`),
        split: plan.split.map(
          (l) => `${l.name}: ${l.level}, ${l.twins.map((t) => `${t.name}: ${t.level}`).join(', ')}`,
        ),
      })),
    });
  }
  return done;
}
