import { InvariantError, NotFoundError, StoreError } from '../../errors.ts';
import type { MissionAccountInput, MissionRecord, MissionVersionStamp } from '../../types.ts';
import { parseEnum, type RepoContext } from '../context.ts';
import { STORED_MISSION_STATUSES } from '../enums.ts';
import type { Statement } from 'better-sqlite3';

import { createMissionLogPrimitives, type MissionLogPrimitives } from '../mission-logs.ts';
import { createVersionPrimitives, type VersionPrimitives } from '../mission-versions.ts';
import {
  COLUMNS,
  policyToRecord,
  type AccountRow,
  type MissionRow,
  type PolicyRow,
} from './rows.ts';

/** A mission picks a label another account holds, or one its own account does not have. */
export class LabelNotOfAccountError extends StoreError {
  override readonly code = 'store.label-not-of-account';

  constructor(
    readonly accountId: string,
    readonly labelId: string,
  ) {
    super(`label ${labelId} is not a label of account ${accountId}`);
  }
}

/** The statements and helpers the parts of the missions repository share. */
export interface MissionCore {
  readonly byId: Statement<[string], MissionRow>;
  readonly setExpiry: Statement<[string | null, string, string]>;
  readonly touch: Statement<[string, string]>;
  readonly missionLogs: MissionLogPrimitives;
  readonly versions: VersionPrimitives;
  readonly byPerson: (userId: string) => MissionVersionStamp['author'];
  readonly byGateway: MissionVersionStamp['author'];
  readonly toRecord: (row: MissionRow) => MissionRecord;
  readonly requireMission: (id: string) => MissionRecord;
  /**
   * Makes the mission's accounts and picked labels exactly `accounts`, inside the caller's
   * transaction: an account or a pick kept is not rewritten. Every label must be one of its
   * account's (`LabelNotOfAccountError`).
   */
  readonly writeAccounts: (missionId: string, accounts: readonly MissionAccountInput[]) => void;
}

