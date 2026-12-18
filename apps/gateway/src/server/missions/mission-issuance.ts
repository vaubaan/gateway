/**
 * A mission is previewed, issued with a first named token (`key of <email>`), drafted again from an
 * existing one and duplicated (spec §3.1, §3.2, §7.4). A mission picks accounts and labels;
 * the rights are the labels'. The mission service delegates these acts here; the shared reads
 * are `MissionLookups'`.
 */
import type { Subject } from '../authority';
import { policyEntryOf } from '../budget';
import { toIso } from '../store/clock';
import type { MissionRecord } from '../store/types';
import type { MissionDraft, MissionPreview } from '../../lib/missions/model';
import { previewDraft } from '../../lib/missions/preview';
import { mintMissionToken, type TokenMinter } from './token';
import { issueTokenTo, type IssuedSecret } from './token-issuer';
import { personalKeyName } from '../../lib/missions/token-name';
import type { MissionLookups } from './mission-lookups';
import type {
  MissionServiceDeps,
  IssueOptions,
  IssueResult,
  MissionIssuedAudit,
} from './mission-views';

const COPY_SUFFIX = ' (copy)';

function issuedAuditOf(mission: MissionRecord, tokenPrefix: string): MissionIssuedAudit {
  return {
    name: mission.name,
    accounts: mission.accounts.map((c) => ({
      account_id: c.accountId,
      label_ids: [...c.labelIds],
    })),
    policy: mission.lines.map(policyEntryOf),
    expires_at: mission.expiresAt,
    token_prefix: tokenPrefix,
  };
}

export class MissionIssuance {
  private readonly mint: TokenMinter;

  constructor(
    private readonly deps: MissionServiceDeps,
    private readonly lookups: MissionLookups,
  ) {
    this.mint = deps.mint ?? mintMissionToken;
  }

  /** What the mission would reach, with which rights, and whether it passes. Writes nothing. */
  async preview(user: Subject, draft: MissionDraft): Promise<MissionPreview> {
    const accounts = await this.lookups.issuanceContext(user);
    return previewDraft({ accounts, now: this.deps.clock.now() }, draft);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Issue, duplicate
  // ───────────────────────────────────────────────────────────────────────────

  async issue(
    user: Subject,
    draft: MissionDraft,
    options: IssueOptions = {},
  ): Promise<IssueResult> {
    const context = await this.lookups.issuanceContext(user);
    const preview = previewDraft({ accounts: context, now: this.deps.clock.now() }, draft);
    if (!preview.ok) return { ok: false, reason: 'refused', preview };
    const ceiling = await this.lookups.activeMissionCeiling();
    if (ceiling) return ceiling;

    const mission = await this.deps.store.missions.create({
      name: preview.name,
      creatorUserId: user.id,
      expiresAt: draft.expires_at === null ? null : new Date(draft.expires_at).toISOString(),
      issuedByMissionId: options.issuedBy?.missionId ?? null,
      accounts: preview.resolved.map((c) => ({ accountId: c.account_id, labelIds: c.label_ids })),
    });
    // The mission is born with one named token, the key of whoever issued it.
    const token = await this.issueFirstToken(mission);

    await this.deps.store.auditWriter.write({
      kind: 'admin',
      ts: toIso(this.deps.clock.now()),
      user_id: user.id,
      act: 'mission-issued',
      object: { type: 'mission', id: mission.id },
      before: null,
      after: issuedAuditOf(mission, token.prefix),
      via_mission_id: options.issuedBy?.missionId ?? null,
    });
    this.deps.logger.info('mission issued', {
      mission_id: mission.id,
      creator_id: user.id,
      accounts: mission.accounts.length,
      labels: mission.holdings.length,
      token_prefix: token.prefix,
      issued_by_mission_id: options.issuedBy?.missionId ?? null,
    });

    return {
      ok: true,
      mission,
      token: { secret: token.secret, prefix: token.prefix },
      kit: await this.lookups.kitOf(mission, { secret: token.secret }),
      preview,
    };
  }

  /**
   * The draft that re-issues an existing mission of the user: the same accounts and the
   * labels still on them, no expiry carried over (a past date would refuse the copy).
   * `null` when the user does not reach it.
   */
  async draftFrom(user: Subject, missionId: string): Promise<MissionDraft | null> {
    const mission = await this.lookups.reachedMission(user, missionId);
    if (!mission) return null;
    const accounts = mission.accounts.map((c) => {
      const sorting = this.deps.store.accountSorting.sortingOf(c.accountId);
      const picked = new Set(c.labelIds);
      return {
        account_id: c.accountId,
        labels: sorting.labels.filter((l) => picked.has(l.id)).map((l) => l.name),
      };
    });
    return { name: `${mission.name}${COPY_SUFFIX}`, accounts, expires_at: null };
  }

  /**
   * "Duplicate mission": re-issues the source's draft under the creator's *current*
   * authority (an account they no longer hold refuses the copy) and returns a new mission
   * with its own token and its own counters.
   */
  async duplicate(
    user: Subject,
    missionId: string,
    overrides: Partial<Pick<MissionDraft, 'name' | 'expires_at'>> = {},
    options: IssueOptions = {},
  ): Promise<IssueResult> {
    const draft = await this.draftFrom(user, missionId);
    if (!draft) return { ok: false, reason: 'not-found' };
    return this.issue(user, { ...draft, ...overrides }, options);
  }

  /** Mints and stores the mission's first token, named after its creator (`personalKeyName`). */
  private async issueFirstToken(mission: MissionRecord): Promise<IssuedSecret> {
    const creator = await this.deps.store.users.getById(mission.creatorUserId);
    return issueTokenTo(
      { missions: this.deps.store.missions, mint: this.mint },
      {
        missionId: mission.id,
        name: personalKeyName(creator?.email ?? mission.creatorUserId),
        createdBy: mission.creatorUserId,
      },
    );
  }
}
