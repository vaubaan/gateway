/**
 * What an edit of an account's rules would do, before it is saved (risk model §4.7, "A label
 * edited in place"; intent "Sort what my account holds into labels"): where each resource is
 * now and would be, the resources that move, what each rule would catch, the rules that
 * earlier ones shadow, and how many resources are left in no label.
 *
 * Pure and browser-safe: the account page counts live with it, and the server computes the
 * preview it answers with it. A label is named by a key: its id when it exists, `new:<name>`
 * for one the edit creates.
 */
import {
  catchingRule,
  placesByHand,
  ruleMatches,
  type FieldReader,
  type RuleFuture,
  type SortingRule,
} from './sorting';

/** The key of a label the edit creates, before it has an id. */
export function newLabelKey(name: string): string {
  return `new:${name}`;
}

/** A resource as the preview reads it: its identity, and how its fields are read. */
export interface PreviewResource {
  readonly ref: string;
  readonly name: string;
  readonly read: FieldReader;
  /**
   * A rule's `never` or `approval` holds it out of every label (risk model §4.7): it stays in
   * no label, unless the edit puts it in one by hand (`placesByHand`).
   */
  readonly held?: { readonly displayName: string };
}

/** Rules as the preview reads them, with what becomes of later resources. */
type PreviewRule = SortingRule & { readonly future?: RuleFuture };

/** Rules whose `labelId` is a label key (an id, or `new:<name>`). */
export type PreviewRules = readonly PreviewRule[];

export interface Placement {
  readonly ref: string;
  readonly name: string;
  /** The label key the resource is in now, `null`: no label. */
  readonly before: string | null;
  /** The label key it would be in, `null`: no label. */
  readonly after: string | null;
  /** The index of the rule that would catch it, `-1`: none. */
  readonly afterRule: number;
}

export interface RulePreview {
  /** How many resources the rule would catch, first match winning. */
  readonly catches: number;
  /** It catches nothing because earlier rules take all it matches. */
  readonly shadowed: boolean;
}

export interface SortingPreview {
  readonly placements: readonly Placement[];
  /** The placements whose label changes. */
  readonly moves: readonly Placement[];
  readonly rules: readonly RulePreview[];
  /** How many resources would be in no label. */
  readonly noLabel: number;
  /** The label keys a resource moves into or out of. */
  readonly touched: readonly string[];
}

/** The preview of `after` against `before` over the account's live resources. */
export function sortingPreview(
  before: PreviewRules,
  after: PreviewRules,
  resources: readonly PreviewResource[],
): SortingPreview {
  const placements = resources.map((resource): Placement => {
    const was = catchingRule(before, resource.read);
    const will = catchingRule(after, resource.read);
    const kept = (rules: PreviewRules, index: number): string | null => {
      const rule = rules[index];
      if (rule === undefined) return null;
      if (resource.held === undefined) return rule.labelId;
      const byHand = placesByHand(
        { ...rule, future: rule.future ?? 'auto' },
        {
          ref: resource.ref,
          displayName: resource.held.displayName,
        },
      );
      return byHand ? rule.labelId : null;
    };
    const afterLabel = kept(after, will);
    return {
      ref: resource.ref,
      name: resource.name,
      before: kept(before, was),
      after: afterLabel,
      afterRule: afterLabel === null && resource.held !== undefined ? -1 : will,
    };
  });
  const moves = placements.filter((p) => p.before !== p.after);
  const rules = after.map((rule, index): RulePreview => {
    const catches = placements.filter((p) => p.afterRule === index).length;
    const matchesAlone = resources.some((r) => ruleMatches(rule, r.read));
    return { catches, shadowed: catches === 0 && matchesAlone };
  });
  const touched = new Set<string>();
  for (const move of moves) {
    if (move.before !== null) touched.add(move.before);
    if (move.after !== null) touched.add(move.after);
  }
  return {
    placements,
    moves,
    rules,
    noLabel: placements.filter((p) => p.after === null).length,
    touched: [...touched],
  };
}

/** How many resources of one type are in its Unsorted label; `level` `null` on one type. */
export interface UnsortedCount {
  readonly level: string | null;
  readonly count: number;
}

/** The resources no rule places, counted by type, in the order of their first one. */
export function unsortedCounts(
  placements: readonly { readonly ref: string; readonly after: string | null }[],
  levelOf: ReadonlyMap<string, string | null>,
): UnsortedCount[] {
  const counts = new Map<string | null, number>();
  for (const p of placements) {
    if (p.after !== null) continue;
    const level = levelOf.get(p.ref) ?? null;
    counts.set(level, (counts.get(level) ?? 0) + 1);
  }
  return [...counts].map(([level, count]) => ({ level, count }));
}
