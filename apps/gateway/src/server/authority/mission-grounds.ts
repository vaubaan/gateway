/**
 * Mission grounds — which accounts of a mission still serve it, now? (spec §2.3, §7.8).
 *
 * Each account a mission carries is a PART of it, grounded on its own (ADR
 * a-lost-account-is-lost-for-its-part-of-a-mission). A part is LOST when that one account is
 * gone, for good:
 *
 *   account-revoked   the account was revoked
 *   account-missing   the account no longer exists
 *
 * The mission keeps serving through its other parts; a call that needs a lost part is
 * refused `resource-not-in-mission`. No verdict ever stops the whole mission: a mission whose every
 * part is lost stays `active`, and each of its calls is refused for its account. Who reaches
 * a mission plays no part here (`store/reach.ts`): a token keeps working whoever made it.
 *
 * Two ways in:
 *
 *   check / inspect      the lost parts, from the store, right now. The execution door asks
 *                        on every request; the mission services ask on every load. Nothing is
 *                        written: no human is behind a read.
 *   watchAccount(…)      the accounts service, around a revocation: the lost parts are taken
 *                        before the act and again by `settle(actorId)` after it, and each
 *                        mission that lost a part gets one `mission-account-lost` entry naming
 *                        that human, written through `AuditRepo.appendUnlessLatest`: a loss
 *                        another act already recorded meanwhile is not recorded twice.
 */
import type { RiskId } from '@vaubaan/shared';

import type { Logger } from '../logging';
import type { AuditRepo } from '../store/repositories/audit';
import type { AccountsRepo } from '../store/repositories/accounts';
import type { MissionsRepo } from '../store/repositories/missions';
import { toIso, type Clock } from '../store/clock';
import type { MissionRecord } from '../store/types';
import type { NotificationEvents } from '../notifications/events';

/** Why one account of a mission no longer serves it. Both are final. */
export const PART_LOSS_CAUSES = ['account-revoked', 'account-missing'] as const;
export type PartLossCause = (typeof PART_LOSS_CAUSES)[number];

/** An account of a mission that serves it no more (its part of the mission is lost). */
export interface LostPart {
  readonly accountId: string;
  readonly cause: PartLossCause;
  /** The accepted risks of that account (empty when the account is missing). */
  readonly uncovered: readonly RiskId[];
}

/** A mission as a reader sees it, with the accounts that serve it no more. */
export interface InspectedMission {
  readonly mission: MissionRecord;
  /** The accounts whose part is lost, in the mission's order; it serves through the others. */
  readonly lost: readonly LostPart[];
}

/** What a revocation did to the missions that were watched around it. */
export interface GroundsShift {
  /** The missions that lost an account by the act: they serve with the others. */
  readonly partsLost: readonly MissionRecord[];
}

/** The lost parts taken before a human act; `settle` compares them with the ones after it. */
export interface GroundsWatch {
  /** `actorId` is the human behind the act: every entry written names them. */
  settle(actorId: string): Promise<GroundsShift>;
}

export interface MissionGroundsDeps {
  readonly missions: Pick<MissionsRepo, 'listForAccount'>;
  readonly accounts: Pick<AccountsRepo, 'getById'>;
  /** The trail itself, not the `AuditWriter`: the write is conditional on its latest entry. */
  readonly audit: Pick<AuditRepo, 'appendUnlessLatest'>;
  readonly clock: Clock;
  readonly logger: Logger;
  /** Told of each mission that lost an account, once its entry is written (spec §4.2 bis). */
  readonly notifications?: Pick<NotificationEvents, 'missionAccountLost'>;
}

/** The part acts; the idempotent write compares within them (the second one is history). */
const PART_ACTS = ['mission-account-lost', 'mission-account-restored'] as const;

const NO_SHIFT: GroundsShift = { partsLost: [] };

/**
 * The rights a mission holds on one account: those of the labels it picks there (ADR
 * each-label-carries-its-rights-a-mission-picks-labels). What a lost part no longer covers.
 */
