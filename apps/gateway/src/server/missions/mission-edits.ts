/**
 * A mission's creator edits it, previews the edit, reads its versions and restores one
 * (spec §4.3, versions: ADR mission-versions-kept-with-the-mission). The mission service
 * delegates these five acts here; the lookups they share are `MissionLookups` (`MissionEditHost`).
 */
import type { Subject } from '../authority';
import { isFinalLoss } from '../authority';
import { revivesEndedMission } from '../limits';
import { toIso } from '../store/clock';
import type { MissionAccountInput, MissionRecord, MissionVersionRecord } from '../store/types';
import {
  auditOfChanges,
  changeSummaryOf,
  draftOfSnapshot,
  hasChanges,
  judgeEdit,
  type EditJudgement,
  type MissionSnapshot,
  type MissionSnapshotAccount,
} from '../../lib/missions/mission-edit';
import { judgeRestore, type ConfigNames, type RestoreDropped } from '../../lib/missions/versions';
import {
  historyViewOf,
  type HistoryWords,
  type MissionHistoryView,
  type RestoreResult,
} from './history';
import type {
  IssueOptions,
  MissionEditView,
  EditPreviewResult,
  EditResult,
  MissionServiceDeps,
} from './mission-views';
import { parseMissionDraft } from './draft-schema';
import type { MissionDraft } from '../../lib/missions/model';
import { revisionOf } from '../../lib/missions/mission-edit';
import { editBlockedBy } from './edit-blocked';
import { rootWordOf } from '../accounts/level-scope';
import { sortingLabelWord } from './mission-lookups';
import { storeRefusalIssue } from './store-refusals';
import type { MissionLookups } from './mission-lookups';

/** The body of an edit: the edited draft and the revision it was made from. */
function parseEditBody(
  raw: unknown,
):
  | { readonly ok: true; readonly draft: MissionDraft; readonly revision: string }
  | { readonly ok: false; readonly problems: readonly string[] } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, problems: ['The edit is an object { draft, revision }.'] };
  }
  const body = raw as Record<string, unknown>;
  const extra = Object.keys(body).filter((key) => key !== 'draft' && key !== 'revision');
  if (extra.length > 0) {
    return { ok: false, problems: [`Unexpected field(s): ${extra.join(', ')}.`] };
  }
  if (
    typeof body.revision !== 'string' ||
    body.revision.length === 0 ||
    body.revision.length > 64
  ) {
    return { ok: false, problems: ['revision: the revision the edit was made from.'] };
  }
  const parsed = parseMissionDraft(body.draft);
  if (!parsed.ok) return { ok: false, problems: parsed.problems.map((p) => `draft.${p}`) };
  return { ok: true, draft: parsed.draft, revision: body.revision };
}

/** The revision of a stored mission, computed without IO (inside a store transaction too). */
function revisionOfRecord(mission: MissionRecord): string {
  return revisionOf({
    name: mission.name,
    expires_at: mission.expiresAt,
    accounts: mission.accounts.map((c) => ({ account_id: c.accountId, label_ids: c.labelIds })),
  });
}

/** What the edits read of the mission lookups: the lookups every act of a creator shares. */
export type MissionEditHost = Pick<
  MissionLookups,
  'issuanceContext' | 'ownMission' | 'ownInspected' | 'access' | 'activeMissionCeiling'
>;

/** `MissionEdits.judgeLabelGrant`: the creator's edit a validator's yes would make. */
export type LabelGrantJudgement =
  | {
      readonly ok: true;
      /** Every account of the mission after the yes, with its picks: `writeAccounts`' input. */
      readonly accounts: readonly MissionAccountInput[];
      /** The mission is still the one judged; read inside the deciding transaction. */
      readonly unchanged: (current: MissionRecord) => boolean;
    }
  | { readonly ok: false; readonly code: 'label-gone' | 'edit-refused'; readonly message: string };

export class MissionEdits {
  constructor(
    private readonly deps: MissionServiceDeps,
    private readonly host: MissionEditHost,
  ) {}

