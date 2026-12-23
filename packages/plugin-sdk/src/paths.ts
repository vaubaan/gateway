/**
 * The paths declaration of SDK 5 (`PathsDeclaration`): no longer a member of `ServicePlugin`
 * (SDK 6.0 declares `resourceTypes`), kept as the shape the gateway builds its label view
 * with (`labelPathsOf`) from a plugin's resource types.
 *
 * ADR  : docs/decisions/a-plugin-declares-levels-labels-and-rule-names-on-its-paths.md.
 * Intent : docs/intents/scope-a-mission-with-my-own-labels.md.
 *
 * Every slice a classifier emits is a path of the data model
 * (`vercel.project[web].env[preview]…`). The declaration names, on those paths, the
 * levels a person reads (each in the service's own word), the levels a mission ticks,
 * the words the service itself gives some items (`serviceLabels`), where a person
 * labels items their own way (`userLabels`), what a "Never in the same mission" rule may
 * name. The host derives its screens
 * and its rules from it.
 */

import type { RuleField, RulePreset } from './rule-declaration.ts';

/** A word in its singular and plural, lowercase, as a person reads it after a count. */
export interface ServiceWord {
  /** `repository`, `project`, `environment`. */
  readonly one: string;
  /** `repositories`, `projects`, `environments`. */
  readonly other: string;
}

/** One level of the plugin's paths: an entity of its data model, in the service's word. */
export interface PathLevel {
  /** The entity of `dataModel` the level is (`repo`, `project`, `env`). */
  readonly entity: string;
  /** What the service calls one item of it and several (`repository` / `repositories`). */
  readonly word: ServiceWord;
  /**
   * The level above whose item names this level's items, when an identifier is unique only
   * inside it (a git branch inside its repository): an item's ref is then its parent's ref,
   * `QUALIFIED_REF_SEPARATOR` and its own identifier (`acme/web:main`, `qualifiedRef`), and
   * a call naming an item of the level is checked against the mission whether discovery
   * listed the item yet or not (a branch made since). One of the levels above, containing
   * this one in the data model. Absent: the identifier alone is the ref. Since SDK 3.2.0.
   */
  readonly qualifiedBy?: string;
  /**
   * The verb leaves whose identifier names an item of this level as well, under the same
   * parent (GitHub's `branch[feat/x].propose-to[main]`: a pull request names its base
   * `main` beside its head): the host reads that identifier as one more item of the level,
   * so the call is placed in that item's label too (risk model
   * §4.7). Only on a level `qualifiedBy` another; a leaf is no entity of the data model.
   * Absent: a leaf's identifier names no item. Since SDK 4.0.0.
   */
  readonly alsoNamedBy?: readonly string[];
}

/**
 * Where a service label is read:
 *   - `path`: the identifier of its level on the call's path is the label itself
 *     (Vercel's `env[prod]`); a wildcard or a list there names no single label;
 *   - `discovery`: the plugin's discovery gives the label to the items it describes
 *     (a Supabase preview branch, `Resource.env` until labels replace environments).
 */
export type ServiceLabelSource = 'path' | 'discovery';

/**
 * A word that exists at the service with an effect there: Vercel's production, preview
 * and development; `preview` on a Supabase preview branch. Never a word the service does
 * not have: the person's own words are `userLabels`.
 */
export interface PathServiceLabel {
  /**
   * The label as missions and the catalog's environment-qualified risks name it (`prod`,
   * `preview`): lowercase, the grammar of an environment label.
   */
  readonly name: string;
  /** The service's own word when it differs from `name` (`production` for `prod`). */
  readonly word?: string;
  /** The level the label sits on: one of `levels`. */
  readonly level: string;
  readonly readFrom: ServiceLabelSource;
  /** What the label does at the service, one sentence. */
  readonly effect: string;
}

/** How the items of a level match a pattern of the person: by their identifier or their name. */
export type LabelPatternTarget = 'identifier' | 'name';

/**
 * A level on which a person gives labels of their own: to every item matching a pattern
 * (a glob, `*` for any run of characters), by hand, or both. Gmail correspondents by
 * domain: `{ level: 'correspondent', pattern: { on: 'identifier', example: '*@acme.com' },
 * byHand: true }`.
 */
export interface UserLabelLevel {
  /** One of `levels`. */
  readonly level: string;
  /** Labels given by pattern, and what the pattern is matched against; absent: by hand only. */
  readonly pattern?: {
    readonly on: LabelPatternTarget;
    /** A pattern the editor shows as an example (`web-*`, `*@acme.com`). */
    readonly example: string;
  };
  /** Labels given by hand to the items a person ticks. */
  readonly byHand: boolean;
  /**
   * The level's items are never listed: a call names them on its path (Gmail's
   * correspondents, `correspondent[<address>]`), and its labels qualify the permissions
   * of the catalog entries `qualified_by` it (risk model §4.4): a mission accepts such a
   * risk per label of the account, and for what no label is given to (`NOT_LABELLED`).
   * A label is given by its pattern, matched on the identifier, or by hand to
   * identifiers the person writes. Not a level of `grant` nor of `ruleCanName`. The
   * classifier gives the labels itself (`ClassifyAccount.labels`, `labelsOfIdentifier`)
   * and names the label at this level of the slices it emits. Since SDK 3.3.0.
   */
  readonly qualifies?: boolean;
}

/**
 * The top of the plugin's resource tree: the account itself (ADR
 * a-plugin-declares-its-resource-tree-from-root). Its word names the built-in label root
 * ("account", "whole repository", "team"). Since SDK 5.0.0.
 */
export interface PathRoot {
  readonly word: ServiceWord;
}

export interface PathsDeclaration {
  /** The root of the tree, the account itself, in the service's word. Since SDK 5.0.0. */
  readonly root: PathRoot;
  /** The levels a person reads, from the top of the paths down, each in the service's word. */
  readonly levels: readonly PathLevel[];
  /** The levels a mission ticks (GitHub's repositories today): one or more of `levels`. */
  readonly grant: readonly string[];
  /** The words the service gives some items, with an effect there. Absent: none. */
  readonly serviceLabels?: readonly PathServiceLabel[];
  /** The levels where a person labels items their own way; at least one. */
  readonly userLabels: readonly UserLabelLevel[];
  /** The levels whose labels a "Never in the same mission" rule may name; empty: no rule. */
  readonly ruleCanName: readonly string[];
  /**
   * The name field of a rule's condition, in the service's word (`path`, `domain`).
   * Absent: `name`. Since SDK 3.6.0.
   */
  readonly nameWord?: string;
  /** Fields a rule's condition may read beyond name and identifier. Since SDK 3.6.0. */
  readonly ruleFields?: readonly RuleField[];
  /** Ways to sort the account an owner may start from. Since SDK 3.6.0. */
  readonly presets?: readonly RulePreset[];
  /**
   * The account holds one resource of its grant (a mailbox): a call naming none is a call
   * on it, and the host shows no "account" label. Since SDK 3.6.0.
   */
  readonly singleResource?: boolean;
}

/**
 * The word of what a mission ticks: the word of the grant's level, or of its levels
 * joined (`domain or list` / `domains and lists`). Pure.
 */
export function grantWord(paths: Pick<PathsDeclaration, 'levels' | 'grant'>): ServiceWord {
  const words = paths.grant
    .map((entity) => paths.levels.find((level) => level.entity === entity)?.word)
    .filter((word): word is ServiceWord => word !== undefined);
  return {
    one: words.map((word) => word.one).join(' or '),
    other: words.map((word) => word.other).join(' and '),
  };
}
