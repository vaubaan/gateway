/**
 * The qualified rights of a ported plugin (lot 7, Refacto 2026-12-20;
 * docs/handbook/plugin-sdk-6-porting.md, "Qualified rights"): how the one migration of rights
 * of the release turns a right on a 5.x qualified id (`vercel[prod].deploy`) into a right on
 * the label its qualifier becomes, never on the label that held it. One format for every
 * plugin, kept in `porting/qualifiers.yaml` beside the porting table: no archive carries it,
 * no gateway reads it. Goes with the 5.x contract.
 *
 *   service: vercel
 *   qualifiers:
 *     - qualifier: prod        # the word between brackets in a 5.x id
 *       label: production      # the label the migration writes on each account
 *       type: environment      # the type of the resources it holds
 *       name: production       # its one rule: name is production
 *
 * A qualifier that becomes a rule field gives `field` and `value` in place of `name`. Each
 * entry gives one exact rule (no `*`). Pure.
 */

import { CORE_SCHEMA, load } from 'js-yaml';

import { isList, isRecord } from './guards.ts';
import { DEFAULT_LABEL_NAME_RE } from './resource-types.ts';

export const QUALIFIERS_PATH = 'porting/qualifiers.yaml';

/** One qualifier: the label it becomes and the one rule of that label. */
export interface Qualifier {
  readonly qualifier: string;
  readonly label: string;
  readonly type: string;
  /** `name` for a rule on the name, otherwise the type's field the rule tests. */
  readonly field: string;
  readonly value: string;
}

export interface Qualifiers {
  readonly service: string;
  readonly qualifiers: readonly Qualifier[];
}

const isText = (x: unknown): x is string => typeof x === 'string' && x.trim() !== '';

/** Parses a qualifier conversion's text; throws on a shape it cannot read. */
export function parseQualifiers(text: string): Qualifiers {
  const doc: unknown = load(text, { schema: CORE_SCHEMA });
  if (!isRecord(doc) || !isText(doc.service) || !Array.isArray(doc.qualifiers)) {
    throw new Error('not a qualifier conversion: { service, qualifiers }');
  }
  const qualifiers = doc.qualifiers.map((entry: unknown, i): Qualifier => {
    const where = `qualifiers[${i}]`;
    if (!isRecord(entry)) throw new Error(`${where}: not a mapping`);
    for (const key of ['qualifier', 'label', 'type'] as const) {
      if (!isText(entry[key])) throw new Error(`${where}.${key}: required`);
    }
    const byName = entry.name !== undefined;
    const byField = entry.field !== undefined || entry.value !== undefined;
    if (byName === byField) {
      throw new Error(`${where}: give either name, or field and value`);
    }
    if (byName && !isText(entry.name)) throw new Error(`${where}.name: a word`);
    if (byField && (!isText(entry.field) || !isText(entry.value))) {
      throw new Error(`${where}: field and value, both words`);
    }
    return {
      qualifier: entry.qualifier as string,
      label: entry.label as string,
      type: entry.type as string,
      field: byName ? 'name' : (entry.field as string),
      value: byName ? (entry.name as string) : (entry.value as string),
    };
  });
  return { service: doc.service, qualifiers };
}

/**
 * The words a plugin's 5.x declaration qualifies risks with: its catalog's
 * `acceptable_in_envs` and, while it still declares them, its `paths.serviceLabels`. Stores
 * may hold rights on `<service>[<word>].<id>` for each. Pure; reads a definition of any shape.
 */
export function formerQualifiersOf(plugin: {
  readonly paths?: unknown;
  readonly catalog?: unknown;
}): string[] {
  const words = new Set<string>();
  const catalog = plugin.catalog;
  for (const risk of isRecord(catalog) && isList(catalog.risks) ? catalog.risks : []) {
    if (!isRecord(risk) || !isList(risk.acceptable_in_envs)) continue;
    for (const word of risk.acceptable_in_envs) if (typeof word === 'string') words.add(word);
  }
  const paths = plugin.paths;
  for (const label of isRecord(paths) && isList(paths.serviceLabels) ? paths.serviceLabels : []) {
    if (isRecord(label) && typeof label.name === 'string') words.add(label.name);
  }
  return [...words].sort();
}

/**
 * What is wrong with a qualifier conversion against the plugin's declaration: a former
 * qualifier with no entry (its rights would fall back to the base id and widen), an entry for
 * a word the 5.x declaration does not qualify, a qualifier twice, a label's name the gateway
 * refuses, a type the plugin does not declare, a field the type does not declare, a `*`.
 */
export function qualifiersIssues(
  conversion: Qualifiers,
  declaration: {
    readonly service: string;
    readonly resourceTypes: readonly {
      readonly id: string;
      readonly fields?: readonly { readonly name: string }[];
    }[];
    readonly formerQualifiers: readonly string[];
  },
): string[] {
  const issues: string[] = [];
  if (conversion.service !== declaration.service) {
    issues.push(`service is '${conversion.service}', not '${declaration.service}'`);
  }
  const given = new Set<string>();
  for (const entry of conversion.qualifiers) {
    const at = `qualifier '${entry.qualifier}'`;
    if (given.has(entry.qualifier)) issues.push(`${at}: given twice`);
    given.add(entry.qualifier);
    if (!declaration.formerQualifiers.includes(entry.qualifier)) {
      issues.push(`${at}: the SDK 5 declaration qualifies no risk with it`);
    }
    if (!DEFAULT_LABEL_NAME_RE.test(entry.label)) {
      issues.push(
        `${at}: a label's name (lowercase, at most 40 characters): '${entry.label.toLowerCase()}'`,
      );
    }
    if (entry.value.includes('*')) issues.push(`${at}: '${entry.value}' is a pattern, not a value`);
    const type = declaration.resourceTypes.find((t) => t.id === entry.type);
    if (type === undefined) {
      issues.push(`${at}: no resource type '${entry.type}'`);
      continue;
    }
    const fields = ['name', ...(type.fields ?? []).map((f) => f.name)];
    if (!fields.includes(entry.field)) {
      issues.push(`${at}: '${entry.field}' is no rule field of '${entry.type}'`);
    }
  }
  for (const word of declaration.formerQualifiers) {
    if (!given.has(word)) {
      issues.push(
        `qualifier '${word}': the SDK 5 declaration qualifies risks with it, and no entry says the label its rights go to`,
      );
    }
  }
  return issues;
}
