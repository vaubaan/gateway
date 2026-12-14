/**
 * The account's rules and labels as the editor holds them before saving, pure (spec §4.2;
 * risk model §4.7, "A label edited in place"): the draft made from the server's view, each
 * rule read back as a sentence, the body the preview and the save send, and whether the draft
 * differs from what is saved. A label keeps its id through a rename, so the missions picking
 * it keep it; a new one has a local key until saved.
 */
import type { RuleCondition, RuleFuture, RuleOperator } from '@/lib/labels/sorting';
import { FUTURE_WORDS, SORTING_WORDS } from '@/lib/vocabulary';
import type { SortingFieldView, SortingView } from '@/server/accounts/sorting-service';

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
      future: rule.future,
      conditions: rule.conditions,
    })),
  };
}

/** The body of `POST …/sorting/preview` and `PUT …/sorting`; rights are left out (kept). */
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
  return `${other} matching ${what} → ${target}, new ones: ${FUTURE_WORDS[rule.future]}`;
}

/** The rules in a new order: the one at `from` moved to `to`. */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}
