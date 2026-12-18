/**
 * What a change of a user's status does to the missions they created (spec §2.3).
 *
 * A user's status is never copied anywhere, so its effects on authority need no work: the next
 * check reads it, and a mission of the user reads `orphaned` or `active` accordingly
 * (`MissionGrounds`). What is done here is the audit: the missions of the user are watched
 * across the change, so that the ones it orphaned and the ones it restored each get an entry
 * naming the human behind it. Groups play no part: only people are users of an account.
 *
 * Called by the users service around a deactivation and a reactivation: `watch(userId)` before
 * the change, `settle(actorId)` after. A change this settler never heard of is still seen by
 * every reader of the mission, the execution door first: only the audit entry is missing.
 */
import type { MissionRecord } from '../store/types';
import type { MissionGrounds } from './mission-grounds';

export interface MembershipSettlerDeps {
  readonly grounds: Pick<MissionGrounds, 'watchCreator'>;
}

export interface MembershipSettlement {
  /** Missions of the user that the change left without grounds. */
  readonly orphaned: readonly MissionRecord[];
  /** Missions of the user whose grounds the change brought back. */
  readonly restored: readonly MissionRecord[];
}

/** Taken before a status change; settled once it is done. */
export interface MembershipWatch {
  /** `actorId` is the human behind the change: the administrator. */
  settle(actorId: string): Promise<MembershipSettlement>;
}

export class MembershipSettler {
  constructor(private readonly deps: MembershipSettlerDeps) {}

  /** `userId` is about to be deactivated or reactivated. */
  async watch(userId: string): Promise<MembershipWatch> {
    const missions = await this.deps.grounds.watchCreator(userId);
    return { settle: (actorId) => missions.settle(actorId) };
  }
}
