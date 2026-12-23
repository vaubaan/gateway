import type {
  Iso,
  MissionAccountInput,
  MissionIssuerRecord,
  MissionRecord,
  MissionStatus,
  MissionTokenRecord,
  NewEvent,
} from '../../types.ts';
import type { EventScope } from '../mission-logs.ts';

export interface CreateMissionInput {
  readonly name: string;
  readonly creatorUserId: string;
  /** Where its quota periods start counting; defaults to the creation instant. */
  readonly periodAnchor?: Iso;
  /** The mission whose agent issued this one through its `vaubaan` account. */
  readonly issuedByMissionId?: string | null;
  /** Every account with the labels picked on it. */
  readonly accounts: readonly MissionAccountInput[];
}

export interface IssueTokenInput {
  readonly missionId: string;
  readonly prefix: string;
  readonly hash: string;
  readonly hashAlg: string;
  /** The token's name: unique among the mission's active tokens. */
  readonly name: string;
  /** The user who makes it: information, never a right. */
  readonly createdBy: string;
  /** When it stops working; absent or `null`: never. */
  readonly expiresAt?: Iso | null;
  /**
   * The token this one replaces ("Replace key"): its id. The old token is retired
   * (`rotated`) and the new one inserted under the same name in ONE transaction, so there
   * is no instant at which the name is free or two keys of it work. `name` must be that
   * token's name.
   */
  readonly replacing?: string;
}

export interface IssuedToken {
  readonly token: MissionTokenRecord;
  /** The token of the same name it replaced, now `rotated`; `null` for a new name. */
  readonly replaced: MissionTokenRecord | null;
}

/**
 * One token, named by its mission and its id together: no repository method reads or
 * changes a token by its id alone, so a caller that forgot to check the mission
 * reaches nothing (security audit 2026-10-31, L8). A token of another mission reads
 * as missing.
 */
export interface MissionTokenKey {
  readonly missionId: string;
  readonly tokenId: string;
}

