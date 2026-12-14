/**
 * The account's rules and labels as the editor holds them before saving, pure (spec §4.2;
 * risk model §4.7, "A label edited in place"): the draft made from the server's view, each
 * rule read back as a sentence, the body the preview and the save send, and whether the draft
 * differs from what is saved. A label keeps its id through a rename, so the missions picking
 * it keep it; a new one has a local key until saved. Each label's rights are part of the draft
 * (`@/lib/labels/rights`), keyed like the label (the built-in ones by their stored name).
 */
import type { RuleCondition, RuleFuture, RuleOperator } from '@/lib/labels/sorting';
import { futureApplied, SORTING_WORDS } from '@/lib/vocabulary';
import type {
  SortingFieldView,
  SortingPresetView,
  SortingView,
} from '@/server/accounts/sorting-service';

import type { DraftRight } from '@/lib/labels/rights';

export interface DraftLabel {
  /** Stable in the editor: the label's id, or `new:<n>` for one not saved yet. */
  readonly key: string;
  readonly id: string | null;
  readonly name: string;
}

export interface DraftRule {
  readonly key: string;
  /** The key of the label it puts resources in; `null`: no label. */
  readonly label: string | null;
  readonly operator: RuleOperator;
  readonly future: RuleFuture;
  readonly conditions: readonly RuleCondition[];
}

export interface Draft {
  readonly labels: readonly DraftLabel[];
  readonly rules: readonly DraftRule[];
  /** Every label's rights; `label` is the label's key (`*account`, `*open` for the built-in). */
  readonly rights: readonly DraftRight[];
}

/** The draft of what is saved now. */
export function draftOf(view: SortingView): Draft {
  const userLabels = view.labels.filter((l) => l.builtin === null);
  const keyOf = new Map(userLabels.map((l) => [l.name, l.id]));
  return {
    labels: userLabels.map((l) => ({ key: l.id, id: l.id, name: l.name })),
    rules: view.rules.map((rule, index) => ({
      key: `rule:${index}`,
      label: rule.label === null ? null : (keyOf.get(rule.label) ?? null),
      operator: rule.operator,
      // Only `auto` is applied (`futureApplied`) and accepted: the next save writes what applies.
      future: 'auto' as const,
      conditions: rule.conditions,
    })),
    rights: view.rights.flatMap(({ label, ...right }) => {
      const key = label.startsWith('*') ? label : keyOf.get(label);
      return key === undefined ? [] : [{ ...right, label: key }];
    }),
  };
}

/** The body of `POST …/sorting/preview` and `PUT …/sorting`, rights included. */
export function bodyOf(draft: Draft, revision: string, confirm = false) {
  const nameOf = new Map(draft.labels.map((l) => [l.key, l.name.trim()]));
  return {
    revision,
    labels: draft.labels.map((l) =>
      l.id === null ? { name: l.name.trim() } : { id: l.id, name: l.name.trim() },
    ),
    rules: draft.rules.map((rule) => ({
      label: rule.label === null ? null : (nameOf.get(rule.label) ?? null),
      operator: rule.operator,
      future: rule.future,
      conditions: rule.conditions,
    })),
    rights: draft.rights.flatMap(({ label, ...right }) => {
      const name = label.startsWith('*') ? label : nameOf.get(label);
      return name === undefined ? [] : [{ ...right, label: name }];
    }),
    ...(confirm ? { confirm: true } : {}),
  };
}

/** Whether the draft writes something other than what is saved. */
export function isChanged(draft: Draft, saved: Draft): boolean {
  return JSON.stringify(bodyOf(draft, '')) !== JSON.stringify(bodyOf(saved, ''));
}

/** Why the draft cannot be previewed or saved yet, or `null`. */
export function problemOf(draft: Draft): string | null {
  const names = draft.labels.map((l) => l.name.trim());
  if (names.some((n) => n === '')) return 'Every label needs a name.';
  if (names.some((n) => n.startsWith('*'))) return "A label's name never starts with *.";
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice !== undefined) return `Two labels are named ${twice}.`;
  if (draft.rights.some((r) => !Number.isInteger(r.quota) || r.quota < 1)) {
    return 'Every allowed action needs a quota of at least 1.';
  }
  if (draft.rules.some((r) => r.conditions.some((c) => c.glob.trim() === ''))) {
    return 'Every condition needs a value.';
  }
  return null;
}

/** One condition in words: `main`, `not feat/legacy`, `branch type is preview`. */
function conditionText(condition: RuleCondition, fields: readonly SortingFieldView[]): string {
  const field = fields.find((f) => f.name === condition.field);
  if (condition.field === 'name') return `${condition.negated ? 'not ' : ''}${condition.glob}`;
  const word = field?.word ?? condition.field;
  return `${word} ${condition.negated ? 'is not' : 'is'} ${condition.glob}`;
}

/**
 * A rule read back: "branches matching feat/* and not feat/legacy → dev, new ones: auto".
 * `labelName` names its label, `null` for no label.
 */
export function ruleSentence(
  rule: Pick<DraftRule, 'operator' | 'future' | 'conditions'>,
  labelName: string | null,
  fields: readonly SortingFieldView[],
  other: string,
): string {
  const target = labelName ?? SORTING_WORDS.noLabelChoice;
  if (rule.conditions.length === 0) return `${SORTING_WORDS.noCondition} → ${target}`;
  const joiner = rule.operator === 'and' ? ' and ' : ' or ';
  const what = rule.conditions.map((c) => conditionText(c, fields)).join(joiner);
  return `${other} matching ${what} → ${target}, new ones: ${futureApplied(rule.future)}`;
}

/** The rules in a new order: the one at `from` moved to `to`. */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}

/**
 * The draft with a preset's rules in place of the draft's (spec §4.2: "An account with no rule
 * yet opens on its plugin's presets"): a label it names that the draft has keeps its key (and
 * its rights), one it does not have is new; labels it does not name stay. Rights are never
 * written: a new label starts closed. Nothing is saved until the owner saves.
 */
export function withPreset(draft: Draft, preset: SortingPresetView, newKey: () => string): Draft {
  const labels = [...draft.labels];
  const keyOf = (name: string): string => {
    const found = labels.find((l) => l.name.trim() === name);
    if (found) return found.key;
    const key = newKey();
    labels.push({ key, id: null, name });
    return key;
  };
  const rules = preset.rules.map((rule, index) => ({
    key: `rule:preset:${preset.id}:${index}`,
    label: rule.label === null ? null : keyOf(rule.label),
    operator: rule.operator,
    future: rule.future,
    conditions: rule.conditions,
  }));
  return { ...draft, labels, rules };
}

/**
 * The draft with one resource put in a label by hand (spec §4.2, "a resource ticked by hand is
 * saved as an exact-name rule"): an exact rule at the top of the list, so it catches that
 * resource alone whatever the rules below say. A name holding `*` cannot be matched exactly by
 * a glob, so the rule then tests the identifier. `label` is a label's key, `null` for no label.
 */
export function withResourcePlaced(
  draft: Draft,
  resource: { readonly ref: string; readonly name: string },
  label: string | null,
  key: string,
): Draft {
  const condition: RuleCondition = resource.name.includes('*')
    ? { field: 'identifier', glob: resource.ref, negated: false }
    : { field: 'name', glob: resource.name, negated: false };
  const rule: DraftRule = { key, label, operator: 'or', future: 'auto', conditions: [condition] };
  return { ...draft, rules: [rule, ...draft.rules] };
}
