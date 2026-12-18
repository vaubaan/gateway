/**
 * What a mission creates is recorded on its account at once, where the account's rules
 * place it (ADR each-label-carries-its-rights-a-mission-picks-labels: "a resource is created
 * where the rules place it"; it replaces created-resources-join-the-mission). The mission
 * reaches it when it picks the label the rules put it in, from the next call.
 *
 * The execution door hands every allowed call it answered to its after-call step,
 * before the answer leaves. For a call that succeeded (not an `isError` result) of
 * a tool its plugin lists in `resourceCreatingTools`, this step, on the request
 * path:
 *
 *   read      the plugin reads the resource(s) the call created from its answer
 *             (`createdResources`, pure); a resource of another service, without
 *             a ref, or one of the instance's own (`isSelfResource`) is left out
 *   record    `AccountsRepo.upsertDiscoveredResources`: the row is inserted (with the
 *             service label the plugin gives it, when declared) or its stale flag
 *             cleared, user edits kept, no other row touched
 *   audit     one `mission-resources-added` entry, cause `created-by-the-mission`,
 *             with the mission, the account, the tool and the refs; the actor is
 *             the human behind the call's key
 *   activity  one `resources-created` event in the mission's log: what it created,
 *             whether or not its labels place it there
 *
 * Every mission picking the label the rules put it in reaches it: resolved at its call.
 *
 * It returns the refs it recorded, for the discovery after the call (which looks
 * again while the service does not list them). A failure is logged — account,
 * tool, mission, never the arguments — and never changes the call's outcome: the
 * step returns `[]` and the discovery after the call runs as before.
 */
import type { AuditWriter, MissionContext } from '@vaubaan/gateway-core';
import type { McpToolResult, PluginRegistry } from '@vaubaan/plugin-sdk';

import { isSelfResource, type SelfResource } from '../config';
import { callerUserId, type AnsweredCall } from '../accounts/discovery-after-call';
import { withDiscoveryLabels } from '../accounts/discovery';
import { holdsAtFirstSight } from '../accounts/resource-holds';
import { usableResourcesOf } from '../accounts/input';
import type { Logger } from '../logging';
import type { Store } from '../store';
import { toIso, type Clock } from '../store/clock';
import type { NotificationEvents } from '../notifications/events';

/** `after.cause` of a `mission-resources-added` entry written by this step. */
export const CREATED_BY_THE_MISSION = 'created-by-the-mission';

export interface CreatedResourcesDeps {
  readonly registry: Pick<PluginRegistry, 'serviceForTool'>;
  readonly store: Pick<Store, 'accounts' | 'missionLogs' | 'accountSorting' | 'resourceHolds'>;
  readonly audit: AuditWriter;
  readonly selfResources: readonly Pick<SelfResource, 'service' | 'ref'>[];
  /** Who hears that a rule's "ask a user of the account" held a resource the call created. */
  readonly notifications?: Pick<NotificationEvents, 'placementAsked'>;
  readonly logger: Logger;
  readonly clock: Clock;
}

export class CreatedResources {
  constructor(private readonly deps: CreatedResourcesDeps) {}

  /**
   * Records on the account what an answered call created. Returns the
   * refs recorded on the account (`[]` when the call created nothing the plugin
   * could read, or on a failure). Never throws.
   */
  async record(ctx: MissionContext, call: AnsweredCall): Promise<readonly string[]> {
    const { accountId } = call;
    if (accountId === null || !isToolResult(call.result) || call.result.isError === true) {
      return [];
    }
    const registered = this.deps.registry.serviceForTool(call.tool);
    const plugin = registered?.plugin;
    if (!plugin?.resourceCreatingTools?.includes(call.tool) || !plugin.createdResources) return [];
    const account = ctx.accounts.find((c) => c.id === accountId);
    if (!account || account.service !== plugin.id) return [];
    const context = { account_id: accountId, tool: call.tool, mission_id: ctx.mission.id };
    try {
      const { usable, unusable } = usableResourcesOf(
        plugin.id,
        plugin.createdResources(call.tool, call.args ?? {}, call.result),
        plugin.paths?.grant ?? [],
      );
      const created = usable.filter(
        (r) => !isSelfResource(this.deps.selfResources, plugin.id, r.ref),
      );
      if (unusable > 0 || created.length < usable.length) {
        this.deps.logger.warn('created resources left out', {
          ...context,
          unusable,
          self: usable.length - created.length,
        });
      }
      if (created.length === 0) return [];
      const rows = await this.deps.store.accounts.upsertDiscoveredResources(
        accountId,
        // An answer that names no service label keeps the one a known row has.
        withDiscoveryLabels(created, plugin).map(({ serviceLabel, ...item }) =>
          serviceLabel == null ? item : { ...item, serviceLabel },
        ),
        // Created where the rules place it: a rule's `never` or `approval` holds it out.
        holdsAtFirstSight(
          this.deps.store,
          account,
          plugin.paths ?? null,
          this.deps.selfResources,
          this.deps.notifications,
        ),
      );
      const refs = rows.map((r) => r.ref);
      await this.deps.audit.write({
        kind: 'admin',
        ts: toIso(this.deps.clock.now()),
        user_id: callerUserId(ctx),
        act: 'mission-resources-added',
        object: { type: 'mission', id: ctx.mission.id },
        before: null,
        after: {
          cause: CREATED_BY_THE_MISSION,
          account_id: accountId,
          tool: call.tool,
          refs,
        },
      });
      const missionLog = await this.deps.store.missionLogs.getByMission(ctx.mission.id);
      if (missionLog) {
        await this.deps.store.missionLogs.recordEvent(missionLog.id, {
          kind: 'resources-created',
          actorUserId: callerUserId(ctx),
          details: { tool: call.tool, account_id: accountId, refs },
        });
      }
      this.deps.logger.info('created resources recorded on the account', {
        ...context,
        refs: refs.length,
      });
      return refs;
    } catch (error) {
      this.deps.logger.warn('created resources not recorded', {
        ...context,
        error_class: error instanceof Error ? error.name : typeof error,
      });
      return [];
    }
  }
}

function isToolResult(result: unknown): result is McpToolResult {
  return (
    typeof result === 'object' &&
    result !== null &&
    Array.isArray((result as { content?: unknown }).content)
  );
}