export function partitionOf(
  mission: Pick<MissionRecord, 'lines' | 'holdings'>,
  accountId: string,
): RiskId[] {
  const labels = new Set(
    mission.holdings.filter((h) => h.accountId === accountId).map((h) => h.id),
  );
  return [...new Set(mission.lines.filter((l) => labels.has(l.holdingId)).map((l) => l.riskId))];
}

export class MissionGrounds {
  constructor(private readonly deps: MissionGroundsDeps) {}

  /** The lost parts right now, in the mission's order of accounts. Reads only. */
  async check(mission: MissionRecord): Promise<LostPart[]> {
    const lost: LostPart[] = [];
    for (const selection of mission.accounts) {
      const account = await this.deps.accounts.getById(selection.accountId);
      if (!account) {
        lost.push({ accountId: selection.accountId, cause: 'account-missing', uncovered: [] });
      } else if (account.status === 'revoked') {
        lost.push({
          accountId: account.id,
          cause: 'account-revoked',
          uncovered: partitionOf(mission, account.id),
        });
      }
    }
    return lost;
  }

  /**
   * The mission with its lost parts. Only a mission the store holds as `active` is checked:
   * `revoked` and `expired` are stored facts, returned without a read.
   */
  async inspect(mission: MissionRecord): Promise<InspectedMission> {
    if (mission.status !== 'active') return { mission, lost: [] };
    return { mission, lost: await this.check(mission) };
  }

  /** Before an account is revoked: the missions that carry it. */
  async watchAccount(accountId: string): Promise<GroundsWatch> {
    const list = () => this.deps.missions.listForAccount(accountId);
    const since = toIso(this.deps.clock.now());
    const before = new Map<string, LostPart[]>();
    for (const mission of await list()) {
      if (mission.status === 'active') before.set(mission.id, await this.check(mission));
    }
    return {
      settle: async (actorId) => {
        if (before.size === 0) return NO_SHIFT;
        const partsLost: MissionRecord[] = [];
        // Listed again: a mission revoked during the act is no longer `active`,
        // and one issued during it was not watched.
        for (const mission of await list()) {
          const was = before.get(mission.id);
          if (!was || mission.status !== 'active') continue;
          const now = await this.check(mission);
          const newlyLost = now.filter((part) => !sameLoss(was, part));
          if (newlyLost.length === 0) continue;
          const entry = {
            before: { status: 'active', lost: partsOf(was) },
            after: { status: 'active', lost: partsOf(now), newly_lost: partsOf(newlyLost) },
          };
          if (await this.record(mission, actorId, entry, since)) {
            partsLost.push(mission);
            this.deps.notifications?.missionAccountLost(mission.id, actorId);
          }
        }
        return { partsLost };
      },
    };
  }

  // single-process only: watch → act → settle is not one transaction. Two acts under way at
  // once that both see one loss record it once (`AuditRepo.appendUnlessLatest` holds the
  // second entry back). With a second process or an asynchronous driver, replace with a store
  // transaction spanning the watch, the act and the settlement.
  /**
   * Writes the entry unless the mission's latest part entry is the same act and was written
   * since `watchedSince`: then another act recorded this very loss. Returns whether the entry
   * was written.
   */
  private async record(
    mission: MissionRecord,
    actorId: string,
    entry: { readonly before: Record<string, unknown>; readonly after: Record<string, unknown> },
    watchedSince: string,
  ): Promise<boolean> {
    const written = await this.deps.audit.appendUnlessLatest(
      {
        kind: 'admin',
        ts: toIso(this.deps.clock.now()),
        user_id: actorId,
        act: 'mission-account-lost',
        object: { type: 'mission', id: mission.id },
        before: entry.before,
        after: entry.after,
      },
      { among: PART_ACTS, since: watchedSince },
    );
    if (written === null) return false;
    this.deps.logger.warn('mission lost an account', {
      mission_id: mission.id,
      actor_id: actorId,
      before: entry.before,
      after: entry.after,
    });
    return true;
  }
}

/** The same account lost for the same cause. */
function sameLoss(parts: readonly LostPart[], part: LostPart): boolean {
  return parts.some((p) => p.accountId === part.accountId && p.cause === part.cause);
}

function partsOf(parts: readonly LostPart[]): Record<string, unknown>[] {
  return parts.map((part) => ({ account_id: part.accountId, cause: part.cause }));
}
