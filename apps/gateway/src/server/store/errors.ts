/**
 * Store errors. Every error the repositories raise on purpose derives from `StoreError`
 * so callers can tell a domain violation from a driver failure.
 */

import { GatewayError } from '../logging/gateway-error.ts';

export class StoreError extends GatewayError {
  override readonly code: string = 'store.error';

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

export class NotFoundError extends StoreError {
  override readonly code = 'store.not-found';

  constructor(
    readonly entity: string,
    readonly id: string,
  ) {
    super(`${entity} not found: ${id}`);
  }
}

/** A risk id that is not in the loaded catalog was about to be persisted. */
export class UnknownRiskIdError extends StoreError {
  override readonly code = 'store.unknown-risk-id';

  constructor(readonly riskIds: readonly string[]) {
    super(`risk ids not in the loaded catalog: ${riskIds.join(', ')}`);
  }
}

/** A write that violates a domain rule the schema or the repository enforces. */
export class InvariantError extends StoreError {
  override readonly code = 'store.invariant';
}

export const TOKEN_NOT_ISSUABLE_REASONS = [
  'mission-not-active',
  'holder-not-a-member',
  'name-taken',
  /** The named token a replacement names is not a working token of this mission. */
  'token-not-replaceable',
] as const;
export type TokenNotIssuableReason = (typeof TOKEN_NOT_ISSUABLE_REASONS)[number];

/**
 * A mission token was about to be inserted for a mission that no longer serves, for a
 * holder who is no longer on it, or under a name a working token already carries. Its
 * own class, apart from `InvariantError` (which a corrupt row raises too): the services
 * answer each reason in its own words.
 */
export class TokenNotIssuableError extends StoreError {
  override readonly code = 'store.token-not-issuable';

  constructor(
    readonly reason: TokenNotIssuableReason,
    missionId: string,
  ) {
    super(`mission ${missionId}: no token can be issued (${reason})`);
  }
}

/**
 * A second `host` account not revoked was about to be stored for the same person and
 * service: the unique index of migration 0040 (`accounts_one_host_per_person`) refused it.
 * The person's account already exists; the caller reads it back.
 */
export class HostAccountTakenError extends StoreError {
  override readonly code = 'store.host-account-taken';

  constructor(
    readonly service: string,
    readonly ownerUserId: string,
  ) {
    super(`user ${ownerUserId} already holds a ${service} account`);
  }
}

/** The migration directory or the applied history is inconsistent. */
export class MigrationError extends StoreError {
  override readonly code = 'store.migration';
}

/**
 * A mission was about to hold what a rule of one of its accounts keeps apart (spec §0
 * Rule, risk model §4.7): refused by the store whatever the client, with the picker's
 * sentence.
 */
export class RuleBrokenError extends StoreError {
  override readonly code = 'store.rule-broken';

  constructor(
    readonly accountId: string,
    /** "you cannot mix preview and production". */
    readonly sentence: string,
    /** The labels of the rule the mission would hold together. */
    readonly labels: readonly string[],
  ) {
    super(`account ${accountId}: ${sentence}`);
  }
}

export const LABEL_REFUSALS = [
  /** Another label of the account has that name, or the plugin gives it as a service label. */
  'name-taken',
  /** No label of the account has that id or name. */
  'unknown-label',
  /** A service label: its plugin gives it, the owner cannot change or delete it. */
  'service-label',
  /** An item given by hand is not one of the account's. */
  'unknown-item',
] as const;
export type LabelRefusal = (typeof LABEL_REFUSALS)[number];

/** A mission picking a label an unconfirmed write would delete. */
export interface LabelHolder {
  readonly id: string;
  readonly name: string;
  /** True when, the label taken out, the mission picks nothing else on the account. */
  readonly reaches_nothing: boolean;
}

/**
 * An unconfirmed write would delete labels running missions pick (risk model, "A label
 * deleted": taken out of them only after an owner confirmed, the missions in front of them).
 */
export class LabelHeldError extends StoreError {
  override readonly code = 'store.label-held';

  constructor(
    readonly labels: readonly string[],
    readonly missions: readonly LabelHolder[],
  ) {
    super(`missions pick ${labels.join(', ')}: confirm to take it out of them`);
  }
}

/**
 * A write of an account's sorting computed on a revision another owner has saved over since
 * (`AccountSortingReads.revisionOf`): nothing is written, the owner previews again.
 */
export class SortingStaleError extends StoreError {
  override readonly code = 'store.sorting-stale';

  constructor(
    readonly expected: string,
    readonly current: string,
  ) {
    super("the account's labels changed since this preview: preview again");
  }
}

/** A write on labels or rules the store refuses, with its reason. */
export class LabelWriteError extends StoreError {
  override readonly code = 'store.label-write';

  constructor(
    readonly reason: LabelRefusal,
    message: string,
  ) {
    super(message);
  }
}
