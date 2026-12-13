/**
 * The reads of the Missions pages (spec §4.2 "Missions"): the missions a user can read,
 * one mission's detail, and a stored mission as it stands now. The mission service
 * delegates these reads here.
 */
import type { Subject } from '../authority';
import { isFinalLoss } from '../authority';
import type { MissionState } from '../budget';
import type { MissionRecord, MissionTokenRecord } from '../store/types';
import type { MissionIssuer } from '../../lib/missions/model';
import type { MissionLookups } from './mission-lookups';
import type {
  MissionServiceDeps,
  MissionAccess,
  MissionOverview,
  MissionDetail,
} from './mission-views';

export class MissionReads {
  constructor(
    private readonly deps: MissionServiceDeps,
    private readonly lookups: MissionLookups,
  ) {}

  // ───────────────────────────────────────────────────────────────────────────
  // Reads for the Missions pages
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * The missions the user can read, newest first: the ones they created
   * (`role: 'creator'`) and the ones shared with them as a member
   * (`role: 'member'`, spec §4.2 "Missions").
   */
  async list(user: Subject): Promise<MissionOverview[]> {
    const created = await this.deps.store.missions.listForCreator(user.id);
    const shared = (await this.isActiveUser(user.id))
      ? await this.deps.store.missions.listForMember(user.id)
      : [];
    const issuers = await this.issuersOf(created);
    const overviews: MissionOverview[] = [];
    for (const [role, missions] of [
      ['creator', created],
      ['member', shared],
    ] as const) {
      for (const mission of missions) {
        // The listing's SQL selects the current member rows; the rule has the last word.
        if (role === 'member' && (await this.lookups.membershipOf(mission, user.id)) !== 'member') {
          continue;
        }
        overviews.push(
          await this.overviewOf(
            { ...(await this.deps.grounds.inspect(mission)), role },
            user,
            issuers.get(mission.id) ?? null,
          ),
        );
      }
    }
    // Newest first: the mission just issued is the one the creator looks for.
    return overviews.sort((a, b) =>
      a.mission.createdAt < b.mission.createdAt
        ? 1
        : a.mission.createdAt > b.mission.createdAt
          ? -1
          : 0,
    );
  }

  /**
   * One mission, for its creator or for a current member (spec §0: a member "can read it").
   * A member reads the same labels, rights and counters, and the kit with their own
   * token's prefix; they edit nothing (every mutation of this service answers `not-found`
   * to anyone but the creator). The rights are the labels', read now: they are changed on
   * the account, never on the mission.
   */
  async get(user: Subject, missionId: string): Promise<MissionDetail | null> {
    const inspected = await this.lookups.access(user, missionId);
    if (!inspected) return null;
    const { mission } = inspected;
    const issuers = await this.issuersOf([mission]);
    const overview = await this.overviewOf(inspected, user, issuers.get(mission.id) ?? null);
    const accounts = await this.lookups.detailAccounts(mission, inspected.lost, overview.state);
    return {
      ...overview,
      accounts,
      policy: accounts.flatMap((c) => c.labels.flatMap((label) => label.rights)),
      kit: overview.token
        ? await this.lookups.kitOf(mission, { prefix: overview.token.prefix }, accounts)
        : null,
    };
  }

  private async overviewOf(
    { mission, orphan, lost, role }: MissionAccess,
    reader: Subject,
    issuedVia: MissionIssuer | null,
  ): Promise<MissionOverview> {
    const token = await this.ownToken(mission.id, reader.id);
    const creator = await this.deps.store.users.getById(mission.creatorUserId);
    return {
      mission,
      role,
      creator: { id: mission.creatorUserId, email: creator?.email ?? null },
      state: await this.lookups.stateOf(mission),
      orphan: orphan && {
        cause: orphan.cause,
        account_id: orphan.accountId,
        uncovered: [...orphan.uncovered],
      },
      lost: lost.map((part) => ({
        account_id: part.accountId,
        cause: part.cause,
        final: isFinalLoss(part.cause),
      })),
      token: token ? { prefix: token.prefix, created_at: token.createdAt } : null,
      issued_via: issuedVia,
    };
  }

  /**
   * Who prepared the missions of the list: the issuing mission (its name read
   * now) or, for a mission issued before migration 0035, the app. One read, and
   * none at all when every mission of the list was issued by a person.
   */
  private async issuersOf(missions: readonly MissionRecord[]): Promise<Map<string, MissionIssuer>> {
    const prepared = missions
      .filter((m) => m.issuedByMissionId !== null || m.issuedViaClientName !== null)
      .map((m) => m.id);
    const issuers = new Map<string, MissionIssuer>();
    if (prepared.length === 0) return issuers;
    for (const [missionId, issuer] of await this.deps.store.missions.issuersOf(prepared)) {
      issuers.set(missionId, {
        mission_id: issuer.issuedByMissionId,
        mission_name: issuer.issuedByMissionName,
        client_name: issuer.clientName,
      });
    }
    return issuers;
  }

  /**
   * A stored mission as it stands now, for a reader the caller already scoped (the
   * Overview of Activity reads the missions of a reader's scope): its derived status
   * (`orphaned` while its authority is missing) and its state with the period's
   * remaining budget. Reads only; no authority check of the reader here.
   */
  async standing(
    stored: MissionRecord,
  ): Promise<{ readonly mission: MissionRecord; readonly state: MissionState }> {
    const { mission } = await this.deps.grounds.inspect(stored);
    return { mission, state: await this.lookups.stateOf(mission) };
  }

  /** The active member token this user holds on the mission, if any. */
  private async ownToken(missionId: string, userId: string): Promise<MissionTokenRecord | null> {
    const tokens = await this.deps.store.missions.listTokens(missionId);
    return (
      tokens.find(
        (t) => t.status === 'active' && t.holder.kind === 'member' && t.holder.userId === userId,
      ) ?? null
    );
  }

  private async isActiveUser(userId: string): Promise<boolean> {
    return (await this.deps.store.users.getById(userId))?.status === 'active';
  }
}
