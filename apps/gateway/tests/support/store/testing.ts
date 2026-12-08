/**
 * Test helpers for the store. Not for production: `StubEncryptor` is NOT encryption, it
 * only reproduces the contract of the crypto module's `Encryptor` (associated-data
 * binding, key version) so repository tests can assert it without a master key.
 */

import { createHash } from 'node:crypto';
import { SetCatalogIndex } from '../../../src/server/store/catalog-index.ts';
import { ManualClock } from '../../../src/server/store/clock.ts';
import type { EncryptedBlob, Encryptor } from '../../../src/server/store/encryptor.ts';
import { InvariantError } from '../../../src/server/store/errors.ts';
import { openMemoryStore, type Store } from '../../../src/server/store/index.ts';
import type {
  ApprovalRecord,
  GroupRecord,
  MissionPolicyEntry,
  MissionRecord,
  MissionHoldingRecord,
  RequestRecord,
  RiskId,
} from '../../../src/server/store/types.ts';

const TAG_BYTES = 8;

export class StubEncryptor implements Encryptor {
  readonly sealCalls: { associatedData: string }[] = [];

  constructor(readonly currentKeyVersion: number = 1) {}

  async encrypt(associatedData: string, plaintext: string): Promise<EncryptedBlob> {
    this.sealCalls.push({ associatedData });
    return {
      keyVersion: this.currentKeyVersion,
      blob: Buffer.concat([
        this.tag(associatedData, this.currentKeyVersion),
        Buffer.from(plaintext, 'utf8'),
      ]),
    };
  }

  async decrypt(associatedData: string, sealed: EncryptedBlob): Promise<string> {
    const blob = Buffer.from(sealed.blob);
    const expected = this.tag(associatedData, sealed.keyVersion);
    if (blob.length < TAG_BYTES || !blob.subarray(0, TAG_BYTES).equals(expected)) {
      throw new Error('StubEncryptor: associated data mismatch');
    }
    return blob.subarray(TAG_BYTES).toString('utf8');
  }

  private tag(associatedData: string, keyVersion: number): Buffer {
    return createHash('sha256')
      .update(`v${keyVersion}:${associatedData}`)
      .digest()
      .subarray(0, TAG_BYTES);
  }
}

/** A small catalog every store test can rely on. */
export const TEST_RISK_IDS: readonly RiskId[] = [
  'github.code-read',
  'github.write-feature-branch',
  'github.merge-protected',
  'supabase[prod].bulk-row-write',
  'supabase[staging].bulk-row-write',
];

export interface TestStoreOptions {
  readonly riskIds?: readonly RiskId[];
  readonly clock?: ManualClock;
  readonly encryptor?: StubEncryptor;
}

export interface TestStore {
  readonly store: Store;
  readonly clock: ManualClock;
  readonly encryptor: StubEncryptor;
}

export function openTestStore(options: TestStoreOptions = {}): TestStore {
  const clock = options.clock ?? new ManualClock();
  const encryptor = options.encryptor ?? new StubEncryptor();
  const store = openMemoryStore({
    encryptor,
    catalog: new SetCatalogIndex(options.riskIds ?? TEST_RISK_IDS),
    clock,
  });
  return { store, clock, encryptor };
}

/**
 * Grants an open approval request the way production does (`RequestService`, resolution
 * `grant`): the approval is written inside the transaction that decides the request, so
 * the request is `granted`, its sealed arguments are erased and its approval exists, or
 * nothing happened.
 */
export async function grantApprovalRequest(
  store: Pick<Store, 'requests'>,
  requestId: string,
  decidedByUserId: string,
  approvalExpiresAt: string,
): Promise<ApprovalRecord> {
  const result = await store.requests.decideApproval(requestId, decidedByUserId, (ctx) => {
    const approval = ctx.createApproval(approvalExpiresAt);
    return {
      state: 'granted' as const,
      decision: {
        resolution: 'grant',
        approval_id: approval.id,
        approval_expires_at: approval.expiresAt,
      },
      approval,
    };
  });
  if (result.status !== 'decided') {
    throw new InvariantError(`request ${requestId} was not open: nothing was granted`);
  }
  return result.outcome.approval;
}

/**
 * Refuses an open request through the decision primitive of its kind (`decideClaim` or
 * `decideApproval`), with the decision production stores for a refusal.
 */
export async function refuseRequest(
  store: Pick<Store, 'requests'>,
  requestId: string,
  decidedByUserId: string,
): Promise<RequestRecord> {
  const request = await store.requests.getById(requestId);
  if (!request) throw new InvariantError(`request ${requestId} does not exist`);
  const refuse = () => ({ state: 'refused' as const, decision: { resolution: 'refuse' } });
  const result =
    request.kind === 'claim'
      ? await store.requests.decideClaim(requestId, decidedByUserId, refuse)
      : await store.requests.decideApproval(requestId, decidedByUserId, refuse);
  if (result.status !== 'decided') {
    throw new InvariantError(`request ${requestId} was not open: nothing was refused`);
  }
  return result.request;
}