export function createMissionCore(ctx: RepoContext): MissionCore {
  const { db } = ctx;
  const byId = db.prepare<[string], MissionRow>(`SELECT ${COLUMNS} FROM missions WHERE id = ?`);
  const insertAccount = db.prepare<[string, string]>(
    'INSERT OR IGNORE INTO mission_accounts (mission_id, account_id) VALUES (?, ?)',
  );
  const deleteAccount = db.prepare<[string, string]>(
    'DELETE FROM mission_accounts WHERE mission_id = ? AND account_id = ?',
  );
  const insertPick = db.prepare<[string, string, string]>(
    'INSERT OR IGNORE INTO mission_labels (mission_id, account_id, label_id) VALUES (?, ?, ?)',
  );
  const deletePick = db.prepare<[string, string]>(
    'DELETE FROM mission_labels WHERE mission_id = ? AND label_id = ?',
  );
  const labelAccount = db.prepare<[string], { account_id: string }>(
    'SELECT account_id FROM labels WHERE id = ?',
  );
  // The labels the mission holds (`mission_held_labels`, "open" included when it holds it), by
  // account then in the account's label order, as the engine numbers its holdings.
  const heldOf = db.prepare<[string], { label_id: string; account_id: string }>(
    `SELECT m.label_id, m.account_id FROM mission_held_labels m JOIN labels l ON l.id = m.label_id
     WHERE m.mission_id = ? ORDER BY m.account_id, l.created_at, l.id`,
  );
  // What the writer keeps itself: the picks of ordinary labels, and where "open" is left out.
  const picksOf = db.prepare<[string], { label_id: string; account_id: string }>(
    'SELECT label_id, account_id FROM mission_labels WHERE mission_id = ?',
  );
  const openLabelOf = db.prepare<[string], { id: string }>(
    "SELECT id FROM labels WHERE account_id = ? AND builtin = 'open'",
  );
  const leaveOpenOut = db.prepare<[string, string]>(
    'INSERT OR IGNORE INTO mission_open_left_out (mission_id, account_id) VALUES (?, ?)',
  );
  const takeOpenBack = db.prepare<[string, string]>(
    'DELETE FROM mission_open_left_out WHERE mission_id = ? AND account_id = ?',
  );
  // Risk order first, the order a policy was always read in; then account and label.
  const linesOf = db.prepare<[string], PolicyRow>(
    `SELECT g.label_id AS holding_id, g.risk_id, g.quota, g.rate_limit, g.rate_window_seconds,
            g.gate, g.period_seconds
     FROM label_rights g JOIN mission_held_labels m ON m.label_id = g.label_id
     WHERE m.mission_id = ? ORDER BY g.risk_id, m.account_id, g.label_id`,
  );
  const accountsOf = db.prepare<[string], AccountRow>(
    'SELECT account_id FROM mission_accounts WHERE mission_id = ? ORDER BY account_id',
  );
  const setExpiry = db.prepare<[string | null, string, string]>(
    'UPDATE missions SET expires_at = ?, updated_at = ? WHERE id = ?',
  );
  const touch = db.prepare<[string, string]>('UPDATE missions SET updated_at = ? WHERE id = ?');
  // The mission log's events belong to the mission logs repository: its primitives run here,
  // inside this repository's transaction.
  const missionLogs = createMissionLogPrimitives(ctx);
  // Every write that may move the configuration ends with `versions.recordSync`: one
  // version when something moved, none otherwise (migration 0039).
  const versions = createVersionPrimitives(ctx);
  const byPerson = (userId: string): MissionVersionStamp['author'] => ({ kind: 'person', userId });
  const byGateway: MissionVersionStamp['author'] = { kind: 'gateway' };

  function toRecord(row: MissionRow): MissionRecord {
    const held = heldOf.all(row.id);
    const next = new Map<string, number>();
    return {
      id: row.id,
      name: row.name,
      creatorUserId: row.creator_user_id,
      status: parseEnum(STORED_MISSION_STATUSES, row.status, 'missions.status'),
      periodAnchor: row.period_anchor,
      expiresAt: row.expires_at,
      issuedByMissionId: row.issued_by_mission_id,
      issuedViaClientName: row.issued_via_client_name,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      closedAt: row.closed_at,
      accounts: accountsOf.all(row.id).map((c) => ({
        accountId: c.account_id,
        labelIds: held.filter((p) => p.account_id === c.account_id).map((p) => p.label_id),
      })),
      holdings: held.map((r) => {
        const position = (next.get(r.account_id) ?? 0) + 1;
        next.set(r.account_id, position);
        return { id: r.label_id, accountId: r.account_id, position };
      }),
      lines: linesOf.all(row.id).map(policyToRecord),
    };
  }

  function requireMission(id: string): MissionRecord {
    const row = byId.get(id);
    if (!row) throw new NotFoundError('mission', id);
    return toRecord(row);
  }

  function writeAccounts(missionId: string, accounts: readonly MissionAccountInput[]): void {
    // Inside the caller's transaction: a mission with no account is refused, nothing written.
    if (accounts.length === 0) throw new InvariantError('a mission carries at least one account');
    // "open" is never written as a pick: what is kept is that the mission leaves it out
    // (migration 0064), so it follows the account's other labels.
    const openOf = new Map(accounts.map((a) => [a.accountId, openLabelOf.get(a.accountId)?.id]));
    const wanted = new Map(
      accounts.map((a) => [
        a.accountId,
        new Set(a.labelIds.filter((id) => id !== openOf.get(a.accountId))),
      ]),
    );
    for (const p of picksOf.all(missionId)) {
      if (!wanted.get(p.account_id)?.has(p.label_id)) deletePick.run(missionId, p.label_id);
    }
    for (const c of accountsOf.all(missionId)) {
      if (!wanted.has(c.account_id)) deleteAccount.run(missionId, c.account_id);
    }
    for (const account of accounts) {
      insertAccount.run(missionId, account.accountId);
      for (const labelId of account.labelIds) {
        if (labelAccount.get(labelId)?.account_id !== account.accountId) {
          throw new LabelNotOfAccountError(account.accountId, labelId);
        }
        if (labelId !== openOf.get(account.accountId)) {
          insertPick.run(missionId, account.accountId, labelId);
        }
      }
      const open = openOf.get(account.accountId);
      if (open !== undefined && account.labelIds.includes(open)) {
        takeOpenBack.run(missionId, account.accountId);
      } else if (open !== undefined) {
        leaveOpenOut.run(missionId, account.accountId);
      }
    }
  }

  return {
    byId,
    setExpiry,
    touch,
    missionLogs,
    versions,
    byPerson,
    byGateway,
    toRecord,
    requireMission,
    writeAccounts,
  };
}
