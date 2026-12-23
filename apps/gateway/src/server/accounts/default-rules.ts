/**
 * The plugin's default rules, written when an account is connected (risk model §2.3; intent
 * "Start from a plugin's default rules"): each non-root type's rules, in the order the plugin
 * declares its types and their rules, every label they name created with no rights. Nothing
 * links the account to them afterwards: a later version of the plugin rewrites nothing.
 *
 * A condition read from the account (`from: { metadata }`) takes its value from the metadata
 * discovery gave the type's parent (the root, or the one resource of the parent's type): a
 * list matches any of its values, a string matches exactly. No such value (absent, empty, a
 * value with `*`, which a glob would read as any run): the rule is not written, and what it
 * would have caught stays Unsorted, with no rights (P783). A negated `from` in an OR rule is
 * refused when the plugin is built and loaded (`resourceTypeIssues`): it never reaches here.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import type { RuleCondition, RuleOperator } from '../../lib/labels/sorting';
import type { SortingInput } from '../store/repositories/account-sorting';

/** What a default rule may read of the account: its discovered resources' type and metadata. */
export interface DiscoveredForRules {
  readonly type?: string | null;
  readonly metadata?: Readonly<Record<string, unknown>> | null;
}

/** The sorting to write at connection, or `null` for a plugin without resource types. */
export function defaultSortingOf(
  plugin: { readonly resourceTypes?: readonly ResourceType[] },
  discovered: readonly DiscoveredForRules[],
): SortingInput | null {
  const types = plugin.resourceTypes;
  if (types === undefined) return null;
  const labels: { name: string; level: string }[] = [];
  const rules: SortingInput['rules'][number][] = [];
  for (const type of types) {
    if (type.parent === undefined) continue;
    const parentMetadata = metadataOfParent(types, type, discovered);
    for (const rule of type.defaultRules ?? []) {
      const known = labels.find((l) => l.name === rule.label);
      // One label holds one type: a name another type already took is not written twice.
      if (known && known.level !== type.id) continue;
      const written = conditionsOf(rule.operator, rule.when, type, parentMetadata);
      if (written === null) continue;
      if (!known) labels.push({ name: rule.label, level: type.id });
      for (const conditions of written) {
        rules.push({ label: rule.label, operator: rule.operator, conditions });
      }
    }
  }
  return { labels, rules, rights: [] };
}

/** The metadata of the type's parent: the one discovered resource of the parent's type. */
function metadataOfParent(
  types: readonly ResourceType[],
  type: ResourceType,
  discovered: readonly DiscoveredForRules[],
): Readonly<Record<string, unknown>> | null {
  const parent = types.find((t) => t.id === type.parent);
  if (!parent) return null;
  const ofParent = discovered.filter((r) => r.type === parent.id);
  return ofParent.length === 1 ? (ofParent[0]?.metadata ?? null) : null;
}

type DefaultCondition = NonNullable<ResourceType['defaultRules']>[number]['when'][number];

/**
 * The rules one default rule writes: one, its `from` values in place. A list read by `from`
 * matches any of its values: an OR rule gets one condition per value, an AND rule is written
 * once per value. Negated, it matches none of them: an AND rule gets one negated condition per
 * value; an OR rule cannot say it and is not written. `null`: not written (see above).
 */
function conditionsOf(
  operator: RuleOperator,
  when: readonly DefaultCondition[],
  type: ResourceType,
  parentMetadata: Readonly<Record<string, unknown>> | null,
): RuleCondition[][] | null {
  let written: RuleCondition[][] = [[]];
  for (const condition of when) {
    const negated = condition.not === true;
    const values =
      condition.from === undefined
        ? condition.glob === undefined
          ? []
          : [condition.glob]
        : exactValues(parentMetadata?.[condition.from.metadata]);
    if (values.length === 0) return null;
    const each = values.map((glob) => ({ field: condition.field, glob, negated }));
    // Any of the values (or, negated, none of them): in the rule's own operator when it says
    // that, else one rule per value. "None of" in an OR rule is refused by the SDK.
    const inRule = each.length === 1 || (operator === 'or') !== negated;
    if (!inRule && operator === 'or') {
      throw new Error(`default rule of ${type.id}: a negated from in an 'or' rule`);
    }
    written = inRule
      ? written.map((conditions) => [...conditions, ...each])
      : written.flatMap((conditions) => each.map((one) => [...conditions, one]));
  }
  return written;
}

/** The account's own values a condition matches exactly: none when one could act as a glob. */
function exactValues(value: unknown): string[] {
  const values = typeof value === 'string' ? [value] : Array.isArray(value) ? value : [];
  const strings = values.filter((v): v is string => typeof v === 'string' && v !== '');
  return strings.some((v) => v.includes('*')) ? [] : strings;
}
