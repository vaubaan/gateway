/**
 * What a mission reaches on one of its accounts — the one statement of the rule
 * (spec §3.1 "Labels and named items", "Resource selection"; risk model §4.7).
 *
 * A holding reaches, when it is read (at each call), the items it names one by one and
 * every item that carries the label it holds now and later: a new item with the label is
 * covered, an item relabelled out of it no longer is, and nothing is written into the
 * mission when an item appears or is relabelled. A label read on the call's path (a
 * hosting platform's `prod`, 5.x) reaches every item of the account; only the labels
 * migration plan still passes one (`pathLabels`), to keep the reach of the missions it
 * moves. Since step 17a no call is decided on a path: a call's parts are placed by
 * `evaluatePartsForHoldings` of gateway-core.
 *
 * A holding of the unlabelled items (`UNLABELLED`, migration 0054) reaches each item that
 * carries none of a user's user labels (`userLabels`): service labels aside, an item
 * given a user label leaves it, one found later joins it while unlabelled.
 *
 * Whatever the holding says, a *stale* resource (the last discovery no longer returned
 * it) is not reached, and neither is one of the instance's own (`isSelf`, SEC 2026-10-15
 * H1). A hidden resource stays reached: hiding is a listing preference of a user.
 *
 * Pure, and in the store on purpose, like `reaches`: three readers call it — the
 * execution door (`loadMissionContext`), the mission page (`MissionService.get`) and
 * the bootstrap kit — so the agent is never told it may touch what the door refuses,
 * and a change of the rule cannot be made in one of them and forgotten in another.
 */
import { isUnlabelled } from '../../lib/labels/labels.ts';
import type { AccountLabelRecord, AccountResourceRecord } from './types.ts';

/**
 * A holding of the model before labels carried rights (migrations 0048–0056): what the
 * migration command reads (`migrate-labels/plan.ts`), until batch 8 drops those tables.
 */
export interface MissionHoldingRecord {
  readonly id: string;
  /** The label it held now and later, by name; `null`: its named items only. */
  readonly label: string | null;
  readonly resourceIds: readonly string[];
}

type Reachable = Pick<AccountResourceRecord, 'id' | 'staleSince' | 'labels'>;

/** What the rule reads of a mission's holdings on one account. */
type HeldSelection = {
  readonly holdings: readonly Pick<MissionHoldingRecord, 'id' | 'resourceIds' | 'label'>[];
};

/**
 * The resources of `discovered` (the account's rows, as `listResources` returns them,
 * each with its labels now) that each holding of the selection reaches now, in the
 * account's own order. `pathLabels`: the names of the account's labels read on the
 * call's path.
 */
export function reachedResourcesByHolding<R extends Reachable>(
  selection: HeldSelection,
  discovered: readonly R[],
  isSelf: (resource: R) => boolean,
  pathLabels: ReadonlySet<string> = new Set(),
  userLabels: ReadonlySet<string> = new Set(),
): Map<string, R[]> {
  const live = (r: R): boolean => r.staleSince === null && !isSelf(r);
  const reach = new Map<string, R[]>();
  for (const holding of selection.holdings) {
    reach.set(holding.id, reachedByHolding(holding, discovered, live, pathLabels, userLabels));
  }
  return reach;
}

/** The names of the account's user labels: what makes an item labelled. Pure. */
export function userLabelNames(
  labels: readonly Pick<AccountLabelRecord, 'name' | 'kind'>[],
): ReadonlySet<string> {
  return new Set(labels.filter((l) => l.kind === 'user').map((l) => l.name));
}

function reachedByHolding<R extends Reachable>(
  holding: Pick<MissionHoldingRecord, 'resourceIds' | 'label'>,
  discovered: readonly R[],
  live: (r: R) => boolean,
  pathLabels: ReadonlySet<string>,
  userLabels: ReadonlySet<string>,
): R[] {
  const named = new Set(holding.resourceIds);
  const label = holding.label;
  const byLabel = (r: R): boolean => {
    if (label === null) return false;
    if (isUnlabelled(label)) return !r.labels.some((name) => userLabels.has(name));
    return pathLabels.has(label) || r.labels.includes(label);
  };
  return discovered.filter((r) => live(r) && (named.has(r.id) || byLabel(r)));
}

/**
 * The resources of `discovered` that the selection reaches now, every holding together,
 * in the account's own order.
 */
export function reachedResources<R extends Reachable>(
  selection: HeldSelection,
  discovered: readonly R[],
  isSelf: (resource: R) => boolean,
  pathLabels: ReadonlySet<string> = new Set(),
  userLabels: ReadonlySet<string> = new Set(),
): R[] {
  const reached = new Set(
    [...reachedResourcesByHolding(selection, discovered, isSelf, pathLabels, userLabels).values()]
      .flat()
      .map((r) => r.id),
  );
  return discovered.filter((r) => reached.has(r.id));
}
