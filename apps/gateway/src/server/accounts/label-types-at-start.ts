/**
 * The start step that gives each label one resource type (intent "Keep each label to one
 * resource type"; plan `planLabelTypes`), run by every start after the resource tree's steps,
 * once the plugins are loaded and before the first request. Once done it matches nothing: a
 * later start finds every label typed and writes nothing.
 *
 * Every account is read, revoked ones included. A label whose type is only written down (root,
 * a one-level plugin's label: `AccountLabelTypes.filled`) changes nothing anyone sees: counted in
 * the start log, never audited. When a label of a two-level plugin is typed or split: one audit
 * entry per account (`account-sorting-changed`, the start as its author), naming each label
 * typed and each twin made, and one line in the start log. An account whose plugin is not
 * loaded has only root typed; its owner's labels wait for a start that loads it. On a plugin
 * granting one level, every resource stored without a level gets it, nothing else changed.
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
  let resourcesTyped = 0;
  for (const account of await input.store.accounts.list()) {
    const paths = input.registry.get(account.service)?.plugin.paths ?? null;
    // On a plugin granting one level, a resource stored without one holds it, as read already.
    const [only, ...more] = paths?.grant ?? [];
    if (only !== undefined && more.length === 0) {
      resourcesTyped += input.store.labelTypes.typeResources(account.id, only);
    }
    const sorting = input.store.accountSorting.sortingOf(account.id);
    // Only a two-level plugin's labels are typed from what their rules catch.
    const live =
      (paths?.grant.length ?? 0) < 2
        ? []
        : (await input.store.accounts.listResources(account.id)).filter(
            (r) =>
              r.staleSince === null && !isSelfResource(input.selfResources, account.service, r.ref),
          );
    const plan = planLabelTypes({
      accountId: account.id,
      grant: paths?.grant ?? [],
      wordOf: (level) => paths?.levels.find((l) => l.entity === level)?.word.other ?? level,
      sorting,
      live,
    });
    if (plan === null) continue;
    input.store.labelTypes.apply(plan);
    done.push(plan);
    if (plan.typed.length === 0 && plan.split.length === 0) continue;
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
  const filled = done.reduce((n, plan) => n + plan.filled.length, 0);
  if (filled > 0 || resourcesTyped > 0) {
    input.logger.info('label types start step: types written down, nothing else changed', {
      labels: filled,
      resources: resourcesTyped,
    });
  }
  const changed = done.filter((plan) => plan.typed.length > 0 || plan.split.length > 0);
  if (changed.length > 0) {
    input.logger.info('label types start step run: each label holds one resource type', {
      accounts: changed.map((plan) => ({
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
