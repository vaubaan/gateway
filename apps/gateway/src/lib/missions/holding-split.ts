/**
 * One holding an agent's proposal gives in the flat shape, or one that takes "the rest" of
 * an account, split into one holding per group of items: what the account keeps apart is
 * never merged into one holding by the gateway (risk model §4.7). A group is the items
 * carrying the same service label and the same labels a rule of the account names: a
 * proposal for Supabase staging and prod gets two holdings, each with its own trust levels
 * and counters, and the account's rules then judge them as the person would. Items that
 * carry none of those labels go with the first group. A holding
 * given in `holdings` with items named one by one is the person's own choice: kept whole.
 * Pure, browser-safe.
 */
import type { RiskId } from '@vaubaan/shared';

import type {
  DraftHolding,
  DraftPolicyEntry,
  IssuanceAccount,
  IssuanceLabel,
  IssuanceResource,
  PreviewIssue,
} from './model';

export interface ResourceResolution {
  readonly selected: IssuanceResource[];
  readonly issues: PreviewIssue[];
}

/**
 * One holding of an account after normalization: its draft as `holdings` gives it — an
 * explicit list of named items and the label it holds — and the items that list
 * resolved to. Previewing the normalized draft again yields the same holdings
 * (`normalizeDraft`).
 */
export interface NormalSet {
  readonly draft: DraftHolding;
  readonly resources: ResourceResolution;
  /** The label it holds, as the account has it; `null` for none or an unknown one. */
  readonly label: IssuanceLabel | null;
}

/** The service label a risk id is qualified with (`stripe[live].refund` → `live`), or `null`. */
function qualifierOf(riskId: RiskId): string | null {
  return /^[^.[]+\[([^\]]+)\]\./.exec(riskId)?.[1] ?? null;
}

/** The items of a holding grouped as the account tells them apart, in the account's order. */
function groupsOf(
  account: Pick<IssuanceAccount, 'rules'>,
  items: readonly IssuanceResource[],
): IssuanceResource[][] {
  const apart = new Set(account.rules.flatMap((rule) => rule.labels));
  const groups = new Map<string, IssuanceResource[]>();
  for (const item of items) {
    const words = new Set([
      ...(item.env !== null ? [item.env] : []),
      ...item.labels.filter((name) => apart.has(name)),
    ]);
    const key = [...words].sort().join(' ');
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  // An item carrying none of those labels is kept apart from nothing: it joins the first group.
  const bare = groups.get('') ?? [];
  groups.delete('');
  const [first, ...others] = [...groups.values()];
  if (first === undefined) return [bare];
  return [[...first, ...bare].sort((a, b) => items.indexOf(a) - items.indexOf(b)), ...others];
}

/**
 * The lines of `policy` a group takes: every unqualified line, and the lines qualified by
 * the group's service label. A line qualified by a label no group carries stays with the
 * first group, where the preview reports it.
 */
function linesOf(
  policy: readonly DraftPolicyEntry[],
  env: string | null,
  envs: ReadonlySet<string | null>,
  first: boolean,
): DraftPolicyEntry[] {
  return policy.filter((line) => {
    const qualifier = qualifierOf(line.risk_id);
    return qualifier === null || qualifier === env || (first && !envs.has(qualifier));
  });
}

/**
 * `set` as one holding per group of its items; `set` itself when they form one group or
 * it holds a label. The first keeps the holding's `id` and what its list named that
 * resolved to nothing (reported again on a new preview).
 */
export function splitByGroup(account: Pick<IssuanceAccount, 'rules'>, set: NormalSet): NormalSet[] {
  if (set.label !== null) return [set];
  const groups = groupsOf(account, set.resources.selected);
  if (groups.length < 2) return [set];
  const { id, resources: wanted, policy, ...rest } = set.draft;
  const resolved = new Set(set.resources.selected.map((r) => r.id));
  const named = wanted?.scope === 'selected' ? wanted : null;
  const leftoverIds = (named?.resource_ids ?? []).filter((r) => !resolved.has(r));
  const leftoverRefs = named?.resource_refs ?? [];
  // A group's service label: the one its labelled items share (an item without one may lead).
  const envOf = (members: readonly IssuanceResource[]) =>
    members.find((r) => r.env !== null)?.env ?? null;
  const envs = new Set(groups.map(envOf));
  return groups.map((members, i): NormalSet => {
    const first = i === 0;
    const ids = members.map((r) => r.id);
    return {
      draft: {
        ...(first && id !== undefined ? { id } : {}),
        resources: {
          scope: 'selected',
          resource_ids: first ? [...ids, ...leftoverIds] : ids,
          ...(first && leftoverRefs.length > 0 ? { resource_refs: leftoverRefs } : {}),
        },
        ...rest,
        ...(policy !== undefined ? { policy: linesOf(policy, envOf(members), envs, first) } : {}),
      },
      resources: { selected: members, issues: first ? set.resources.issues : [] },
      label: null,
    };
  });
}
