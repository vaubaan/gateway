/**
 * A mission closed for good, and who may close it (spec §2.3): `revoke` — with, on request,
 * the missions it prepared — by any user who reaches it; and the missions on an account its
 * users read. The mission service delegates these acts here.
 */
import type { MissionLogEventDetails } from '@vaubaan/shared';

import type { Subject } from '../authority';
import { toIso } from '../store/clock';
import type { AccountRecord, MissionRecord } from '../store/types';
import { rootWordOf } from '../accounts/level-scope';
import { sortingLabelWord, type MissionLookups } from './mission-lookups';
import type {
  MissionServiceDeps,
  IssueOptions,
  RevokeOptions,
  RevokeResult,
  MissionOnAccount,
} from './mission-views';

export class MissionClosing {
  constructor(
    private readonly deps: MissionServiceDeps,
    private readonly lookups: MissionLookups,
  ) {}

  /**
   * Every mission that carries an account, newest first, for a user of that
   * account now. Anyone else reads none. Read-only: the page of
   * the account lists them, so that its users know what removing a user or
   * disconnecting would stop.
   */
  async onAccount(user: Subject, accountId: string): Promise<MissionOnAccount[]> {
    const account = await this.deps.store.accounts.getById(accountId);
    if (!account || !(await this.isUserOf(user, account))) return [];
    const listed: MissionOnAccount[] = [];
    const labels = this.deps.store.accountSorting.sortingOf(accountId).labels;
    for (const stored of await this.deps.store.missions.listForAccount(accountId)) {
      const { mission, lost } = await this.deps.grounds.inspect(stored);
      const state = await this.lookups.stateOf(mission);
      const creator = await this.deps.store.users.getById(mission.creatorUserId);
      const selection = mission.accounts.find((c) => c.accountId === accountId);
      listed.push({
        id: mission.id,
        name: mission.name,
        creator: { id: mission.creatorUserId, label: creator?.email ?? 'unknown user' },
        state: state.kind,
        exhausted: state.kind === 'active' ? state.exhausted.length : 0,
        expires_at: mission.expiresAt,
        part_lost: lost.find((part) => part.accountId === accountId)?.cause ?? null,
        labels: labels
          .filter((label) => selection?.labelIds.includes(label.id))
          .map((label) =>
            sortingLabelWord(label, rootWordOf(this.deps.registry.get(account.service)?.plugin)),
          ),
        readable: await this.lookups.reaches(user, mission),
        created_at: mission.createdAt,
      });
    }
    return listed.sort((a, b) =>
      a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0,
    );
  }

  /**
   * The mission refuses everything from now on; every token is revoked. Idempotent.
   *
   * Who may (spec §2.3): a user who reaches it (`reaches`), and nobody else. A mission
   * acting through the `vaubaan` plugin acts for the user behind it only, and never
   * cascades.
   *
   * With `prepared`, the missions it prepared that `user` may close and that are not
   * revoked yet are revoked in the same act, each with its own entry naming this one
   * (`revoked_with`). A prepared mission carries no Vaubaan account, so prepares none:
   * the cascade is one level deep.
   */
  async revoke(
    user: Subject,
    missionId: string,
    options: RevokeOptions = {},
  ): Promise<RevokeResult> {
    const mission = await this.deps.store.missions.getById(missionId);
    // "Not found" for whoever does not reach it: they learn nothing about it.
    if (!mission || !(await this.lookups.reaches(user, mission))) {
      return { ok: false, reason: 'not-found' };
    }
    if (mission.status === 'revoked') {
      return { ok: true, mission, tokensRevoked: 0, preparedRevoked: [] };
    }
    const own = await this.revokeOne(user, mission, options, null);
    const preparedRevoked: string[] = [];
    if (options.prepared && !options.issuedBy) {
      for (const child of await this.preparedOpen(user, mission.id)) {
        await this.revokeOne(user, child, {}, mission.id);
        preparedRevoked.push(child.id);
      }
    }
    return { ok: true, mission: own.mission, tokensRevoked: own.tokensRevoked, preparedRevoked };
  }

  /**
   * The missions `missionId` prepared (`issued_by_mission_id`) that `user` reaches and
   * that are not revoked yet — those "Stop this mission" offers to stop with it. Empty
   * for anyone who does not reach `missionId`.
   */
  async preparedOpen(user: Subject, missionId: string): Promise<readonly MissionRecord[]> {
    const parent = await this.deps.store.missions.getById(missionId);
    if (!parent || !(await this.lookups.reaches(user, parent))) return [];
    const open: MissionRecord[] = [];
    for (const mission of await this.deps.store.missions.listReachedBy(user.id)) {
      if (mission.issuedByMissionId !== missionId) continue;
      if (mission.status !== 'revoked') open.push(mission);
    }
    return open;
  }

  /** One revocation: status, tokens, its entry, its event, its notification. */
  private async revokeOne(
    user: Subject,
    mission: MissionRecord,
    options: IssueOptions,
    revokedWith: string | null,
  ): Promise<{ mission: MissionRecord; tokensRevoked: number }> {
    const revoked = await this.deps.store.missions.setStatus(mission.id, 'revoked');
    const tokensRevoked = await this.deps.store.missions.revokeTokens(mission.id);
    await this.deps.store.auditWriter.write({
      kind: 'admin',
      ts: toIso(this.deps.clock.now()),
      user_id: user.id,
      act: 'mission-revoked',
      object: { type: 'mission', id: mission.id },
      before: { status: mission.status },
      after: {
        status: revoked.status,
        tokens_revoked: tokensRevoked,
        // Stopped with the mission that prepared it.
        ...(revokedWith ? { revoked_with: revokedWith } : {}),
      },
      via_mission_id: options.issuedBy?.missionId ?? null,
    });
    await this.recordEvent(mission.id, user.id, {
      kind: 'revocation',
      details: { tokens_revoked: tokensRevoked },
    });
    this.deps.logger.info('mission revoked', {
      mission_id: mission.id,
      via_mission_id: options.issuedBy?.missionId ?? null,
      ...(revokedWith ? { revoked_with: revokedWith } : {}),
    });
    this.deps.notifications?.missionRevoked(mission.id, user.id);
    return { mission: revoked, tokensRevoked };
  }

  /** The one definition of "a user of the account now": the authority's (`basis: 'user'`). */
  private async isUserOf(user: Subject, account: AccountRecord): Promise<boolean> {
    return (await this.deps.authority.authorityOf(user, account)).basis === 'user';
  }

  /** Mission log events exist only once the mission log does (born on the first call). */
  private async recordEvent(
    missionId: string,
    actorUserId: string,
    event: Extract<MissionLogEventDetails, { kind: 'rotation' | 'revocation' }>,
  ): Promise<void> {
    const missionLog = await this.deps.store.missionLogs.getByMission(missionId);
    if (!missionLog) return;
    await this.deps.store.missionLogs.recordEvent(missionLog.id, { ...event, actorUserId });
  }
}
