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

/** What becomes of a resource a rule matches later: placed, left in no label, or asked. */
export const RULE_FUTURES = ['auto', 'never', 'approval'] as const;
export type RuleFuture = (typeof RULE_FUTURES)[number];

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

/** A resource's value for a field; `null` when the resource has none. */
export type FieldReader = (field: string) => string | null;

/** Whether one condition holds: a missing value matches no glob, so its negation holds. */
export function conditionHolds(condition: RuleCondition, read: FieldReader): boolean {
  const value = read(condition.field);
  const matched = value !== null && matchesLabelPattern(condition.glob, value);
  return condition.negated ? !matched : matched;
}

/**
 * Whether the rule matches: a resource of its label's type, then every condition (AND) or one
 * of them (OR); none: never.
 */
export function ruleMatches(rule: SortingRule, read: FieldReader): boolean {
  if (rule.conditions.length === 0) return false;
  if (rule.level != null && read(LEVEL_FIELD) !== rule.level) return false;
  return rule.operator === 'and'
    ? rule.conditions.every((c) => conditionHolds(c, read))
    : rule.conditions.some((c) => conditionHolds(c, read));
}

/**
 * The index of the first rule that matches, or `-1`: the rule that caught the resource,
 * which the account page shows beside it.
 */
export function catchingRule(rules: readonly SortingRule[], read: FieldReader): number {
  return rules.findIndex((rule) => ruleMatches(rule, read));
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
 * as an exact-name rule"): its name; a name holding `*` cannot be matched exactly by a glob, so
 * the rule then tests the identifier.
 */
export function exactConditionOf(resource: {
  readonly ref: string;
  readonly name: string;
}): RuleCondition {
  return resource.name.includes('*')
    ? { field: IDENTIFIER_FIELD, glob: resource.ref, negated: false }
    : { field: NAME_FIELD, glob: resource.name, negated: false };
}

/**
 * Whether a rule is a user's hand placement of this one resource (spec §4.2, "a resource
 * ticked by hand is saved as an exact-name rule"): one condition, not negated, no `*`, naming
 * it exactly by name or identifier, into a label, new ones `auto`. Such a rule releases the
 * hold a rule's `never` or `approval` put on the resource (risk model §4.7).
 */
export function placesByHand(
  rule: Pick<SortingRule, 'labelId' | 'conditions'> & { readonly future: RuleFuture },
  resource: { readonly ref: string; readonly displayName: string },
): boolean {
  const [only] = rule.conditions;
  if (rule.labelId === null || rule.future !== 'auto' || rule.conditions.length !== 1) return false;
  if (only === undefined || only.negated || only.glob.includes('*')) return false;
  if (only.field === NAME_FIELD) return only.glob === resource.displayName;
  return only.field === IDENTIFIER_FIELD && only.glob === resource.ref;
}
