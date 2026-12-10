import { withImmediateTransaction } from '../../db.ts';
import { InvariantError, NotFoundError } from '../../errors.ts';
import { MISSION_RESOURCE_SOURCES } from '../../types.ts';
import { nowIso, type RepoContext } from '../context.ts';
import type { MissionCore } from './core.ts';
import { SET_COLUMNS, SET_FROM, placementOf, type SetRow } from './rows.ts';
import type { AddedMissionResources, MissionsRepo } from './types.ts';

export function createMissionResources(
  ctx: RepoContext,
  core: MissionCore,
): Pick<MissionsRepo, 'addResources' | 'accountsHoldingLabels'> {
  const { db } = ctx;
  const { touch, missionLogs, versions, byGateway } = core;
  const setsOfAccount = db.prepare<[string, string], SetRow>(
    `SELECT ${SET_COLUMNS}
     FROM ${SET_FROM} WHERE h.mission_id = ? AND h.account_id = ? ORDER BY h.position, h.id`,
  );
  const insertResourceFrom = db.prepare<[string, string, string, string, string]>(
    `INSERT INTO mission_resources (mission_id, account_id, resource_id, holding_id, source)
     VALUES (?, ?, ?, ?, ?) ON CONFLICT (mission_id, resource_id) DO NOTHING`,
  );
  const resourceAccountOf = db.prepare<[string], { account_id: string; ref: string }>(
    'SELECT account_id, ref FROM account_resources WHERE id = ?',
  );
  const heldOnAccount = db.prepare<[string, string], { resource_id: string; holding_id: string }>(
    'SELECT resource_id, holding_id FROM mission_resources WHERE mission_id = ? AND account_id = ?',
  );

  const labelAccounts = db.prepare<[string], { account_id: string }>(
    `SELECT DISTINCT h.account_id FROM mission_holdings h JOIN missions m ON m.id = h.mission_id
     WHERE (h.label_id IS NOT NULL OR h.unlabelled = 1) AND m.status = 'active'
       AND (m.expires_at IS NULL OR m.expires_at > ?)
     ORDER BY h.account_id`,
  );

  return {
    async accountsHoldingLabels(now) {
      return labelAccounts.all(now).map((r) => r.account_id);
    },
    async addResources(missionId, accountId, resourceIds, source, created, judgedSetIds) {
      if (!MISSION_RESOURCE_SOURCES.includes(source)) {
        throw new InvariantError(`unknown mission resource source '${String(source)}'`);
      }
      const now = nowIso(ctx);
      return withImmediateTransaction(db, (): AddedMissionResources => {
        const sets = setsOfAccount.all(missionId, accountId);
        if (sets.length === 0) {
          throw new NotFoundError('mission_account', `${missionId}/${accountId}`);
        }
        const judged = sets.filter((set) => judgedSetIds?.includes(set.id) ?? false);
        const candidates = judged.length > 0 ? judged : sets;
        const held = new Map(
          heldOnAccount.all(missionId, accountId).map((r) => [r.resource_id, r.holding_id]),
        );
        const refs: string[] = [];
        const placed: { resourceId: string; holdingId: string }[] = [];
        const added: string[] = [];
        for (const resourceId of resourceIds) {
          const owner = resourceAccountOf.get(resourceId);
          if (!owner) throw new NotFoundError('account_resource', resourceId);
          if (owner.account_id !== accountId) {
            throw new InvariantError(
              `resource ${resourceId} does not belong to account ${accountId}`,
            );
          }
          if (!refs.includes(owner.ref)) refs.push(owner.ref);
          const already = held.get(resourceId);
          if (already !== undefined) {
            placed.push({ resourceId, holdingId: already });
            continue;
          }
          const target = placementOf(candidates);
          insertResourceFrom.run(missionId, accountId, resourceId, target.id, source);
          held.set(resourceId, target.id);
          placed.push({ resourceId, holdingId: target.id });
          added.push(resourceId);
        }
        if (added.length > 0) {
          touch.run(now, missionId);
          versions.recordSync(
            missionId,
            {
              cause: source === 'created' ? 'resource-created' : 'edit',
              author: byGateway,
            },
            now,
          );
        }
        // What the mission created is in its activity.
        const missionLog =
          source === 'created' && created && refs.length > 0
            ? missionLogs.missionLogOfMission(missionId)
            : null;
        if (missionLog && created) {
          missionLogs.recordEvent(
            missionLog.id,
            {
              kind: 'resources-created',
              actorUserId: created.actorUserId,
              details: { tool: created.tool, account_id: accountId, refs },
            },
            now,
          );
        }
        return { placed, added };
      });
    },
  };
}
