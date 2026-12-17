/**
 * What a plugin declares for an account's ordered rules (SDK 3.6.0): the fields a rule's
 * condition may read beyond the resource's name and identifier, the presets an owner may
 * start from, whether the account holds a single resource, and the tools that touch no
 * data of the account (ADR each-label-carries-its-rights-a-mission-picks-labels; ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-13;
 * intent decide-once-what-an-agent-may-risk-on-my-account).
 *
 * All optional, and a host older than 3.6.0 ignores them: they only describe, the host
 * decides. Checked by `definePlugin` (`ruleDeclarationIssues`).
 */

import { isList, isRecord } from './guards.ts';
import type { PathsDeclaration } from './paths.ts';

/**
 * Fields every account has, which a plugin never declares: the resource's name (in the
 * service's word, `PathsDeclaration.nameWord`), its identifier at the service, and, when
 * the grant holds several levels, the level a resource sits at.
 */
export const BUILT_IN_RULE_FIELDS = ['name', 'identifier', 'level'] as const;

/** A field name, and each of its values: lowercase, a letter first. */
export const RULE_FIELD_NAME_RE = /^[a-z][a-z0-9-]{0,31}$/;

/** A label a preset writes: the grammar of an owner's label. */
export const PRESET_LABEL_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/**
 * Where the host reads a resource's value for a field:
 *   - `serviceLabelLevel`: the discovery label the plugin gives the resource at that level
 *     (Stripe's `test` / `live`), else `otherwise` (Supabase: `main` when not `preview`);
 *   - `metadata`: the string the plugin's discovery puts under that key of
 *     `Resource.metadata`.
 */
export type RuleFieldSource =
  | { readonly serviceLabelLevel: string; readonly otherwise?: string }
  | { readonly metadata: string };

/** A field a rule's condition may read: `type` main or preview, `mode` test or live. */
export interface RuleField {
  /** The key a condition names (`type`, `mode`, `environment`). */
  readonly name: string;
  /** How a person reads it, lowercase (`branch type`, `mode`). */
  readonly word: string;
  /** Every value it takes; a condition's glob is matched against one of them. */
  readonly values: readonly string[];
  readonly from: RuleFieldSource;
}

/** One condition of a preset's rule: a field, one glob on it, `not` to negate it. */
export interface PresetCondition {
  readonly field: string;
  readonly glob: string;
  readonly not?: boolean;
}

/** One ordered rule of a preset: the label it puts a resource in (`null`: no label). */
export interface PresetRule {
  readonly label: string | null;
  readonly operator: 'and' | 'or';
  readonly when: readonly PresetCondition[];
  /**
   * The resource type its label holds, one of `paths.grant`: required on a plugin whose grant
   * holds two levels (a label holds one type, and its rules catch only that type), absent
   * otherwise and on a rule into no label. Rules into one label name one type. Since SDK 5.1.0.
   */
  readonly level?: string;
}

/**
 * A common way to sort the account's resources, which an owner may pick when connecting:
 * it only writes rules and labels, and the labels it creates start closed.
 */
export interface RulePreset {
  /** Unique within the plugin, kebab-case (`main-and-releases`). */
  readonly id: string;
  /** What the owner reads in the picker (`Production: main and release branches`). */
  readonly title: string;
  /** Why, one sentence. */
  readonly why: string;
  /** In order: the first that matches places a resource. */
  readonly rules: readonly PresetRule[];
}

