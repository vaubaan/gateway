/**
 * Shared rig of the audit suites: the real composition root on the `:memory:`
 * store (shipped plugins, seeded accounts), a mission issued through the
 * real `MissionService`, and calls seeded the way the execution door
 * produces them: `MissionLogService.recordCall` for the
 * mission log, counters and events, then the store's audit writer for the entry —
 * the two halves `CallPipeline` runs for every call.
 */
import { fingerprintArguments, jsonBytes, type CallAuditEntry } from '@vaubaan/gateway-core';
import type { RiskId, TokenAttribution } from '@vaubaan/shared';

import {
  budgetMissionOf,
  type RecordCallResult,
  type MissionLogService,
} from '../../../src/server/budget';
import { personalKeyName } from '../../../src/lib/missions/token-name';
import type { GatewayRoot } from '../../../src/server/compose/root';
import type { MissionDraft } from '../../../src/server/missions';
import type { MissionRecord, UserRecord } from '../../../src/server/store/types';
import { buildTestRoot, seedInstance, type SeededInstance } from '../missions/support';
import { levelOfService, sortAccount, type LabelSpec } from '../../support/store/labels';

export const OPERATOR_EMAIL = 'ops@example.com';
export const READ = 'github.read-code';
export const PR = 'github.create-pr';
/** A merge onto main: in SDK 6, the write on main's branch (github `branch-write`). */
export const MERGE = 'github.branch-write';
export const DAY_SECONDS = 86_400;

/** Never stored anywhere readable: the suites look for it in what the pages receive. */
export const ARGUMENT_MARKER = 'RAW-ARGUMENT-MARKER-7f3a';

export interface AuditRig {
  readonly root: GatewayRoot;
  readonly seeded: SeededInstance;
  readonly budget: MissionLogService;
}

export interface OperatorRig extends AuditRig {
  readonly operator: UserRecord;
}

/** The rig over a root that already exists (the browser tests' ephemeral instance). */
/**
 * Sorts the GitHub account: the label `work` `githubDraft` picks, catching every repository
 * (ADR each-label-carries-its-rights-a-mission-picks-labels), then `extra` labels; returns
 * each label's id by name.
 */
export function sortGithub(
  root: GatewayRoot,
  seeded: SeededInstance,
  extra: Readonly<Record<string, LabelSpec>> = {},
  accountId: string = seeded.github.account.id,
  /** The rule of `work`: every branch unless a test leaves some out of it. */
  workWhen: readonly string[] = ['name *'],
): Record<string, string> {
  const rate = { periodSeconds: DAY_SECONDS };
  return sortAccount(root.store, accountId, {
    ...levelOfService(root.registry, 'github'),
    labels: {
      work: {
        // A label of branches: its rights are actions on a branch.
        level: 'branch',
        when: workWhen,
        rights: {
          [READ]: { quota: 5, ...rate },
          [PR]: { quota: 2, ...rate },
          [MERGE]: { gate: 'approval', quota: 2, ...rate },
        },
      },
      ...extra,
    },
  });
}

export function auditRigOn(root: GatewayRoot, seeded: SeededInstance): AuditRig {
  sortGithub(root, seeded);
  // The service the execution door decides with, not a second one over the same store.
  return { root, seeded, budget: root.budget };
}

export async function openAuditRig(): Promise<OperatorRig> {
  const root = await buildTestRoot({ env: { VAUBAAN_ADMIN_EMAILS: OPERATOR_EMAIL } });
  const seeded = await seedInstance(root);
  const operator = await root.store.users.upsertFromIdp({
    issuer: 'http://idp.test',
    subject: 'idp|ops',
    email: OPERATOR_EMAIL,
    displayName: 'Ops',
  });
  return { ...auditRigOn(root, seeded), operator };
}

/**
 * A daily GitHub mission of Ada: reads (5), pull requests (2), protected merges under
 * approval: the label `work` the rig gave the account.
 */
