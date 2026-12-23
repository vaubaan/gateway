/**
 * The resource tree's start steps 3 and 4, run by every start once the plugins are loaded and
 * before the first request (handbook labels-migration, "After the move"; the schema step is
 * migration 0067, the move `labels-at-start.ts`). Once done they match nothing: a later start
 * finds no "open" and every carry rule recorded, and writes nothing.
 *
 * When something changes: one audit entry per account (`account-sorting-changed`, the start as
 * its author), and the report in the start log and in `resource-tree-<UTC time>.txt` beside
 * the store. The dry run (`resource-tree.mjs`, `dry-run.ts`) plans on a copy and writes nothing.
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { STARTUP_ACTOR_ID, type AuditWriter } from '@vaubaan/gateway-core';
import type { PluginRegistry } from '@vaubaan/plugin-sdk';
import { ROOT_LEVEL, type RiskId } from '@vaubaan/shared';

import type { SelfResource } from '../config';
import { isSelfResource } from '../config/self-resources';
import type { Logger } from '../logging/logger';
import { MEMORY_PATH } from '../store/db';
import type { Store } from '../store/index';
import { planResourceTree, type ServiceTree, type TreePlan, type TreeSnapshot } from './plan';
import { treeReport } from './report';
import { releaseTrees } from './release-trees';

export interface TreeStepsOutcome {
  readonly plan: TreePlan;
  readonly report: string;
}

/** The plan on a snapshot and its report; writes nothing (the start and the dry run). */
export function planAndReport(input: {
  readonly snapshot: TreeSnapshot;
  readonly trees: ReadonlyMap<string, ServiceTree>;
  readonly selfResources: readonly Pick<SelfResource, 'service' | 'ref'>[];
  readonly now: Date;
  readonly dryRun: boolean;
}): TreeStepsOutcome {
  const { snapshot } = input;
  const plan = planResourceTree(snapshot, input.trees, (service, ref) =>
    isSelfResource(input.selfResources, service, ref),
  );
  const serviceOf = (accountId: string) =>
    snapshot.accounts.find((a) => a.id === accountId)?.service;
  /** Root's rights after the plan that decide at root (a service without a loaded tree: all). */
  const rootRightsOf = (accountId: string): RiskId[] => {
    const account = plan.accounts.find((a) => a.accountId === accountId);
    const rootId =
      snapshot.labels.find((l) => l.accountId === accountId && l.builtin === 'root')?.id ??
      account?.fold?.openId;
    const ids = new Set(snapshot.rights.filter((r) => r.labelId === rootId).map((r) => r.riskId));
    if (account?.fold) {
      for (const r of snapshot.rights) if (r.labelId === account.fold.openId) ids.add(r.riskId);
    }
    for (const c of account?.rights ?? []) if (c.labelId === rootId) ids.add(c.riskId);
    const tree = input.trees.get(serviceOf(accountId) ?? '');
    const atRoot = (id: RiskId) =>
      tree?.levelsOf.get(id)?.includes(ROOT_LEVEL) ?? tree === undefined;
    return [...ids].filter(atRoot).sort();
  };
  const report = treeReport(plan, {
    at: input.now,
    dryRun: input.dryRun,
    accountName: (id) => snapshot.accountNames.get(id) ?? id,
    rootRightsOf,
    riskText: (service, riskId) => {
      const name = input.trees.get(service)?.names?.get(riskId);
      return name === undefined ? riskId : `${name} (${riskId})`;
    },
    pickersOf: (labelId) =>
      [
        ...new Set(
          snapshot.picks
            .filter((p) => p.labelId === labelId)
            .map((p) => snapshot.missionNames.get(p.missionId) ?? p.missionId),
        ),
      ].sort(),
  });
  return { plan, report };
}

/**
 * The frozen trees of this release (`release-trees.json`, the plugins' SDK 5.x trees) of the
 * plugins the registry holds: an account of a plugin not loaded waits for it.
 */
function loadedReleaseTrees(
  registry: Pick<PluginRegistry, 'ids'>,
): ReadonlyMap<string, ServiceTree> {
  const loaded = new Set(registry.ids);
  return new Map([...releaseTrees()].filter(([id]) => loaded.has(id)));
}

/** At start: the steps, their audit and their report; nothing said when nothing changed. */
export async function resourceTreeAtStart(input: {
  readonly store: Pick<Store, 'resourceTree'>;
  readonly registry: Pick<PluginRegistry, 'ids'>;
  readonly selfResources: readonly Pick<SelfResource, 'service' | 'ref'>[];
  readonly audit: AuditWriter;
  readonly logger: Logger;
  readonly storePath: string;
  readonly now?: () => Date;
}): Promise<void> {
  const now = (input.now ?? (() => new Date()))();
  const { plan, report } = planAndReport({
    snapshot: input.store.resourceTree.snapshot(),
    trees: loadedReleaseTrees(input.registry),
    selfResources: input.selfResources,
    now,
    dryRun: false,
  });
  input.store.resourceTree.apply(plan);
  if (plan.accounts.length === 0) {
    if (plan.waiting.length > 0) {
      input.logger.info('resource tree: accounts wait for their plugin', {
        services: plan.waiting,
      });
    }
    return;
  }
  for (const account of plan.accounts) {
    try {
      await input.audit.write({
        kind: 'admin',
        ts: now.toISOString(),
        user_id: STARTUP_ACTOR_ID,
        act: 'account-sorting-changed',
        object: { type: 'account', id: account.accountId },
        before: null,
        after: {
          resource_tree: {
            open_folded: account.fold !== null,
            rights: account.rights.map((c) => ({
              label: c.labelName,
              risk_id: c.riskId,
              before: c.before,
              after: c.after,
              why: c.why,
            })),
            missions_picking_root: account.picks.map((p) => ({
              id: p.missionId,
              name: p.missionName,
            })),
          },
        },
      });
    } catch (err) {
      input.logger.error('audit entry not written for the resource tree start steps', {
        account_id: account.accountId,
        err,
      });
    }
  }
  let reportFile: string | null = null;
  if (input.storePath !== MEMORY_PATH) {
    // turbopackIgnore: a computed path the bundler would otherwise trace as the whole app.
    reportFile = join(
      /* turbopackIgnore: true */ dirname(input.storePath),
      `resource-tree-${now.toISOString().replace(/[:.]/g, '-')}.txt`,
    );
    writeFileSync(/* turbopackIgnore: true */ reportFile, report, { mode: 0o600 });
  }
  input.logger.info('resource tree start steps run', { report_file: reportFile, report });
}