/** Every issue of the rule part of `paths`: `nameWord`, `ruleFields`, `presets`, `singleResource`. */
export function ruleDeclarationIssues(paths: Record<string, unknown>): string[] {
  const issues: string[] = [];
  if (paths.nameWord !== undefined) {
    if (typeof paths.nameWord !== 'string' || !/^[a-z][a-z -]{0,31}$/.test(paths.nameWord)) {
      issues.push('paths.nameWord: expected a lowercase word (name, path, domain)');
    }
  }
  const grant = isList(paths.grant) ? paths.grant : [];
  if (paths.singleResource !== undefined) {
    if (typeof paths.singleResource !== 'boolean') {
      issues.push('paths.singleResource: expected true or false');
    } else if (paths.singleResource && grant.length !== 1) {
      issues.push('paths.singleResource: an account of one resource grants one level');
    }
  }

  const discoveryLevels = new Map<string, Set<string>>();
  for (const label of isList(paths.serviceLabels) ? paths.serviceLabels : []) {
    if (isRecord(label) && label.readFrom === 'discovery' && typeof label.level === 'string') {
      const names = discoveryLevels.get(label.level) ?? new Set<string>();
      if (typeof label.name === 'string') names.add(label.name);
      discoveryLevels.set(label.level, names);
    }
  }

  const fields = new Map<string, Set<string>>();
  if (paths.ruleFields !== undefined) {
    if (!isList(paths.ruleFields) || paths.ruleFields.length === 0) {
      issues.push(
        'paths.ruleFields: expected a non-empty list of { name, word, values, from } when present',
      );
    } else {
      paths.ruleFields.forEach((field: unknown, i) => {
        const at = `paths.ruleFields[${i}]`;
        if (!isRecord(field)) {
          issues.push(`${at}: expected { name, word, values, from }`);
          return;
        }
        const name = field.name;
        if (typeof name !== 'string' || !RULE_FIELD_NAME_RE.test(name)) {
          issues.push(`${at}.name: expected a lowercase key, a letter first`);
          return;
        }
        if ((BUILT_IN_RULE_FIELDS as readonly string[]).includes(name)) {
          issues.push(`${at}.name: '${name}' is a field every account has; declare only others`);
          return;
        }
        if (fields.has(name)) issues.push(`${at}.name: '${name}' is declared twice`);
        if (typeof field.word !== 'string' || field.word.trim() === '') {
          issues.push(`${at}.word: expected how a person reads the field`);
        }
        const values = isList(field.values) ? field.values : [];
        if (values.length === 0) issues.push(`${at}.values: expected the values it takes`);
        const known = new Set<string>();
        values.forEach((value: unknown, j) => {
          if (typeof value !== 'string' || !RULE_FIELD_NAME_RE.test(value)) {
            issues.push(`${at}.values[${j}]: expected a lowercase value, a letter first`);
          } else if (known.has(value)) {
            issues.push(`${at}.values[${j}]: '${value}' is listed twice`);
          } else known.add(value);
        });
        fields.set(name, known);
        const from = field.from;
        if (isRecord(from) && typeof from.serviceLabelLevel === 'string') {
          const labels = discoveryLevels.get(from.serviceLabelLevel);
          if (labels === undefined) {
            issues.push(
              `${at}.from.serviceLabelLevel: '${from.serviceLabelLevel}' carries no service label given by discovery`,
            );
          } else {
            for (const label of labels) {
              if (!known.has(label)) {
                issues.push(`${at}.values: the service label '${label}' is not one of them`);
              }
            }
          }
          if (
            from.otherwise !== undefined &&
            (typeof from.otherwise !== 'string' || !known.has(from.otherwise))
          ) {
            issues.push(`${at}.from.otherwise: expected one of its values`);
          }
        } else if (isRecord(from) && typeof from.metadata === 'string' && from.metadata !== '') {
          // A key of Resource.metadata: the plugin's discovery is the judge of it.
        } else {
          issues.push(`${at}.from: expected { serviceLabelLevel, otherwise? } or { metadata }`);
        }
      });
    }
  }

  if (paths.presets !== undefined) {
    if (!isList(paths.presets) || paths.presets.length === 0) {
      issues.push(
        'paths.presets: expected a non-empty list of { id, title, why, rules } when present',
      );
      return issues;
    }
    const usable = new Set<string>(['name', 'identifier', ...fields.keys()]);
    if (grant.length > 1) usable.add('level');
    const ids = new Set<string>();
    paths.presets.forEach((preset: unknown, i) => {
      const at = `paths.presets[${i}]`;
      if (!isRecord(preset)) {
        issues.push(`${at}: expected { id, title, why, rules }`);
        return;
      }
      if (typeof preset.id !== 'string' || !/^[a-z][a-z0-9-]{0,47}$/.test(preset.id)) {
        issues.push(`${at}.id: expected a kebab-case id`);
      } else if (ids.has(preset.id)) issues.push(`${at}.id: '${preset.id}' is declared twice`);
      else ids.add(preset.id);
      for (const key of ['title', 'why'] as const) {
        if (typeof preset[key] !== 'string' || preset[key].trim() === '') {
          issues.push(`${at}.${key}: expected one sentence`);
        }
      }
      if (!isList(preset.rules) || preset.rules.length === 0) {
        issues.push(`${at}.rules: expected at least one rule`);
        return;
      }
      const levelOfLabel = new Map<unknown, unknown>();
      preset.rules.forEach((rule: unknown, j) => {
        const where = `${at}.rules[${j}]`;
        if (!isRecord(rule)) {
          issues.push(`${where}: expected { label, operator, when }`);
          return;
        }
        issues.push(...presetLevelIssues(where, rule, grant, levelOfLabel));
        if (
          rule.label !== null &&
          (typeof rule.label !== 'string' || !PRESET_LABEL_NAME_RE.test(rule.label))
        ) {
          issues.push(`${where}.label: expected a label name (lowercase, digits, - and _) or null`);
        }
        if (rule.operator !== 'and' && rule.operator !== 'or') {
          issues.push(`${where}.operator: expected 'and' or 'or'`);
        }
        if (!isList(rule.when) || rule.when.length === 0) {
          issues.push(`${where}.when: expected at least one condition`);
          return;
        }
        rule.when.forEach((condition: unknown, k) => {
          const c = `${where}.when[${k}]`;
          if (
            !isRecord(condition) ||
            typeof condition.field !== 'string' ||
            typeof condition.glob !== 'string'
          ) {
            issues.push(`${c}: expected { field, glob, not? }`);
            return;
          }
          if (!usable.has(condition.field)) {
            issues.push(`${c}.field: '${condition.field}' is no field of this plugin's accounts`);
          }
          if (condition.glob.trim() === '' || condition.glob.includes(',')) {
            issues.push(`${c}.glob: expected one glob`);
          }
          const values = fields.get(condition.field);
          if (
            values !== undefined &&
            !condition.glob.includes('*') &&
            !values.has(condition.glob)
          ) {
            issues.push(`${c}.glob: '${condition.glob}' is not a value of '${condition.field}'`);
          }
          if (condition.not !== undefined && typeof condition.not !== 'boolean') {
            issues.push(`${c}.not: expected true or false`);
          }
        });
      });
    });
  }
  return issues;
}