  /** The mission as everything an edit may move: its name, end, accounts and labels. */
  private async snapshotOf(mission: MissionRecord): Promise<MissionSnapshot> {
    const accounts: MissionSnapshotAccount[] = [];
    for (const c of mission.accounts) {
      const account = await this.deps.store.accounts.getById(c.accountId);
      const picked = new Set(c.labelIds);
      accounts.push({
        account_id: c.accountId,
        service: account?.service ?? '',
        display_name: account?.displayName ?? c.accountId,
        labels: this.deps.store.accountSorting
          .sortingOf(c.accountId)
          .labels.filter((label) => picked.has(label.id))
          .map((label) => ({
            id: label.id,
            name: label.name,
            word: sortingLabelWord(
              label,
              rootWordOf(this.deps.registry.get(account?.service ?? '')?.plugin),
            ),
          })),
      });
    }
    return { name: mission.name, expires_at: mission.expiresAt, accounts };
  }

  /**
   * What the creator's edit form starts from: the mission as a snapshot and as a
   * draft, and its revision. `null` ("not found") for anyone but the creator.
   */
  async editView(user: Subject, missionId: string): Promise<MissionEditView | null> {
    const inspected = await this.host.ownInspected(user, missionId);
    if (!inspected) return null;
    const { mission, lost } = inspected;
    const snapshot = await this.snapshotOf(mission);
    return {
      mission,
      snapshot,
      draft: draftOfSnapshot(snapshot),
      revision: revisionOfRecord(mission),
      blocked: editBlockedBy(mission),
      lost: lost.map((part) => ({
        account_id: part.accountId,
        cause: part.cause,
        final: isFinalLoss(part.cause),
      })),
    };
  }

  /** The judgement of an edit against the mission as it stands. */
  private async judged(user: Subject, missionId: string, raw: unknown) {
    const mission = await this.host.ownMission(user, missionId);
    if (!mission) return { ok: false as const, reason: 'not-found' as const };
    const blocked = editBlockedBy(mission);
    if (blocked) return { ok: false as const, reason: 'inactive' as const, state: blocked };
    const body = parseEditBody(raw);
    if (!body.ok) {
      return { ok: false as const, reason: 'invalid-edit' as const, problems: body.problems };
    }
    const snapshot = await this.snapshotOf(mission);
    const accounts = await this.host.issuanceContext(user);
    const judgement = judgeEdit({ accounts, now: this.deps.clock.now() }, snapshot, body.draft);
    return {
      ok: true as const,
      mission,
      snapshot,
      judgement,
      asked: body.revision,
      revision: revisionOfRecord(mission),
    };
  }

  /**
   * A validator's yes to a request for one more label (spec §3.3 bis), judged as the
   * creator's own edit would be: the mission as it stands plus that label (and its account,
   * should the mission not hold it), through `judgeEdit` under the creator's authority now.
   * No check of its own: what the creator could not add, a yes does not add. Writes nothing;
   * the request's decision writes `accounts` while `unchanged` holds.
   */
  async judgeLabelGrant(
    missionId: string,
    accountId: string,
    labelId: string,
  ): Promise<LabelGrantJudgement> {
    const stored = await this.deps.store.missions.getById(missionId);
    if (!stored) return { ok: false, code: 'edit-refused', message: 'The mission is gone.' };
    const creator = { id: stored.creatorUserId };
    const mission = await this.host.ownMission(creator, missionId);
    if (!mission) return { ok: false, code: 'edit-refused', message: 'The mission is gone.' };
    if (editBlockedBy(mission)) {
      return { ok: false, code: 'edit-refused', message: 'The mission cannot be edited any more.' };
    }
    const label = this.deps.store.accountSorting
      .sortingOf(accountId)
      .labels.find((l) => l.id === labelId);
    if (!label) {
      return { ok: false, code: 'label-gone', message: 'The label was deleted since.' };
    }
    const snapshot = await this.snapshotOf(mission);
    const draft = draftOfSnapshot(snapshot);
    const context = await this.host.issuanceContext(creator);
    // The labels the account offers now: a pick it no longer offers ("account" on an account
    // of one resource, picked before) goes with the yes rather than refusing it.
    const offered = new Set(
      context.find((c) => c.id === accountId)?.labels.map((l) => l.name) ?? [],
    );
    const held = draft.accounts.some((c) => c.account_id === accountId);
    const accounts = held
      ? draft.accounts.map((c) =>
          c.account_id === accountId
            ? { ...c, labels: [...(c.labels ?? []).filter((n) => offered.has(n)), label.name] }
            : c,
        )
      : [...draft.accounts, { account_id: accountId, labels: [label.name] }];
    const judgement = judgeEdit({ accounts: context, now: this.deps.clock.now() }, snapshot, {
      ...draft,
      accounts,
    });
    if (!judgement.ok) {
      const message = judgement.issues.map((issue) => issue.message).join(' ');
      return { ok: false, code: 'edit-refused', message };
    }
    const revision = revisionOfRecord(mission);
    return {
      ok: true,
      accounts: judgement.after.accounts.map((c) => ({
        accountId: c.account_id,
        labelIds: c.labels.map((l) => l.id),
      })),
      unchanged: (current) => revisionOfRecord(current) === revision,
    };
  }