export function githubDraft(rig: AuditRig, overrides: Partial<MissionDraft> = {}): MissionDraft {
  return {
    name: 'Ship the billing page',
    accounts: [{ account_id: rig.seeded.github.account.id, labels: ['work'] }],
    ...overrides,
  };
}

export async function issueMission(
  rig: AuditRig,
  user: UserRecord = rig.seeded.ada,
  draft: MissionDraft = githubDraft(rig),
): Promise<MissionRecord> {
  const result = await rig.root.missions.service.issue(user, draft);
  if (!result.ok) throw new Error(`issue refused: ${JSON.stringify(result)}`);
  return result.mission;
}

export interface SeedCall {
  readonly tool?: string;
  readonly risks?: readonly RiskId[];
  readonly args?: Record<string, unknown>;
  readonly agentLabel?: string | null;
  /**
   * Whose token the call presented. Defaults to a member token of the mission's
   * creator, as every mission is born with; `null` writes an entry and an event
   * with no holder, as before tokens had one.
   */
  readonly token?: TokenAttribution | null;
  readonly now?: Date;
  /** Defaults to the mission's first account. */
  readonly accountId?: string | null;
  readonly resourceRef?: string | null;
  /** The path the call named, as the pipeline's writer keeps it; none by default. */
  readonly where?: CallAuditEntry['where'];
  readonly upstreamError?: string | null;
  /**
   * The bytes the forwarded call carried, as the pipeline's meter counts them: by
   * default its arguments up and `SEEDED_RESPONSE_BYTES` down when allowed, nothing
   * when refused (nothing went to the service).
   */
  readonly requestBytes?: number | null;
  readonly responseBytes?: number | null;
}

/** What a seeded allowed call received, unless the seed says otherwise. */
export const SEEDED_RESPONSE_BYTES = 2_048;

export interface SeededCall {
  readonly result: RecordCallResult;
  readonly entry: CallAuditEntry;
}

/** One call through the budget, then its audit entry, as `CallPipeline` writes it. */
export async function seedCall(
  rig: AuditRig,
  mission: MissionRecord,
  call: SeedCall = {},
): Promise<SeededCall> {
  const now = call.now ?? new Date();
  const tool = call.tool ?? 'github__get_file';
  const risks = call.risks ?? [READ];
  const args = call.args ?? { path: 'README.md', note: ARGUMENT_MARKER };
  const agentLabel = call.agentLabel ?? null;
  const token =
    call.token === undefined
      ? {
          token_id: 'seeded-token',
          holder: personalKeyName(
            (await rig.root.store.users.getById(mission.creatorUserId))?.email ?? '',
          ),
        }
      : call.token;
  const result = await rig.budget.recordCall({
    mission: budgetMissionOf(mission),
    tool,
    args,
    risks_touched: risks,
    agent_label: agentLabel,
    token,
    now,
  });
  const allowed = result.outcome === 'allowed';
  const entry: CallAuditEntry = {
    kind: 'call',
    ts: now.toISOString(),
    mission_id: mission.id,
    token_id: token?.token_id ?? null,
    token_holder: token?.holder ?? null,
    mission_log_id: result.mission_log_id,
    account_id:
      call.accountId === undefined ? (mission.accounts[0]?.accountId ?? null) : call.accountId,
    resource_ref: call.resourceRef ?? 'acme/app',
    ...(call.where ? { where: call.where } : {}),
    tool,
    arguments_hash: fingerprintArguments(args),
    slices_executed: [],
    risks_touched: risks,
    accepted_risks_snapshot: mission.lines.map((p) => p.riskId),
    decision: allowed ? 'allowed' : 'refused',
    refusal_code: allowed ? null : result.refusal.code,
    refusal_reason: allowed ? null : result.refusal.hint,
    approval_id: allowed ? (result.approval_ids[0] ?? null) : null,
    remaining_budget: allowed ? result.remaining : null,
    agent_label: agentLabel,
    upstream_latency_ms: allowed ? 12 : null,
    upstream_error: allowed ? (call.upstreamError ?? null) : null,
    request_bytes:
      call.requestBytes !== undefined ? call.requestBytes : allowed ? jsonBytes(args) : null,
    response_bytes:
      call.responseBytes !== undefined
        ? call.responseBytes
        : allowed
          ? SEEDED_RESPONSE_BYTES
          : null,
    client_ip: '203.0.113.7',
    client_user_agent: 'claude-code/test',
  };
  await rig.root.store.auditWriter.write(entry);
  return { result, entry };
}

