/**
 * What a plugin declares for an account's ordered rules (SDK 3.6.0): the fields a rule's
 * condition may read beyond the resource's name and identifier, the presets an owner may
 * start from, whether the account holds a single resource, and the tools that touch no
 * data of the account (ADR each-label-carries-its-rights-a-mission-picks-labels; ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-13;
 * intent decide-once-what-an-agent-may-risk-on-my-account).
 *
 * Part of the SDK 5 `PathsDeclaration`, which the gateway builds from an SDK 6 plugin's
 * resource types for its label view: only the shapes, no check (SDK 6 checks resource types).
 */

import type { PathsDeclaration } from './paths.ts';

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

/** The fields a condition may read on this plugin's accounts, built-in ones first. Pure. */
export function ruleFieldNames(paths: Pick<PathsDeclaration, 'grant' | 'ruleFields'>): string[] {
  return [
    'name',
    'identifier',
    ...(paths.grant.length > 1 ? ['level'] : []),
    ...(paths.ruleFields ?? []).map((field) => field.name),
  ];
}