  /** What an edit would change, or why it would be refused. Writes nothing. */
  async previewEdit(user: Subject, missionId: string, raw: unknown): Promise<EditPreviewResult> {
    const judged = await this.judged(user, missionId, raw);
    if (!judged.ok) return judged;
    const { judgement } = judged;
    return {
      ok: judgement.ok,
      issues: judgement.issues,
      notices: judgement.notices,
      changes: judgement.changes,
      revision: judged.revision,
    };
  }

  /**
   * The creator edits the mission after issuance — its name, end, accounts and the labels
   * picked on each (ADR mission-editable-after-issuance): `{ draft, revision }`, the edited
   * draft and the revision of the mission it was made from. Creator only — anyone
   * else is "not found". Through the `vaubaan` plugin (`options.issuedBy`) the
   * calling mission acts for its creator: the version it leaves names that mission
   * as its author and the audit entry carries `via_mission_id` (ADR
   * platform-management-is-a-plugin-on-the-execution-door, amendment 2026-11-16).
   * Revoked and orphaned missions are not edited; an expired one is.
   *
   * Judged by issuance's own check on what moves (`judgeEdit`): the creation's preview
   * under the creator's authority now, its issues kept when they are about something
   * the edit moves. Applied at once, in one store transaction (`MissionsRepo.edit`),
   * to the same token, session and counters; claims about a label no longer picked are closed.
   * One `mission-changed` audit entry; an edit that moves nothing writes nothing.
   *
   * Between the authority check and the write, the creator's authority may go: the
   * mission then reads `orphaned` and serves nothing, as an issuance racing the same
   * revocation would.
   */
  async edit(
    user: Subject,
    missionId: string,
    raw: unknown,
    options: IssueOptions = {},
  ): Promise<EditResult> {
    const judged = await this.judged(user, missionId, raw);
    if (!judged.ok) return judged;
    const { mission, snapshot, judgement, revision } = judged;
    if (judged.asked !== revision) return { ok: false, reason: 'conflict' };
    if (!judgement.ok) {
      return { ok: false, reason: 'refused', issues: judgement.issues, changes: judgement.changes };
    }
    return this.writeEdit(user, mission, snapshot, judgement, revision, {
      ...(options.issuedBy ? { viaMissionId: options.issuedBy.missionId } : {}),
    });
  }

