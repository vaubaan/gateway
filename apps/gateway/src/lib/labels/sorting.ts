/**
 * An account's ordered rules, which sort its resources into disjoint labels, as pure
 * functions (ADR each-label-carries-its-rights-a-mission-picks-labels; risk model §4.7;
 * intent decide-once-what-an-agent-may-risk-on-my-account, "Sort what my account holds
 * into labels").
 *
 * Like a firewall: the first rule that matches a resource puts it in that rule's label, so
 * no resource is in two labels; a resource no rule matches is in no label. A rule is
 * boolean: one operator, AND or OR, over its conditions; a condition is a field and one
 * glob on it, which `negated` turns around; no parentheses.
 *
 * A value may be unknown (`undefined`): a rule field the call does not give for a resource
 * the account does not list yet (risk model §6). A rule that cannot be told true or false
 * without it is undecidable, and an undecidable rule before the one that would catch the
 * resource leaves it in no label: in doubt, closed. A listed resource's missing value is not
 * unknown: it matches no glob, so its negation holds.
 *
 * Browser-safe, no IO.
 */

import { matchesLabelPattern } from '@vaubaan/shared/label-pattern';

/** The fields every account has: the resource's name, and its identifier at the service. */
export const NAME_FIELD = 'name';
export const IDENTIFIER_FIELD = 'identifier';
/** The built-in field on an account with two resource types: the type a resource is of. */
export const LEVEL_FIELD = 'level';

export const RULE_OPERATORS = ['and', 'or'] as const;
export type RuleOperator = (typeof RULE_OPERATORS)[number];

export interface RuleCondition {
  readonly field: string;
  /** One glob: `*` stands for any run of characters, every other character for itself. */
  readonly glob: string;
  readonly negated: boolean;
}

export interface SortingRule {
  /** The label it puts a resource in; `null`: no label. */
  readonly labelId: string | null;
  readonly operator: RuleOperator;
  readonly conditions: readonly RuleCondition[];
  /**
   * The resource type of its label, on an account with two (Brevo's `domain` or `list`): the
   * rule catches only resources of that type (risk model §4.7, "Two-level grants"; intent
   * "Keep each label to one resource type"). Absent or `null`: every resource.
   */
  readonly level?: string | null;
}

/** A resource's value for a field; `null` when the resource has none; `undefined`: unknown. */
export type FieldReader = (field: string) => string | null | undefined;

/**
 * Whether one condition holds: a missing value matches no glob, so its negation holds; an
 * unknown one: `undefined`, neither.
 */
export function conditionVerdict(condition: RuleCondition, read: FieldReader): boolean | undefined {
  const value = read(condition.field);
  if (value === undefined) return undefined;
  const matched = value !== null && matchesLabelPattern(condition.glob, value);
  return condition.negated ? !matched : matched;
}

/** Whether one condition holds, an unknown value read as none (the screens' reading). */
export function conditionHolds(condition: RuleCondition, read: FieldReader): boolean {
  return conditionVerdict(condition, (field) => read(field) ?? null) === true;
}

/**
 * Whether the rule matches: a resource of its label's type, then every condition (AND) or one
 * of them (OR); none: never. `undefined`: undecidable, an unknown value deciding it.
 */
export function ruleVerdict(rule: SortingRule, read: FieldReader): boolean | undefined {
  if (rule.conditions.length === 0) return false;
  if (rule.level != null && read(LEVEL_FIELD) !== rule.level) return false;
  const verdicts = rule.conditions.map((c) => conditionVerdict(c, read));
  const decisive = rule.operator === 'and' ? false : true;
  if (verdicts.includes(decisive)) return decisive;
  return verdicts.includes(undefined) ? undefined : !decisive;
}

/** Whether the rule matches, an undecidable one never. */
export function ruleMatches(rule: SortingRule, read: FieldReader): boolean {
  return ruleVerdict(rule, read) === true;
}

/**
 * The index of the first rule that matches, or `-1`: the rule that caught the resource,
 * which the account page shows beside it. An undecidable rule before it: `-1`, in no label.
 */
export function catchingRule(rules: readonly SortingRule[], read: FieldReader): number {
  for (const [index, rule] of rules.entries()) {
    const verdict = ruleVerdict(rule, read);
    if (verdict === true) return index;
    if (verdict === undefined) return -1;
  }
  return -1;
}

/** Whether an undecidable rule comes before any rule that matches: placed nowhere until known. */
export function placementUndecided(rules: readonly SortingRule[], read: FieldReader): boolean {
  return undecidableRule(rules, read) !== null;
}

/**
 * The undecidable rule that stops the placement, with the field it cannot read, or `null`:
 * what a refusal names so a person knows which rule to change.
 */
export function undecidableRule(
  rules: readonly SortingRule[],
  read: FieldReader,
): { readonly index: number; readonly field: string } | null {
  for (const [index, rule] of rules.entries()) {
    const verdict = ruleVerdict(rule, read);
    if (verdict === true) return null;
    if (verdict === undefined) {
      const unknown = rule.conditions.find((c) => read(c.field) === undefined);
      return { index, field: unknown?.field ?? '' };
    }
  }
  return null;
}

/**
 * The rules with the resource type of the label each one fills (`levelOf`, by label id or key):
 * on an account with two types, a rule catches only resources of its label's type.
 */
export function withLabelLevels<R extends SortingRule>(
  rules: readonly R[],
  levelOf: (labelId: string) => string | null | undefined,
): R[] {
  return rules.map((rule) => {
    const level = rule.labelId === null ? null : (levelOf(rule.labelId) ?? null);
    return level === null ? rule : { ...rule, level };
  });
}

/** The label the rules put a resource in, or `null` (no label). */
export function labelOfResource(rules: readonly SortingRule[], read: FieldReader): string | null {
  const index = catchingRule(rules, read);
  return index === -1 ? null : (rules[index]?.labelId ?? null);
}

/** A resource's two built-in fields, then whatever else `extra` reads. */
export function resourceFields(
  resource: { readonly ref: string; readonly displayName: string },
  extra: FieldReader = () => null,
): FieldReader {
  return (field) => {
    if (field === NAME_FIELD) return resource.displayName;
    if (field === IDENTIFIER_FIELD) return resource.ref;
    return extra(field);
  };
}

/**
 * The condition of an exact rule on one resource (spec §4.2, "a resource ticked by hand is saved
 * as an exact-name rule"): its name; a name that is empty, or holds `*` or `,` (a pattern reads
 * them as a wildcard and a separator), cannot be matched exactly, so the rule then tests the
 * identifier. Migration 0078 writes the same rule for each resource a hold kept out.
 */
export function exactConditionOf(resource: {
  readonly ref: string;
  readonly name: string;
}): RuleCondition {
  return resource.name === '' || resource.name.includes('*') || resource.name.includes(',')
    ? { field: IDENTIFIER_FIELD, glob: resource.ref, negated: false }
    : { field: NAME_FIELD, glob: resource.name, negated: false };
}