/**
 * Makes an account `unowned` the way production does (spec §2.3): its owner becomes a
 * group without member, then the sweep that follows every membership removal marks it.
 * Returns that group, so a test can let a member join afterwards. The sweep is global:
 * every other active account whose owner group is empty becomes `unowned` too.
 */
export async function makeUnowned(
  store: Pick<Store, 'accounts' | 'groups'>,
  accountId: string,
): Promise<GroupRecord> {
  const group = await store.groups.createLocal(`ownerless-${accountId}`);
  if (!group) throw new InvariantError(`group ownerless-${accountId} already exists`);
  await store.accounts.transferOwner(accountId, { kind: 'group', id: group.id });
  await store.accounts.markOwnerlessUnowned();
  const account = await store.accounts.getById(accountId);
  if (account?.status !== 'unowned') {
    throw new InvariantError(
      `account ${accountId} is '${account?.status}', not unowned: only an active account becomes unowned`,
    );
  }
  return group;
}

/**
 * Moves the `first_seen_at` of every resource row of an account back past the stale
 * grace (`FRESH_RESOURCE_STALE_GRACE_MS`, ADR created-resources-join-the-mission), so the
 * next discovery that misses a ref marks it stale at once — what a row seen long ago gets.
 */
export function agePastStaleGrace(store: Pick<Store, 'db'>, accountId: string): void {
  store.db
    .prepare('UPDATE account_resources SET first_seen_at = ? WHERE account_id = ?')
    .run('2000-01-01T00:00:00.000Z', accountId);
}

/**
 * Gives an account the service labels its discovery reads (migration 0048): what the
 * host does from the plugin's `paths.serviceLabels` before storing a discovery. A
 * discovered `serviceLabel` sticks only once the account has that label.
 */
export async function withServiceLabels(
  store: Pick<Store, 'labels'>,
  accountId: string,
  names: readonly string[] = ['staging', 'prod'],
): Promise<void> {
  await store.labels.ensureServiceLabels(
    accountId,
    names.map((name) => ({ name, level: 'space', word: null, readFrom: 'discovery' })),
  );
}

/**
 * The arguments a request holds, read the way the request page reads them: with
 * the request's mission (`RequestsRepo.getArguments` takes both). `null` for an
 * unknown request.
 */
export async function heldArguments(
  store: Pick<Store, 'requests'>,
  requestId: string,
): Promise<unknown> {
  const request = await store.requests.getById(requestId);
  if (!request) return null;
  return store.requests.getArguments({ missionId: request.missionId, requestId });
}

/**
 * An account of a mission with one holding, flat; `label` only when it holds one, so that
 * a test about something else compares lists.
 */
export interface FlatSelection {
  readonly accountId: string;
  readonly resourceIds: readonly string[];
  readonly label?: string;
  readonly resourceSources?: MissionHoldingRecord['resourceSources'];
  readonly trustLevels?: MissionHoldingRecord['trustLevels'];
}

/**
 * The accounts of a mission whose accounts have one resource set each, read flat
 * (risk model §4.7): what a test about something else than sets compares. An account
 * with several sets is a test error.
 */
export function flatAccounts(mission: Pick<MissionRecord, 'accounts'>): FlatSelection[] {
  return mission.accounts.map((c) => {
    const [only, ...more] = c.holdings;
    if (!only || more.length > 0) {
      throw new Error(`account ${c.accountId} has ${c.holdings.length} resource sets`);
    }
    return {
      accountId: c.accountId,
      resourceIds: only.resourceIds,
      ...(only.label !== null ? { label: only.label } : {}),
      ...(only.resourceSources ? { resourceSources: only.resourceSources } : {}),
      ...(only.trustLevels ? { trustLevels: only.trustLevels } : {}),
    };
  });
}

/** The policy of a mission without the set of each line: what a one-set test compares. */
export function flatPolicy(
  mission: Pick<MissionRecord, 'policy'>,
): Omit<MissionPolicyEntry, 'holdingId'>[] {
  return mission.policy.map(({ holdingId: _set, ...line }) => line);
}

/** The one resource set of a mission's account (the first when it has several). */
export function firstSetOf(mission: Pick<MissionRecord, 'accounts'>, accountId?: string): string {
  const c =
    accountId === undefined
      ? mission.accounts[0]
      : mission.accounts.find((x) => x.accountId === accountId);
  const id = c?.holdings[0]?.id;
  if (!id) throw new Error('the mission has no resource set there');
  return id;
}
