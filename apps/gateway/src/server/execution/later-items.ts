/**
 * Items a call names at a level `qualifiedBy` another (SDK 3.2: a GitHub branch,
 * `acme/web:main`), read against what the mission reaches on the account (ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-08
 * "GitHub granted by branch"; risk model §4.7, §7.4).
 *
 * Such an item is checked whether discovery listed it yet or not:
 *
 *   - known and reached: the call names it;
 *   - known and not reached, or unknown and reached by no label the mission holds now
 *     and later: `label-not-in-mission`, which raises "reach this resource"
 *     (`reach-ask.ts`);
 *   - unknown (a branch made since the last discovery) and matched by the pattern of a
 *     label a holding keeps now and later: reached, never on an account that reaches the
 *     instance's own hosting (its items are all left out);
 *   - named with no single identifier (a wildcard, a list): refused, no one can check it.
 *
 * A call that names the level above them and none of them (an issue of the repository)
 * covers the whole parent: it passes when the mission reaches one of its items now, and
 * is `label-not-in-mission` on the parent otherwise. On an account sorted by labels
 * whose items all share that one parent, the parent is the account itself (GitHub's one
 * repository): the call is a root call (risk model §7.4), passed here so the risk
 * stage decides it on the built-in label root alone, refused when the mission does
 * not pick it. Never on an account that reaches the instance's own hosting.
 */
import type { MissionAccount, MissionContext, MissionResource } from '@vaubaan/gateway-core';
import { qualifiedItemsOnSlice, topRefOf, type PathsDeclaration } from '@vaubaan/plugin-sdk';
import type { Slice } from '@vaubaan/shared';

import { matchesPattern, type LabelPatternTarget } from '../../lib/labels/labels';

import { typeOfCited } from './cited-type';

/** Whether a label's pattern reaches an item named on a call's path that the account does not know yet. */
export function reachesLater(pattern: {
  readonly glob: string;
  readonly on: LabelPatternTarget;
}): (item: { readonly ref: string; readonly ident: string }) => boolean {
  return (item) =>
    matchesPattern(pattern.glob, pattern.on === 'identifier' ? item.ref : item.ident);
}

/** How a call reads against the qualified items of one account. */
export type QualifiedReading =
  | { readonly kind: 'named'; readonly resource: MissionResource | null }
  | { readonly kind: 'foreign'; readonly type: string; readonly ref: string }
  | { readonly kind: 'unchecked'; readonly reason: string };

/**
 * The reading of the call's slices at the qualified levels of `paths`, or `null` when
 * the plugin has none or the slices name neither such an item nor its parent.
 */
export function qualifiedReading(input: {
  readonly paths: Pick<PathsDeclaration, 'levels'>;
  readonly slices: readonly Slice[];
  readonly account: Pick<MissionAccount, 'id' | 'hosts_instance' | 'sorted_by_labels'>;
  readonly ctx: Pick<MissionContext, 'holdings'>;
  /** What the mission reaches on the account now. */
  readonly allowed: readonly MissionResource[];
  /** Every item the account knows. */
  readonly known: readonly MissionResource[];
}): QualifiedReading | null {
  const { paths, slices, account, allowed, known } = input;
  const qualifiedLevels = paths.levels.filter((level) => level.qualifiedBy !== undefined);
  if (qualifiedLevels.length === 0) return null;
  const allowedByRef = new Map(allowed.map((r) => [r.ref, r]));
  const knownRefs = new Set(known.map((r) => r.ref));
  const later = laterReach(input.ctx, account);

  let first: MissionResource | null = null;
  let namesItem = false;
  for (const slice of slices) {
    for (const item of qualifiedItemsOnSlice(paths, slice)) {
      if (item.ref === null || item.ident === null) {
        const level = paths.levels.find((l) => l.entity === item.level);
        return {
          kind: 'unchecked',
          reason: `the call names a ${level?.word.one ?? item.level} by no single name this gateway can check against the mission (a wildcard, a list, or a name outside the grammar of identifiers): name it as it is.`,
        };
      }
      namesItem = true;
      const reached = allowedByRef.get(item.ref);
      if (reached !== undefined) {
        first ??= reached;
        continue;
      }
      if (
        knownRefs.has(item.ref) ||
        !later({ ref: item.ref, ident: item.ident, level: item.level })
      ) {
        return { kind: 'foreign', type: item.level, ref: item.ref };
      }
    }
  }
  if (namesItem) return { kind: 'named', resource: first };

  // The parent of the qualified items, named alone: the call covers all of it.
  const parents = new Set([...known, ...allowed].map((r) => topRefOf(r.ref)));
  const named = slices.flatMap((slice) =>
    slice.path.flatMap((segment) =>
      segment.kind === 'ident' && parents.has(segment.value) ? [segment.value] : [],
    ),
  );
  const [parent] = named;
  if (parent === undefined) return null;
  const inside = allowed.find((r) => topRefOf(r.ref) === parent);
  if (inside !== undefined) return { kind: 'named', resource: null };
  const theAccountItself =
    account.sorted_by_labels === true && account.hosts_instance !== true && parents.size === 1;
  return theAccountItself
    ? { kind: 'named', resource: null }
    : { kind: 'foreign', type: typeOfCited(slices, parent), ref: parent };
}

/** Whether a label held now and later on the account reaches an item it does not know yet. */
function laterReach(
  ctx: Pick<MissionContext, 'holdings'>,
  account: Pick<MissionAccount, 'id' | 'hosts_instance'>,
): (item: { readonly ref: string; readonly ident: string; readonly level?: string }) => boolean {
  if (account.hosts_instance === true) return () => false;
  const reaches = ctx.holdings
    .filter((holding) => holding.account_id === account.id)
    .flatMap((holding) => {
      if (holding.places) return [holding.places];
      const label = holding.label;
      if (label?.unlabelled_except) {
        // The unlabelled items: an item no pattern label of a user matches.
        const labelled = label.unlabelled_except.map(reachesLater);
        return [
          (item: { readonly ref: string; readonly ident: string }) =>
            !labelled.some((reach) => reach(item)),
        ];
      }
      return label?.pattern ? [reachesLater(label.pattern)] : [];
    });
  return (item) => reaches.some((reach) => reach(item));
}