export const userViewer = (user: UserRecord, isOperator = false) =>
  ({ kind: 'user', user, isOperator }) as const;

export const NO_FILTER = {
  missionId: null,
  user: null,
  accountId: null,
  tool: null,
  decision: null,
  agentLabel: null,
  tokenHolder: null,
  unlabelled: false,
  kind: null,
  since: null,
  until: null,
} as const;

export interface SeededDay {
  readonly mission_id: string;
  readonly claim_id: string;
  readonly approval_id: string;
}

/**
 * A mission of Ada with a day of work on it: reads by two labelled agents,
 * the pull-request quota spent and a third one refused (a claim is open), a
 * protected merge awaiting approval. For the browser tests.
 */
/**
 * A mission whose every name is long (the layout spec, `tests/e2e/layout-long-data.spec.ts`): a
 * call on the long resource by an agent with a long label, then two merges that wait for an
 * approval, so the inbox lists one request beside another.
 */
export async function seedLongData(
  rig: AuditRig,
  names: {
    readonly mission: string;
    readonly repository: string;
    readonly branch: string;
    readonly agent: string;
  },
): Promise<{ readonly mission_id: string; readonly approval_id: string }> {
  const mission = await issueMission(
    rig,
    rig.seeded.ada,
    githubDraft(rig, { name: names.mission }),
  );
  // On the branch: a read and a merge are actions on a branch, never on the repository.
  const on = { agentLabel: names.agent, resourceRef: `${names.repository}:${names.branch}` };
  await seedCall(rig, mission, on);
  const merge = { ...on, tool: 'github__merge_pull_request', risks: [MERGE] } as const;
  const first = await seedCall(rig, mission, { ...merge, args: { pull_number: 4071 } });
  await seedCall(rig, mission, { ...merge, args: { pull_number: 4072 } });
  if (first.result.outcome !== 'refused' || !first.result.request_id) {
    throw new Error('expected the merge to wait for an approval');
  }
  return { mission_id: mission.id, approval_id: first.result.request_id };
}

export async function seedDayOfWork(rig: AuditRig): Promise<SeededDay> {
  const mission = await issueMission(
    rig,
    rig.seeded.ada,
    githubDraft(rig, { name: 'A day of work' }),
  );
  await seedCall(rig, mission, { agentLabel: 'planner' });
  await seedCall(rig, mission, { agentLabel: 'coder' });
  // The pull requests name their path, repository then branch, as the pipeline keeps it.
  const pr = {
    tool: 'github__create_pull_request',
    risks: [PR],
    agentLabel: 'coder',
    where: [
      { level: 'repo', word: 'repository', ref: 'acme/app', name: 'acme/app' },
      { level: 'branch', word: 'branch', ref: 'feature/login', name: null },
    ],
  } as const;
  await seedCall(rig, mission, pr);
  await seedCall(rig, mission, pr);
  const claim = await seedCall(rig, mission, pr);
  const approval = await seedCall(rig, mission, {
    tool: 'github__merge_pull_request',
    risks: [MERGE],
    args: { pull_number: 12, note: ARGUMENT_MARKER },
    agentLabel: 'coder',
  });
  if (claim.result.outcome !== 'refused' || approval.result.outcome !== 'refused') {
    throw new Error('expected the third pull request and the merge to be refused');
  }
  if (!claim.result.request_id || !approval.result.request_id) {
    throw new Error('expected both refusals to open a request');
  }
  return {
    mission_id: mission.id,
    claim_id: claim.result.request_id,
    approval_id: approval.result.request_id,
  };
}
