/**
 * The reads of the Missions pages (spec §4.2 "Missions"): the missions a user can read,
 * one mission's detail, and a stored mission as it stands now. The mission service
 * delegates these reads here.
 */
import type { Subject } from '../authority';
import type { MissionState } from '../budget';
import { accountsMissed } from '../store/reach';
import type { MissionRecord, MissionTokenRecord } from '../store/types';
import type { MissionIssuer } from '../../lib/missions/model';
import type { MissionLookups } from './mission-lookups';
import type {
  MissionServiceDeps,
  MissionAccess,
  MissionOverview,
  MissionDetail,
  UnreachedMission,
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
   * The missions the user reaches (an active user of every account each holds, spec §2.2),
   * newest first (spec §4.2 "Missions").
   */
  async list(user: Subject): Promise<MissionOverview[]> {
    const reached = await this.deps.store.missions.listReachedBy(user.id);
    const issuers = await this.issuersOf(reached);
    const overviews: MissionOverview[] = [];
    for (const mission of reached) {
      // The listing's SQL reads the rule; the rule has the last word.
      if (!(await this.lookups.reaches(user, mission))) continue;
      overviews.push(
        await this.overviewOf(
          await this.deps.grounds.inspect(mission),
          issuers.get(mission.id) ?? null,
        ),
      );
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
   * The missions the user does not reach although they are a user of at least one of their
   * accounts, newest first, each with the accounts they miss (spec §4.2 "Missions": "missions
   * I cannot reach"). An inactive user reads none.
   */
  async unreached(user: Subject): Promise<UnreachedMission[]> {
    const record = await this.deps.store.users.getById(user.id);
    if (record?.status !== 'active') return [];
    const mine = new Set(await this.deps.store.accountUsers.accountIdsOf(user.id));
    const listed: UnreachedMission[] = [];
    for (const mission of await this.deps.store.missions.listPartlyReachedBy(user.id)) {
      const missedIds = accountsMissed(mission, mine);
      // The listing's SQL reads the rule; the rule has the last word.
      if (missedIds.length === 0 || missedIds.length === mission.accounts.length) continue;
      const missed = [];
      for (const id of missedIds) {
        const account = await this.deps.store.accounts.getById(id);
        missed.push({
          id,
          display_name: account?.displayName ?? 'unknown account',
          service_label: account
            ? (this.deps.registry.get(account.service)?.plugin.displayName ?? account.service)
            : '',
        });
      }
      listed.push({
        id: mission.id,
        name: mission.name,
        state: (await this.lookups.stateOf(mission)).kind,
        missed,
        created_at: mission.createdAt,
      });
    }
    return listed.sort((a, b) =>
      a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0,
    );
  }

  /**
   * One mission, for a user who reaches it: its labels, rights and counters, and the kit
   * with the masked prefix of its oldest working token. The rights are the labels', read
   * now: they are changed on the account, never on the mission.
   */
  async get(user: Subject, missionId: string): Promise<MissionDetail | null> {
    const inspected = await this.lookups.access(user, missionId);
    if (!inspected) return null;
    const { mission } = inspected;
    const issuers = await this.issuersOf([mission]);
    const overview = await this.overviewOf(inspected, issuers.get(mission.id) ?? null);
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
    { mission, lost }: MissionAccess,
    issuedVia: MissionIssuer | null,
  ): Promise<MissionOverview> {
    const token = await this.firstWorkingToken(mission.id);
    const creator = await this.deps.store.users.getById(mission.creatorUserId);
    return {
      mission,
      creator: { id: mission.creatorUserId, email: creator?.email ?? null },
      state: await this.lookups.stateOf(mission),
      lost: lost.map((part) => ({ account_id: part.accountId, cause: part.cause })),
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
   * Overview of Activity reads the missions of a reader's scope): its state with the
   * period's remaining budget. Reads only; no authority check of the reader here.
   */
  async standing(
    mission: MissionRecord,
  ): Promise<{ readonly mission: MissionRecord; readonly state: MissionState }> {
    return { mission, state: await this.lookups.stateOf(mission) };
  }

  /** The mission's oldest active token, if any: the one its kit shows masked. */
  private async firstWorkingToken(missionId: string): Promise<MissionTokenRecord | null> {
    const tokens = await this.deps.store.missions.listTokens(missionId);
    return tokens.find((t) => t.status === 'active') ?? null;
  }
}
