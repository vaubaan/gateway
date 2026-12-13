/**
 * Shared fixture of the budget integration suites: an ephemeral `:memory:` store, one
 * creator, one account, one mission with a three-risk policy, and a `MissionLogService`
 * over an in-memory sliding window.
 */
import {
  budgetMissionOf,
  MissionLogService,
  type BudgetMission,
} from '../../../src/server/budget/index.ts';
import { SlidingWindowRateLimiter } from '../../../src/server/rate-limit/index.ts';
import type { Store } from '../../../src/server/store/index.ts';
import { sortAccount, type LabelSpec } from '../../support/store/labels.ts';
import { openTestStore, type TestStore } from '../../support/store/testing.ts';

/** A right of the mission's label, camelCase as the tests write it. */
export interface MissionPolicyEntryRecord {
  readonly riskId: string;
  readonly quota: number;
  readonly rateLimit: number;
  readonly rateWindowSeconds: number;
  readonly gate: 'auto' | 'approval';
}

/** A right with no period end (`periodSeconds: null`): longer than any test runs. */
const NO_RESET_SECONDS = 10 * 365 * 86_400;

export const READ = 'github.code-read';
export const WRITE = 'github.write-feature-branch';
export const MERGE = 'github.merge-protected';

export const ANCHOR = '2026-10-13T00:00:00.000Z';
export const DAY_SECONDS = 86_400;
export const REQUEST_EXPIRY_SECONDS = 24 * 3600;
/** The default of `approvals.expiry`: a granted approval is usable for ten minutes. */
export const APPROVAL_VALIDITY_SECONDS = 600;

export const DEFAULT_POLICY: readonly MissionPolicyEntryRecord[] = [
  { riskId: READ, quota: 10, rateLimit: 5, rateWindowSeconds: 60, gate: 'auto' },
  { riskId: WRITE, quota: 1, rateLimit: 5, rateWindowSeconds: 60, gate: 'auto' },
  { riskId: MERGE, quota: 2, rateLimit: 1, rateWindowSeconds: 60, gate: 'approval' },
];

export interface BudgetFixture extends TestStore {
  readonly store: Store;
  readonly creatorId: string;
  readonly accountId: string;
  readonly mission: BudgetMission;
  /** The one holding of the mission's account. */
  readonly setId: string;
  readonly service: MissionLogService;
  readonly rateWindows: SlidingWindowRateLimiter;
  requestUrl(requestId: string): string;
  /** Another mission for the same creator and account. */
  createMission(input: {
    periodSeconds: number | null;
    policy?: readonly MissionPolicyEntryRecord[];
    expiresAt?: string | null;
  }): Promise<BudgetMission>;
  /**
   * An owner replaces the rights of a mission's label (the label `mission` picks), as the
   * account screen would; the stored mission reads them at once.
   */
  setRights(mission: BudgetMission, policy: readonly MissionPolicyEntryRecord[]): void;
}

export async function openBudgetFixture(
  options: { periodSeconds?: number | null; policy?: readonly MissionPolicyEntryRecord[] } = {},
): Promise<BudgetFixture> {
  const t = openTestStore();
  const { store } = t;
  const creatorId = (
    await store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'creator',
      email: 'c@x',
    })
  ).id;
  const accountId = (
    await store.accounts.create({
      service: 'github',
      owner: { kind: 'user', id: creatorId },
      displayName: 'gh',
      credential: null,
    })
  ).id;
  const requestUrl = (requestId: string) => `https://gateway.example.com/r/${requestId}`;
  const rateWindows = new SlidingWindowRateLimiter();
  const service = new MissionLogService({
    missionLogs: store.missionLogs,
    requests: store.requests,
    rateWindows,
    requestUrl,
    requestExpirySeconds: REQUEST_EXPIRY_SECONDS,
    approvalValiditySeconds: APPROVAL_VALIDITY_SECONDS,
  });

  // Each mission picks a label of its own whose rights are its policy (ADR
  // each-label-carries-its-rights-a-mission-picks-labels); the account has no resource.
  const labels: Record<string, LabelSpec> = {};
  const nameOf = new Map<string, string>();
  const periodOf = new Map<string, number>();
  const rightsOf = (policy: readonly MissionPolicyEntryRecord[], periodSeconds: number) =>
    Object.fromEntries(
      policy.map((p) => [
        p.riskId,
        {
          gate: p.gate,
          quota: p.quota,
          periodSeconds,
          rateLimit: p.rateLimit,
          rateWindowSeconds: p.rateWindowSeconds,
        },
      ]),
    );
  function setRights(mission: BudgetMission, policy: readonly MissionPolicyEntryRecord[]): void {
    const name = nameOf.get(mission.policy[0]?.holding_id ?? '');
    if (name === undefined) throw new Error('setRights: not a mission of this fixture');
    labels[name] = { rights: rightsOf(policy, periodOf.get(name)!) };
    sortAccount(store, accountId, { labels });
  }
  async function createMission(input: {
    periodSeconds: number | null;
    policy?: readonly MissionPolicyEntryRecord[];
    expiresAt?: string | null;
  }): Promise<BudgetMission> {
    const name = `mission-${Object.keys(labels).length + 1}`;
    const periodSeconds = input.periodSeconds ?? NO_RESET_SECONDS;
    periodOf.set(name, periodSeconds);
    labels[name] = { rights: rightsOf(input.policy ?? DEFAULT_POLICY, periodSeconds) };
    const ids = sortAccount(store, accountId, { labels });
    nameOf.set(ids[name]!, name);
    const record = await store.missions.create({
      name: 'm',
      creatorUserId: creatorId,
      periodAnchor: ANCHOR,
      expiresAt: input.expiresAt ?? null,
      accounts: [{ accountId, labelIds: [ids[name]!] }],
    });
    return budgetMissionOf(record);
  }

  const mission = await createMission({
    periodSeconds: options.periodSeconds === undefined ? DAY_SECONDS : options.periodSeconds,
    policy: options.policy,
  });

  return {
    ...t,
    store,
    creatorId,
    accountId,
    mission,
    setId: mission.policy[0]?.holding_id ?? '',
    service,
    rateWindows,
    requestUrl,
    createMission,
    setRights,
  };
}

export const at = (iso: string): Date => new Date(iso);

/**
 * A map keyed by line (`<set>::<risk>`, a mission with one set per account) read by
 * risk: what a test about something else than sets compares.
 */
export function byRisk<V>(
  byLine: Iterable<readonly [string, V]> | Readonly<Record<string, V>>,
): Record<string, V> {
  const entries: Iterable<readonly [string, V]> =
    Symbol.iterator in Object(byLine)
      ? (byLine as Iterable<readonly [string, V]>)
      : Object.entries(byLine as Readonly<Record<string, V>>);
  const out: Record<string, V> = {};
  for (const [key, value] of entries) out[key.slice(key.indexOf('::') + 2)] = value;
  return out;
}
