/**
 * The shapes of the labels migration: what it reads of the store (the snapshot) and what
 * it computes (the plan and its report). See `plan.ts`.
 */
import type { SortingRule } from '../../lib/labels/sorting.ts';

/**
 * The built-in label root, named outside the label grammar (ADR
 * a-plugin-declares-its-resource-tree-from-root). The move writes no "open".
 */
export const ACCOUNT_LABEL_NAME = '*root';

// ── The snapshot ─────────────────────────────────────────────────────────────────────

export interface OldAccount {
  readonly id: string;
  readonly service: string;
  readonly displayName: string;
  readonly createdAt: string;
}

export interface OldLabel {
  readonly id: string;
  readonly accountId: string;
  readonly level: string;
  readonly name: string;
  readonly kind: 'service' | 'user';
  readonly readFrom: 'path' | 'discovery' | null;
  readonly pattern: string | null;
  readonly patternOn: 'identifier' | 'name' | null;
  readonly itemIds: readonly string[];
  readonly createdAt: string;
}

export interface OldResource {
  readonly id: string;
  readonly accountId: string;
  readonly ref: string;
  readonly displayName: string;
  readonly staleSince: string | null;
  /** What discovery stored about it (`metadata_json`; GitHub marks the default branch). */
  readonly metadata: Readonly<Record<string, unknown>> | null;
  /** The level discovery listed it at (migration 0063); `null` before, or none given. */
  readonly level: string | null;
}

export interface OldMission {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  /** `null`: a one-off mission, whose counters never restart. */
  readonly periodSeconds: number | null;
}

export interface OldHolding {
  readonly id: string;
  readonly missionId: string;
  readonly accountId: string;
  readonly position: number;
  readonly labelId: string | null;
  readonly unlabelled: boolean;
  readonly resourceIds: readonly string[];
}

export interface OldLine {
  readonly holdingId: string;
  readonly riskId: string;
  readonly gate: 'auto' | 'approval';
  readonly quota: number;
  readonly rateLimit: number;
  readonly rateWindowSeconds: number;
}

export interface Snapshot {
  readonly accounts: readonly OldAccount[];
  readonly labels: readonly OldLabel[];
  readonly resources: readonly OldResource[];
  /** Every mission; only the active ones move, the others are counted in the report. */
  readonly missions: readonly OldMission[];
  readonly missionAccounts: readonly { readonly missionId: string; readonly accountId: string }[];
  readonly holdings: readonly OldHolding[];
  readonly lines: readonly OldLine[];
}

// ── The plan ─────────────────────────────────────────────────────────────────────────

export interface NewLabel {
  readonly id: string;
  readonly accountId: string;
  readonly name: string;
  /** The stored `labels.builtin`: 'account' is root's until 6.0 (migration 0067). */
  readonly builtin: 'account' | null;
}

export interface NewRule extends SortingRule {
  readonly id: string;
  readonly accountId: string;
  readonly position: number;
  readonly future: 'auto' | 'never' | 'approval';
}

export interface NewRight {
  readonly labelId: string;
  readonly riskId: string;
  readonly gate: 'auto' | 'approval';
  readonly quota: number;
  readonly periodSeconds: number;
  readonly rateLimit: number;
  readonly rateWindowSeconds: number;
}

export interface NewPick {
  readonly missionId: string;
  readonly accountId: string;
  readonly labelId: string;
}

export interface AccountReport {
  readonly accountId: string;
  readonly name: string;
  readonly service: string;
  /** The rules read back, in order: "1. name main OR name release/* → prod". */
  readonly rules: readonly string[];
  /** Per label, its rights read back: "github.push auto, 50 per day". */
  readonly labels: readonly { readonly name: string; readonly rights: readonly string[] }[];
  /** What the move left open on this account, one sentence each. */
  readonly open: readonly string[];
}

export interface MissionReport {
  readonly missionId: string;
  readonly name: string;
  /** "GitHub vaubaan-gateway: dev, prod, account". */
  readonly picks: readonly string[];
  /** What the mission may now do or reach that it could not, one sentence each. */
  readonly widened: readonly string[];
  /** What it did today that now needs a label it does not pick, one sentence each. */
  readonly narrowed: readonly string[];
}

export interface PlanReport {
  readonly accounts: readonly AccountReport[];
  readonly missions: readonly MissionReport[];
  /** Missions not moved: not active. */
  readonly skipped: readonly { readonly name: string; readonly status: string }[];
  /** What `checkPlan` walked. */
  readonly checked: {
    readonly missions: number;
    readonly reached: number;
    readonly lines: number;
    readonly accountWide: number;
    /** Pull requests from a branch reached into a base kept (`pull-requests.ts`). */
    readonly pullRequests: number;
  };
}

export interface Plan {
  readonly labels: readonly NewLabel[];
  readonly rules: readonly NewRule[];
  readonly rights: readonly NewRight[];
  readonly picks: readonly NewPick[];
  readonly report: PlanReport;
  /** Every line the plan would break; empty, or nothing is written. */
  readonly problems: readonly string[];
}

/** How reversible an action is, when its catalog is at hand. */
export type Reversibility = 'reversible' | 'costly' | 'irreversible';
export type ReversibilityOf = (riskId: string) => Reversibility | null;