/**
 * The issues of a preset rule's `level`: on a grant of two levels, a rule into a label names
 * the type its label holds, the same for every rule into that label; otherwise none.
 */
function presetLevelIssues(
  where: string,
  rule: Record<string, unknown>,
  grant: readonly unknown[],
  levelOfLabel: Map<unknown, unknown>,
): string[] {
  const twoLevels = grant.length > 1;
  if (rule.label === null || !twoLevels) {
    return rule.level === undefined
      ? []
      : [
          `${where}.level: ${
            twoLevels ? 'a rule into no label' : 'a plugin granting one level'
          } names no resource type`,
        ];
  }
  if (typeof rule.level !== 'string' || !grant.includes(rule.level)) {
    return [
      `${where}.level: expected the resource type its label holds, one of ${grant.join(', ')}`,
    ];
  }
  const before = levelOfLabel.get(rule.label);
  if (before !== undefined && before !== rule.level) {
    return [
      `${where}.level: label '${String(rule.label)}' holds '${String(before)}' in an earlier rule`,
    ];
  }
  levelOfLabel.set(rule.label, rule.level);
  return [];
}

/** The fields a condition may read on this plugin's accounts, built-in ones first. Pure. */
export function ruleFieldNames(paths: Pick<PathsDeclaration, 'grant' | 'ruleFields'>): string[] {
  return [
    'name',
    'identifier',
    ...(paths.grant.length > 1 ? ['level'] : []),
    ...(paths.ruleFields ?? []).map((field) => field.name),
  ];
}