  /**
   * Writes a judged edit (an ordinary one, or a rollback's with `restoredFrom`): one
   * store transaction, which leaves one version of the mission when something moved,
   * then one `mission-changed` audit entry. An edit that moves nothing writes nothing.
   */
  private async writeEdit(
    user: Subject,
    mission: MissionRecord,
    snapshot: MissionSnapshot,
    judgement: EditJudgement,
    revision: string,
    stamp: { readonly restoredFrom?: number; readonly viaMissionId?: string } = {},
  ): Promise<EditResult> {
    const { restoredFrom, viaMissionId } = stamp;
    const { after, changes } = judgement;
    if (!hasChanges(changes)) return { ok: true, mission, changes, requests_closed: [] };
    if (revivesEndedMission(mission, after.expires_at, this.deps.clock.now())) {
      const ceiling = await this.host.activeMissionCeiling();
      if (ceiling) return ceiling;
    }

    let written: Awaited<ReturnType<typeof this.deps.store.missions.edit>>;
    try {
      written = await this.deps.store.missions.edit(mission.id, {
        actorUserId: user.id,
        ...(restoredFrom !== undefined ? { restoredFrom } : {}),
        ...(viaMissionId !== undefined ? { viaMissionId } : {}),
        unchanged: (current) => revisionOfRecord(current) === revision,
        name: after.name,
        expiresAt: after.expires_at,
        accounts: after.accounts.map((c) => ({
          accountId: c.account_id,
          labelIds: c.labels.map((l) => l.id),
        })),
        summary: (closed) => ({
          kind: 'mission-changed',
          actorUserId: user.id,
          details: changeSummaryOf(changes, closed),
        }),
      });
    } catch (err) {
      // A store check the judgement passed: said to the creator, never a 500.
      const issue = storeRefusalIssue(err, snapshot);
      if (!issue) throw err;
      this.deps.logger.warn('mission edit refused by the store', {
        mission_id: mission.id,
        error: err instanceof Error ? err.name : 'unknown',
        code: issue.code,
      });
      return { ok: false, reason: 'refused', issues: [issue], changes };
    }
    if (!written) return { ok: false, reason: 'conflict' };
    const closed = written.closedRequests.map((r) => r.id);
    const audit = auditOfChanges(snapshot, after, changes);
    await this.deps.store.auditWriter.write({
      kind: 'admin',
      ts: toIso(this.deps.clock.now()),
      user_id: user.id,
      act: 'mission-changed',
      object: { type: 'mission', id: mission.id },
      before: audit.before,
      after: {
        ...audit.after,
        requests_closed: closed,
        ...(restoredFrom !== undefined ? { restored_from: restoredFrom } : {}),
      },
      via_mission_id: viaMissionId ?? null,
    });
    for (const request of written.closedRequests) {
      this.deps.notifications?.requestAnswered({
        requestId: request.id,
        missionId: mission.id,
        request: request.kind,
        state: 'refused',
      });
    }
    this.deps.logger.info(restoredFrom === undefined ? 'mission edited' : 'mission restored', {
      mission_id: mission.id,
      ...(viaMissionId !== undefined ? { via_mission_id: viaMissionId } : {}),
      ...(restoredFrom !== undefined ? { restored_from: restoredFrom } : {}),
      accounts_added: changes.accounts_added.length,
      accounts_removed: changes.accounts_removed.length,
      labels_changed: changes.labels.length,
      requests_closed: closed.length,
    });
    return { ok: true, mission: written.mission, changes, requests_closed: closed };
  }

  // ───────────────────────────────────────────────────────────────────────────
  // History and rollback (spec §4.2 "History")
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * The versions of the mission's configuration, newest first, worded: to its creator
   * and its current members (`access`); `null` ("not found") to anyone else.
   * `restorable` says whether this reader may restore a past version now — the rule of
   * an edit: the creator, on a mission neither revoked nor orphaned.
   */
  async history(user: Subject, missionId: string): Promise<MissionHistoryView | null> {
    const access = await this.host.access(user, missionId);
    if (!access) return null;
    const records = await this.deps.store.missionVersions.list(missionId);
    const words = await this.historyWords(records);
    return historyViewOf(records, words, {
      restorable: access.role === 'creator' && editBlockedBy(access.mission) === null,
    });
  }

