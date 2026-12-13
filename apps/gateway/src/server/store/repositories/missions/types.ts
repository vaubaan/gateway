import type {
  Iso,
  MissionAccountInput,
  MissionIssuerRecord,
  MissionMemberRecord,
  MissionRecord,
  MissionStatus,
  MissionTokenRecord,
  NewEvent,
  TokenHolderRecord,
} from '../../types.ts';
import type { EventScope } from '../mission-logs.ts';

export interface CreateMissionInput {
  readonly name: string;
  readonly creatorUserId: string;
  /** Where its quota periods start counting; defaults to the creation instant. */
  readonly periodAnchor?: Iso;
  readonly expiresAt?: Iso | null;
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
  /** Who the token belongs to. */
  readonly holder: TokenHolderRecord;
  /** The user who generates or creates it. */
  readonly createdBy: string;
  /** When it stops working; absent or `null`: never. */
  readonly expiresAt?: Iso | null;
  /**
   * A named token this one replaces (the creator's "Replace key" on a machine key):
   * its id. The old token is retired (`rotated`) and the new one inserted under the
   * same name in ONE transaction, so there is no instant at which the name is free
   * or two keys of it work. The holder must be that token's name.
   */
  readonly replacing?: string;
}

export interface AddedMember {
  readonly member: MissionMemberRecord;
  /** A working token that predated the membership, revoked with it; normally `null`. */
  readonly tokenRevoked: MissionTokenRecord | null;
}

export interface IssuedToken {
  readonly token: MissionTokenRecord;
  /** The holder's previous active token, now `rotated`; `null` for a first token. */
  readonly replaced: MissionTokenRecord | null;
}

export interface AddMemberInput {
  readonly missionId: string;
  readonly userId: string;
  readonly addedBy: string;
}

export interface RemovedMember {
  readonly member: MissionMemberRecord;
  /** The member's active token, revoked in the same transaction; `null` when they had none. */
  readonly tokenRevoked: MissionTokenRecord | null;
}

/** What the `missions.status` column may hold: every `MissionStatus` but the derived one. */
export type StoredMissionStatus = Exclude<MissionStatus, 'orphaned'>;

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
   * One transaction; idempotent.
   */
  cleanGoneItems(accountId: string, topRef: string): Promise<{ readonly removed: number }>;
  /**
   * The creator's edit of the mission (ADR mission-editable-after-issuance, amendment
   * 2026-12-13): its name, expiry, accounts and the labels picked on each. In one
   * `BEGIN IMMEDIATE` transaction: the mission is read again, and nothing is written
   * (`null`) unless `actorUserId` is its creator, its stored status is not `revoked` and
   * `unchanged(mission)` holds. An expiry moved into the future (or removed) brings a
   * mission stored `expired` back to `active`. Open claims about a label the mission no
   * longer picks are closed (`refused`, `mission-changed`); when the mission has a mission
   * log, `summary(requestsClosed)` is recorded.
   */
  edit(id: string, edit: MissionEditInput): Promise<MissionEditResult | null>;
  create(input: CreateMissionInput): Promise<MissionRecord>;
  /**
   * The accounts of a mission running at `now`: what the automatic refresh keeps current
   * whatever their status (the rules place the items found).
   */
  accountsHoldingLabels(now: string): Promise<string[]>;
  getById(id: string): Promise<MissionRecord | null>;
  listForCreator(userId: string): Promise<MissionRecord[]>;
  /**
   * How many missions are active at `now`: stored `active` and not past their
   * expiry. Orphaned ones are derived elsewhere and still counted here: the
   * figure is the instance profile's bucket (spec §9), not an authority check.
   */
  countActive(now: Iso): Promise<number>;
  /** The missions this user is a current member of (never the ones they created). */
  listForMember(userId: string): Promise<MissionRecord[]>;
  listForAccount(accountId: string): Promise<MissionRecord[]>;
  /**
   * The missions of a reader's scope (`EventScope`: created, current member of, or all)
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
   * `orphaned` is not a stored status (spec §2.3: derived from the creator's current
   * authority, never stored as a verdict): the type refuses it here, and the trigger of
   * migration 0007 refuses it in the table.
   */
  setStatus(id: string, status: StoredMissionStatus): Promise<MissionRecord>;
  setExpiresAt(id: string, expiresAt: Iso | null): Promise<MissionRecord>;
  /**
   * Issues a token to one holder. A member's previous active token becomes `rotated`
   * in the same transaction (at most one active token per member of a mission); the
   * tokens of the other holders are untouched. A named token whose name an active
   * token of the mission already carries is refused
   * (`TokenNotIssuableError('name-taken')`): a name identifies one token. So is a
   * token on a mission whose stored status is not `active`, or for a holder who is
   * not on the mission: both are read again inside the transaction.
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
   * Revokes every active member token this user holds on a mission they did not
   * create — the tokens of a deactivated member. Their tokens on their own missions
   * are left alone: those missions read `orphaned` by the derived rule and serve
   * again, same token, if the user is reactivated. Returns the revoked rows.
   */
  revokeMemberTokensOf(userId: string): Promise<MissionTokenRecord[]>;
  /**
   * Records that the door authenticated a call with this token. Written at most once
   * per `granularitySeconds`: the column says "about when", not "exactly when", so a
   * busy agent does not turn every call into a write. Returns whether a row was written.
   */
  markTokenUsed(key: MissionTokenKey, granularitySeconds: number): Promise<boolean>;

  /**
   * Gives a user access to the mission. Adding a removed member again clears
   * `removed_at` (their old token stays revoked). The creator is never a row: adding
   * them is refused (`InvariantError`). A member starts with no token: a working
   * member token of that user found on the mission is revoked in the same
   * transaction and returned (`tokenRevoked`), `null` when there was none.
   */
  addMember(input: AddMemberInput): Promise<AddedMember>;
  /**
   * Removes a current member and revokes their active token, in one transaction: there
   * is no instant at which a removed member still holds a working token. `null` when
   * the user is not a current member.
   */
  removeMember(missionId: string, userId: string): Promise<RemovedMember | null>;
  /** The member's row, removed or not; `null` when the user was never a member. */
  getMember(missionId: string, userId: string): Promise<MissionMemberRecord | null>;
  /** The current members, in the order they were added. Never the creator. */
  listMembers(missionId: string): Promise<MissionMemberRecord[]>;
}

/** What `MissionsRepo.edit` makes of a mission. */
export interface MissionEditInput {
  readonly actorUserId: string;
  /** The state the edit was judged against still stands; read inside the transaction. */
  readonly unchanged: (current: MissionRecord) => boolean;
  readonly name: string;
  readonly expiresAt: Iso | null;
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
  /** The open requests the edit made moot, now closed. */
  readonly closedRequests: readonly {
    readonly id: string;
    readonly kind: 'claim' | 'approval';
  }[];
}