export interface MissionsRepo {
  /**
   * The account's own top row (`topRef`, case aside: a GitHub repository) and every item
   * of it no longer found leave the account, with the mission rows naming them; each
   * holding with no label that named only such rows holds the unlabelled items instead.
   * The live row of `rootType` (the plugin's root type; `null` for a plugin with no
   * resource types) never goes: it is the account's root. One transaction; idempotent.
   */
  cleanGoneItems(
    accountId: string,
    topRef: string,
    rootType: string | null,
  ): Promise<{ readonly removed: number }>;
  /**
   * An edit of the mission (ADR mission-editable-after-issuance, amendment 2026-12-13): its
   * name, expiry, accounts and the labels picked on each. In one `BEGIN IMMEDIATE`
   * transaction: the mission is read again, and nothing is written (`null`) unless
   * `actorUserId` reaches it (`missionsReachedBy`), its stored status is not `revoked` and
   * `unchanged(mission)` holds. An expiry moved into the future (or removed) brings a
   * mission stored `expired` back to `active`. Open claims about a label the mission no
   * longer picks are closed (`refused`, `mission-changed`), and open requests for a label it
   * now holds (`refused`, resolution `moot`: no grant, nobody's answer); when the mission has
   * a mission log, `summary(requestsClosed)` is recorded.
   */
  edit(id: string, edit: MissionEditInput): Promise<MissionEditResult | null>;
  create(input: CreateMissionInput): Promise<MissionRecord>;
  /**
   * The accounts of an active mission: what the automatic refresh keeps current
   * whatever their status (the rules place the items found).
   */
  accountsHoldingLabels(): Promise<string[]>;
  getById(id: string): Promise<MissionRecord | null>;
  listForCreator(userId: string): Promise<MissionRecord[]>;
  /**
   * How many missions are active (not revoked). The figure is the instance profile's bucket
   * (spec §9), not an authority check.
   */
  countActive(): Promise<number>;
  /**
   * The missions this user reaches now (`missionsReachedBy`: an active user of every account
   * the mission holds; its creator for a mission holding none), oldest first.
   */
  listReachedBy(userId: string): Promise<MissionRecord[]>;
  /**
   * The missions this user does not reach although they are a user of at least one of the
   * accounts it holds: what they would see greyed out, with the accounts they miss.
   */
  listPartlyReachedBy(userId: string): Promise<MissionRecord[]>;
  listForAccount(accountId: string): Promise<MissionRecord[]>;
  /**
   * The missions of a reader's scope (`EventScope`: the ones they reach, or all)
   * that Activity's Overview shows: stored `active`, or with a call entry at or after
   * `calledSince`. Oldest first.
   */
  listInScope(scope: EventScope, calledSince: Iso): Promise<MissionRecord[]>;
  /**
   * The client behind each of these missions that was issued through the
   * management door, keyed by mission id. A mission issued in the interface
   * has no entry.
   */
  issuersOf(missionIds: readonly string[]): Promise<Map<string, MissionIssuerRecord>>;
  /**
   * `orphaned`, a former state, is never written: the type refuses it here, and the trigger
   * of migration 0007 refuses it in the table.
   */
  setStatus(id: string, status: MissionStatus): Promise<MissionRecord>;
  /**
   * Issues a named token. A name an active token of the mission already carries is refused
   * (`TokenNotIssuableError('name-taken')`) unless that token is the one `replacing` names,
   * which becomes `rotated` in the same transaction; the other tokens are untouched. A token
   * on a mission whose stored status is not `active` is refused too, read again inside the
   * transaction.
   */
  issueToken(input: IssueTokenInput): Promise<IssuedToken>;
  findTokenByPrefix(
    prefix: string,
  ): Promise<{ token: MissionTokenRecord; mission: MissionRecord } | null>;
  /** The token, if it belongs to that mission; `null` otherwise. */
  getToken(key: MissionTokenKey): Promise<MissionTokenRecord | null>;
  /** Every token of the mission, whatever its status, oldest first. */
  listTokens(missionId: string): Promise<MissionTokenRecord[]>;
  /** Revokes every non-retired token of the mission; returns how many were revoked. */
  revokeTokens(missionId: string): Promise<number>;
  /**
   * Revokes one active token of that mission; `null` (nothing written) when it is not
   * active, unknown, or another mission's.
   */
  revokeToken(key: MissionTokenKey): Promise<MissionTokenRecord | null>;
  /**
   * Records that the door authenticated a call with this token. Written at most once
   * per `granularitySeconds`: the column says "about when", not "exactly when", so a
   * busy agent does not turn every call into a write. Returns whether a row was written.
   */
  markTokenUsed(key: MissionTokenKey, granularitySeconds: number): Promise<boolean>;
}

/** What `MissionsRepo.edit` makes of a mission. */
export interface MissionEditInput {
  readonly actorUserId: string;
  /** The state the edit was judged against still stands; read inside the transaction. */
  readonly unchanged: (current: MissionRecord) => boolean;
  readonly name: string;
  /** Every account of the mission after the edit, with the labels picked on it. */
  readonly accounts: readonly MissionAccountInput[];
  /** The mission log's summary event of the edit, given how many requests it closed. */
  readonly summary: (requestsClosed: number) => NewEvent;
  /**
   * The version this edit restores (a rollback, spec §4.2 "History"): the version it
   * leaves says so. Absent for an ordinary edit.
   */
  readonly restoredFrom?: number;
  /**
   * The mission whose key made the edit through the `vaubaan` plugin, for the creator
   * (`actorUserId`): the version it leaves names that mission as its author. Absent
   * for an edit by the person.
   */
  readonly viaMissionId?: string;
}

export interface MissionEditResult {
  readonly before: MissionRecord;
  readonly mission: MissionRecord;
  /**
   * The open requests the edit closed: claims and approval requests about a label no longer
   * picked (`mission-changed`), and requests for a label the mission now holds (`moot`).
   */
  readonly closedRequests: readonly {
    readonly id: string;
    readonly sort: 'reset-counter' | 'approve-call' | 'add-label';
    readonly reason: 'mission-changed' | 'moot';
  }[];
}