  /**
   * "Restore this version": the creator brings a past version of the configuration
   * back, as an edit judged against the mission now (`judgeRestore`, `judgeEdit`):
   * bounded by their authority today — an account they no longer hold, or a label removed
   * from its account since, is left out, and said in `dropped`; an end already past keeps the
   * current one. Written as an edit, which leaves a NEW version (cause `rollback`,
   * restored from `number`): history is never rewritten. Keys, teammates and counters
   * are untouched. A version that is already the configuration writes nothing
   * (`version: null`).
   */
  async restore(user: Subject, missionId: string, number: number): Promise<RestoreResult> {
    const mission = await this.host.ownMission(user, missionId);
    if (!mission) return { ok: false, reason: 'not-found' };
    const blocked = editBlockedBy(mission);
    if (blocked) return { ok: false, reason: 'inactive', state: blocked };
    const version = await this.deps.store.missionVersions.get(missionId, number);
    if (!version) return { ok: false, reason: 'not-found' };
    const snapshot = await this.snapshotOf(mission);
    const accounts = await this.host.issuanceContext(user);
    const restored = judgeRestore(
      { accounts, now: this.deps.clock.now() },
      snapshot,
      version.config,
    );
    const dropped = await this.droppedWords(restored.dropped, number);
    if (!restored.judgement.ok) {
      return { ok: false, reason: 'refused', issues: restored.judgement.issues, dropped };
    }
    const written = await this.writeEdit(
      user,
      mission,
      snapshot,
      restored.judgement,
      revisionOfRecord(mission),
      { restoredFrom: number },
    );
    if (!written.ok) return written.reason === 'refused' ? { ...written, dropped } : written;
    if (!hasChanges(written.changes)) {
      return { ok: true, mission: written.mission, version: null, restored_from: number, dropped };
    }
    const [latest] = await this.deps.store.missionVersions.list(missionId);
    return {
      ok: true,
      mission: written.mission,
      version: latest?.number ?? null,
      restored_from: number,
      dropped,
    };
  }

  /** The names the history is worded with: people, missions, accounts and their labels. */
  private async historyWords(records: readonly MissionVersionRecord[]): Promise<HistoryWords> {
    const people = new Map<string, string>();
    const missions = new Map<string, string>();
    for (const record of records) {
      const author = record.author;
      if (author.kind !== 'gateway' && author.userId && !people.has(author.userId)) {
        const person = await this.deps.store.users.getById(author.userId);
        people.set(author.userId, person?.email ?? 'a former user');
      }
      if (author.kind === 'mission' && !missions.has(author.missionId)) {
        const issuer = await this.deps.store.missions.getById(author.missionId);
        missions.set(author.missionId, issuer?.name ?? 'a mission');
      }
    }
    const accountIds = [
      ...new Set(records.flatMap((r) => r.config.accounts.map((c) => c.account_id))),
    ];
    return {
      personOf: (userId) => people.get(userId) ?? 'a former user',
      missionOf: (missionId) => missions.get(missionId) ?? 'a mission',
      names: await this.configNames(accountIds),
    };
  }

  /** The accounts and their labels as they read now, for the words of a configuration. */
  private async configNames(accountIds: readonly string[]): Promise<ConfigNames> {
    const accounts = new Map<string, { service: string; display_name: string }>();
    const labels = new Map<string, { name: string; word: string }>();
    for (const id of accountIds) {
      const account = await this.deps.store.accounts.getById(id);
      if (!account) continue;
      accounts.set(id, { service: account.service, display_name: account.displayName });
      for (const label of this.deps.store.accountSorting.sortingOf(id).labels) {
        labels.set(label.id, {
          name: label.name,
          word: sortingLabelWord(
            label,
            rootWordOf(this.deps.registry.get(account.service)?.plugin),
          ),
        });
      }
    }
    return {
      account: (accountId) => accounts.get(accountId),
      label: (_accountId, labelId) => labels.get(labelId),
    };
  }

  /** What a restore left out, in sentences. */
  private async droppedWords(dropped: RestoreDropped, number: number): Promise<string[]> {
    const lines: string[] = [];
    const accountName = async (id: string) =>
      (await this.deps.store.accounts.getById(id))?.displayName ?? 'an account removed since';
    for (const id of dropped.accounts) {
      lines.push(`${await accountName(id)} is left out: you no longer hold it, or it was revoked.`);
    }
    for (const l of dropped.labels) {
      lines.push(
        `A label of ${await accountName(l.account_id)} is left out: it was removed from the account since.`,
      );
    }
    if (dropped.expiry_kept) {
      lines.push(`The end of version ${number} has passed: the current end is kept.`);
    }
    return lines;
  }
}
