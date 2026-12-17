/**
 * A label holds one resource type (ADR the-ideal-model-is-the-reference-target, invariant 2;
 * risk model §4.7, "Two-level grants"; intent "Keep each label to one resource type"): on an
 * account whose plugin grants two levels, a label saved before the type was required gets one
 * at the start, and no mission loses or gains a call.
 *
 * Pure. A label whose rules can catch one type only takes that type. One whose rules can catch
 * both is split: it keeps the first type its rules can catch, and a twin per other type, named
 * after it, gets a copy of each of its rules right below the rule copied, its rights, its
 * pickers, its counters and the holds of resources of that type. Once a rule only catches its
 * label's type, the twin's copy catches exactly what the original rule caught of the other
 * type, so every resource stays where it was.
 *
 * What a rule can catch is read from its conditions on the built-in `level` field; a rule that
 * names one resource exactly (a placement by hand) can catch only the type of the live
 * resources it names.
 *
 * Every other label without a type only has its type written down, with nothing else changed:
 * the built-in label root holds `root`, and an owner's label on a plugin that grants one level
 * holds that level, which it already held when read. Once every label has a type written, the
 * release after can require one (plan of the ideal model, lot 5).
 */
import { ROOT_LEVEL } from '@vaubaan/shared';
import { matchesLabelPattern } from '@vaubaan/shared/label-pattern';

import {
  IDENTIFIER_FIELD,
  LEVEL_FIELD,
  NAME_FIELD,
  type RuleCondition,
} from '../../lib/labels/sorting';
import type { AccountSorting, SortingRuleRecord } from '../store/repositories/account-sorting';
import type { AccountResourceRecord } from '../store/types';

/** A label given the one type its rules can catch. */
export interface LabelTyped {
  readonly labelId: string;
  readonly name: string;
  readonly level: string;
}

/** A label whose rules can catch two types: it keeps one, and a twin holds each other. */
export interface LabelSplit {
  readonly labelId: string;
  readonly name: string;
  readonly level: string;
  readonly twins: readonly { readonly name: string; readonly level: string }[];
}

export interface AccountLabelTypes {
  readonly accountId: string;
  /**
   * The labels whose type is only written down, as they were already read: root, and an
   * owner's label on a plugin granting one level. Nothing a person or a mission sees changes.
   */
  readonly filled: readonly LabelTyped[];
  readonly typed: readonly LabelTyped[];
  readonly split: readonly LabelSplit[];
}

/** The types one condition lets through on its own; `null`: it does not test the type. */
function typesOfCondition(c: RuleCondition, grant: readonly string[]): string[] | null {
  if (c.field !== LEVEL_FIELD) return null;
  const matched = grant.filter((level) => matchesLabelPattern(c.glob, level));
  return c.negated ? grant.filter((level) => !matched.includes(level)) : matched;
}

/** Whether a rule names one resource exactly: one plain condition on its name or identifier. */
function namesOneResource(rule: Pick<SortingRuleRecord, 'conditions'>): RuleCondition | null {
  const [only] = rule.conditions;
  if (rule.conditions.length !== 1 || only === undefined || only.negated) return null;
  if (only.glob.includes('*')) return null;
  return only.field === NAME_FIELD || only.field === IDENTIFIER_FIELD ? only : null;
}

/** The types a rule can catch, from its conditions on the type, or the resources it names. */
export function typesARuleCatches(
  rule: Pick<SortingRuleRecord, 'operator' | 'conditions'>,
  grant: readonly string[],
  live: readonly Pick<AccountResourceRecord, 'ref' | 'displayName' | 'level'>[],
): string[] {
  const exact = namesOneResource(rule);
  if (exact !== null) {
    const named = live.filter((r) =>
      exact.field === NAME_FIELD ? r.displayName === exact.glob : r.ref === exact.glob,
    );
    const levels = named.flatMap((r) =>
      r.level !== null && grant.includes(r.level) ? [r.level] : [],
    );
    // A resource whose type is not known yet keeps every type open.
    if (named.length > 0 && levels.length === named.length) {
      return grant.filter((level) => levels.includes(level));
    }
    if (named.length === 0) return [];
  }
  const perCondition = rule.conditions.map((c) => typesOfCondition(c, grant));
  if (rule.operator === 'and') {
    return grant.filter((level) =>
      perCondition.every((types) => types === null || types.includes(level)),
    );
  }
  if (perCondition.some((types) => types === null)) return [...grant];
  return grant.filter((level) => perCondition.some((types) => types?.includes(level)));
}

/**
 * The labels of an account to type at the start, or `null` when nothing is to do: every label
 * already holds a type. `grant` is empty when the account's plugin is not loaded: then only
 * root is typed, and the owner's labels wait for a start that loads it.
 */
export function planLabelTypes(input: {
  readonly accountId: string;
  readonly grant: readonly string[];
  /** The service's word for each level, plural (`domains`), to name a twin. */
  readonly wordOf: (level: string) => string;
  readonly sorting: Pick<AccountSorting, 'labels' | 'rules'>;
  /** The account's live resources. */
  readonly live: readonly Pick<AccountResourceRecord, 'ref' | 'displayName' | 'level'>[];
}): AccountLabelTypes | null {
  const { grant, sorting } = input;
  const filled: LabelTyped[] = sorting.labels
    .filter((l) => l.builtin !== null && l.level === null)
    .map((l) => ({ labelId: l.id, name: l.name, level: ROOT_LEVEL }));
  const [only] = grant;
  if (grant.length === 1 && only !== undefined) {
    for (const l of sorting.labels) {
      if (l.builtin === null && l.level === null) {
        filled.push({ labelId: l.id, name: l.name, level: only });
      }
    }
  }
  const untyped =
    grant.length < 2
      ? []
      : sorting.labels.filter(
          (l) => l.builtin === null && (l.level === null || !grant.includes(l.level)),
        );
  if (untyped.length === 0) {
    return filled.length === 0
      ? null
      : { accountId: input.accountId, filled, typed: [], split: [] };
  }
  const taken = new Set(sorting.labels.map((l) => l.name));
  const typed: LabelTyped[] = [];
  const split: LabelSplit[] = [];
  for (const label of untyped) {
    const types = new Set<string>();
    for (const rule of sorting.rules) {
      if (rule.labelId !== label.id) continue;
      for (const level of typesARuleCatches(rule, grant, input.live)) types.add(level);
    }
    const levels = grant.filter((level) => types.has(level));
    const [first, ...others] = levels;
    // No rule can catch anything: it holds nothing, and keeps the grant's first type.
    if (first === undefined || others.length === 0) {
      typed.push({ labelId: label.id, name: label.name, level: first ?? (grant[0] as string) });
      continue;
    }
    const twins = others.map((level) => {
      const base = `${label.name} (${input.wordOf(level)})`;
      let name = base;
      for (let n = 2; taken.has(name); n += 1) name = `${base} ${n}`;
      taken.add(name);
      return { name, level };
    });
    split.push({ labelId: label.id, name: label.name, level: first, twins });
  }
  return { accountId: input.accountId, filled, typed, split };
}
