/**
 * `ServicePlugin.paths` — what a plugin declares on the paths it already produces (SDK 3.0).
 *
 * ADR  : docs/decisions/a-plugin-declares-levels-labels-and-rule-names-on-its-paths.md.
 * Intent : docs/intents/scope-a-mission-with-my-own-labels.md.
 *
 * Every slice a classifier emits is a path of the data model
 * (`vercel.project[web].env[preview]…`). The declaration names, on those paths, the
 * levels a person reads (each in the service's own word), the levels a mission ticks,
 * the words the service itself gives some items (`serviceLabels`), where a person
 * labels items their own way (`userLabels`), what a "Never in the same mission" rule may
 * name, and what the plugin suggests without applying. The host derives its screens
 * and its rules from it; `definePlugin` checks it against the data model
 * (`paths-issues.ts`). It replaces `resourceNoun`, `envOf` and the data model's
 * `envScopable` of SDK 2.
 */

import { NO_SINGLE_ENV, type EnvDeriver } from '@vaubaan/policy-engine';
import type { Slice } from '@vaubaan/shared';
import { NOT_LABELLED } from '@vaubaan/shared/label-pattern';

import type { RuleField, RulePreset } from './rule-declaration.ts';

export { NO_SINGLE_ENV };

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

/** A label the plugin suggests on a level of `userLabels`; shown, never applied. */
export interface LabelSuggestion {
  readonly label: {
    readonly name: string;
    readonly level: string;
    /** The pattern it would match; absent: given by hand. */
    readonly pattern?: string;
    /**
     * A key of `Resource.metadata` the plugin's discovery sets to `true` on the items the
     * label would be given today (GitHub's `protected` branches): the host shows them with
     * the suggestion, and gives the label by hand to them when the person adds it. Only on
     * a label given by hand (no `pattern`). Since SDK 3.2.0.
     */
    readonly marked?: string;
  };
  /** Why, one sentence. */
  readonly why: string;
}

/** A "Never in the same mission" rule the plugin suggests on labels it knows; shown, never applied. */
export interface RuleSuggestion {
  /** Two labels a mission never holds together: service labels or labels it suggests. */
  readonly rule: { readonly apart: readonly [string, string] };
  /** Why, one sentence. */
  readonly why: string;
}

export type PathSuggestion = LabelSuggestion | RuleSuggestion;

export interface PathsDeclaration {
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
  /** Labels and rules shown to the person as suggestions, never applied. */
  readonly suggest?: readonly PathSuggestion[];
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

/** The levels a label sits on, service's or person's, in the order of `levels`. Pure. */
export function labelledLevels(paths: PathsDeclaration): string[] {
  const labelled = new Set<string>([
    ...(paths.serviceLabels ?? []).map((label) => label.level),
    ...paths.userLabels.map((user) => user.level),
  ]);
  return paths.levels.map((level) => level.entity).filter((entity) => labelled.has(entity));
}

/**
 * The service label a slice names on its path, for the host's environment resolution
 * (`envResolverFor` of the policy engine): the label read at a level whose labels come
 * from the path; `NO_SINGLE_ENV` when that level holds a wildcard, a list or an
 * identifier that is no label the declaration gives it (the slice then reaches several
 * labels, or one the service does not have, and no resource label stands in);
 * `undefined` when the slice does not name the level, so the resource's label applies.
 * `undefined` as a whole when no label is read from the path. Pure.
 */
export function serviceLabelOnPath(paths: PathsDeclaration): EnvDeriver | undefined {
  const byLevel = new Map<string, Set<string>>();
  for (const label of paths.serviceLabels ?? []) {
    if (label.readFrom !== 'path') continue;
    const names = byLevel.get(label.level) ?? new Set<string>();
    names.add(label.name);
    byLevel.set(label.level, names);
  }
  if (byLevel.size === 0) return undefined;
  return (slice: Slice) => {
    for (let i = 0; i < slice.path.length - 1; i += 1) {
      const segment = slice.path[i];
      if (segment?.kind !== 'name') continue;
      const names = byLevel.get(segment.value);
      if (names === undefined) continue;
      const next = slice.path[i + 1];
      // Another entity follows the level's name: the slice names no item of it.
      if (next === undefined || next.kind === 'name') return undefined;
      return next.kind === 'ident' && names.has(next.value) ? next.value : NO_SINGLE_ENV;
    }
    return undefined;
  };
}

/** The levels whose labels qualify permissions (`UserLabelLevel.qualifies`), in declaration order. Pure. */
export function qualifyingLevels(paths: Pick<PathsDeclaration, 'userLabels'>): string[] {
  return paths.userLabels.filter((user) => user.qualifies === true).map((user) => user.level);
}

/**
 * The label a slice names at a level that qualifies permissions, for the host's
 * resolution: the identifier there when it is one of `labels` (the account's labels of
 * that level) or `NOT_LABELLED`; `NO_SINGLE_ENV` for anything else (a wildcard, a list,
 * a word the account does not have: no label stands in, and every risk qualified by the
 * level is refused); `undefined` when the slice does not name the level. `undefined` as
 * a whole when no level qualifies. Pure.
 */
export function qualifierOnPath(
  paths: Pick<PathsDeclaration, 'userLabels'>,
  labels: readonly string[],
): EnvDeriver | undefined {
  const levels = new Set(qualifyingLevels(paths));
  if (levels.size === 0) return undefined;
  const known = new Set([...labels, NOT_LABELLED]);
  return (slice: Slice) => {
    for (let i = 0; i < slice.path.length - 1; i += 1) {
      const segment = slice.path[i];
      if (segment?.kind !== 'name' || !levels.has(segment.value)) continue;
      const next = slice.path[i + 1];
      if (next === undefined || next.kind === 'name') return undefined;
      return next.kind === 'ident' && known.has(next.value) ? next.value : NO_SINGLE_ENV;
    }
    return undefined;
  };
}

/**
 * The derivation of a call's label when a plugin reads labels on the path: the service
 * label it names (`serviceLabelOnPath`) first, then the label at a level that qualifies
 * permissions (`qualifierOnPath`, with the account's labels of it). `undefined` when
 * neither applies. Pure.
 */
export function labelOnPath(
  paths: PathsDeclaration,
  qualifierLabels: readonly string[] = [],
): EnvDeriver | undefined {
  const service = serviceLabelOnPath(paths);
  const qualifier = qualifierOnPath(paths, qualifierLabels);
  if (!qualifier) return service;
  if (!service) return qualifier;
  return (slice, resources) => {
    const read = service(slice, resources);
    return read === undefined || read === null ? qualifier(slice, resources) : read;
  };
}

/** Whether some service label is read from the call's path rather than from the resource. Pure. */
export function readsLabelsOnPath(paths: PathsDeclaration): boolean {
  return (paths.serviceLabels ?? []).some((label) => label.readFrom === 'path');
}
