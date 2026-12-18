/**
 * An account's sorting rule read back as one sentence (spec §4.2): the editor's and the
 * account page's line, and the sentence a hold keeps of the rule that held a resource out
 * (risk model §4.7 "Future resources"), so that a refusal and the request its users read name it.
 */
import type { RuleCondition, RuleFuture, RuleOperator } from './sorting';
import { FUTURE_WORDS, SORTING_WORDS } from '../vocabulary';

/** A rule field and how a person reads it (`SortingFieldView` without its values). */
export interface FieldWord {
  readonly name: string;
  readonly word: string;
}

/** One condition in words: `main`, `not feat/legacy`, `branch type is preview`. */
function conditionText(condition: RuleCondition, fields: readonly FieldWord[]): string {
  const field = fields.find((f) => f.name === condition.field);
  if (condition.field === 'name') return `${condition.negated ? 'not ' : ''}${condition.glob}`;
  const word = field?.word ?? condition.field;
  return `${word} ${condition.negated ? 'is not' : 'is'} ${condition.glob}`;
}

/**
 * A rule read back: "branches matching feat/* and not feat/legacy → dev, new ones: auto".
 * `labelName` names its label, `null` for no label.
 */
export function sortingRuleSentence(
  rule: {
    readonly operator: RuleOperator;
    readonly future: RuleFuture;
    readonly conditions: readonly RuleCondition[];
  },
  labelName: string | null,
  fields: readonly FieldWord[],
  other: string,
): string {
  const target = labelName ?? SORTING_WORDS.noLabelChoice;
  if (rule.conditions.length === 0) return `${SORTING_WORDS.noCondition} → ${target}`;
  const joiner = rule.operator === 'and' ? ' and ' : ' or ';
  const what = rule.conditions.map((c) => conditionText(c, fields)).join(joiner);
  return `${other} matching ${what} → ${target}, new ones: ${FUTURE_WORDS[rule.future]}`;
}

/**
 * What a rule tests, as the labels table reads it beside its label, the label and what becomes
 * of new ones said apart: "project identifier is pgwump…", "branch matches main or release/*".
 */
export function ruleTestText(
  rule: { readonly operator: RuleOperator; readonly conditions: readonly RuleCondition[] },
  fields: readonly FieldWord[],
  one: string,
): string {
  if (rule.conditions.length === 0) return SORTING_WORDS.noCondition;
  const joiner = rule.operator === 'and' ? ' and ' : ' or ';
  return rule.conditions
    .map((condition) => {
      const word = fields.find((f) => f.name === condition.field)?.word ?? condition.field;
      if (condition.field === 'name') {
        return `${word} ${condition.negated ? 'does not match' : 'matches'} ${condition.glob}`;
      }
      const subject = word.toLowerCase().startsWith(one.toLowerCase()) ? word : `${one} ${word}`;
      return `${subject} ${condition.negated ? 'is not' : 'is'} ${condition.glob}`;
    })
    .join(joiner);
}
