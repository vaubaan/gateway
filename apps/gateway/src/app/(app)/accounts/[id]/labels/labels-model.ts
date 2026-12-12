/**
 * What the labels page and the connect flow's two steps read back, pure, so the words
 * are unit-tested without a browser (intent scope-a-mission-with-my-own-labels, "Label
 * what an account holds", "Keep apart what never goes in the same mission").
 *
 * Every noun comes from the plugin's declaration (the levels' words); the matching is the
 * engine's own (`matchesPattern`), so what the editor shows before saving is what the
 * server gives after.
 */
import type { PathLevel, PathSuggestion, ServiceWord } from '@vaubaan/plugin-sdk';

import { matchesPattern, ruleNever, ruleSentence } from '@/lib/labels/labels';

/** An item of the account, as the editors list it. */
export interface ItemView {
  readonly id: string;
  readonly ref: string;
  readonly name: string;
  /**
   * The marks of the plugin's suggestions discovery set on it (`LabelSuggestion.label.
   * marked`: GitHub's `protected`). Absent: none.
   */
  readonly marks?: readonly string[];
}

/** The marks the plugin's suggestions read, set on an item's metadata (`true`). Pure. */
export function marksOf(
  suggestions: readonly PathSuggestion[],
  metadata: Readonly<Record<string, unknown>> | null,
): string[] {
  return suggestions.flatMap((suggestion) =>
    'label' in suggestion &&
    suggestion.label.marked !== undefined &&
    metadata?.[suggestion.label.marked] === true
      ? [suggestion.label.marked]
      : [],
  );
}

/** A label of the account, as the editors read it (a slice of the server's `LabelView`). */
export interface LabelLine {
  readonly id: string;
  readonly name: string;
  readonly word: string;
  readonly level: string;
  readonly kind: 'service' | 'user';
  readonly read_from: 'path' | 'discovery' | null;
  readonly pattern: { readonly glob: string; readonly on: 'identifier' | 'name' } | null;
  readonly by_hand: readonly string[];
  /** At a level whose items are never listed (Gmail's correspondents): given by hand. */
  readonly identifiers?: readonly string[];
  /** Its level qualifies permissions: a mission's lines name it. */
  readonly qualifies?: boolean;
  readonly items: readonly {
    readonly id: string;
    readonly ref: string;
    readonly display_name: string;
  }[];
}

/** How a label being written is given: not chosen yet, by a pattern, or by hand. */
export type HowGiven = null | 'pattern' | 'hand';

/** A label as the "+ New label" editor holds it before saving. */
export interface LabelDraft {
  readonly name: string;
  readonly how: HowGiven;
  readonly pattern: string;
  readonly ticked: readonly string[];
  /** At a level whose items are never listed: what the person writes, one per line. */
  readonly written: string;
}

export const EMPTY_DRAFT: LabelDraft = {
  name: '',
  how: null,
  pattern: '',
  ticked: [],
  written: '',
};

/** What a person wrote, one identifier per line or comma, lowercased, once each. Pure. */
export function writtenIdentifiers(written: string): string[] {
  return [
    ...new Set(
      written
        .split(/[\s,;]+/)
        .map((value) => value.trim().toLowerCase())
        .filter((value) => value !== ''),
    ),
  ];
}

/**
 * The read-back of a label of a level whose items are never listed (Gmail's
 * correspondents): "partners = *@vendor.com, by pattern." / "partners = ceo@partner.example,
 * by hand." `null` until a name and a way are given. Pure.
 */
export function qualifierDraftReadBack(draft: LabelDraft): string | null {
  const name = draft.name.trim().toLowerCase();
  if (name === '' || draft.how === null) return null;
  if (draft.how === 'hand') {
    const written = writtenIdentifiers(draft.written);
    return written.length === 0 ? null : `${name} = ${written.join(', ')}, by hand.`;
  }
  const glob = draft.pattern.trim();
  return glob === '' ? null : `${name} = ${glob}.`;
}

/**
 * Who each label of a level whose items are never listed gives it to, and "not labelled"
 * for anyone else: "internal: *@myorg.com · partners: *@vendor.com, ceo@partner.example ·
 * not labelled: anyone else". Pure.
 */
export function qualifierLine(
  labels: readonly LabelLine[],
  words: { readonly notLabelled: string; readonly anyoneElse: string },
): string {
  const parts = labels
    .filter((label) => label.kind === 'user' && label.qualifies === true)
    .map((label) => {
      const who = [...(label.pattern ? [label.pattern.glob] : []), ...(label.identifiers ?? [])];
      return `${label.name}: ${who.join(', ')}`;
    });
  return [...parts, `${words.notLabelled}: ${words.anyoneElse}`].join(' · ');
}

/** An item as a person reads it: its name, else its identifier. */
export function itemName(item: Pick<ItemView, 'name' | 'ref'>): string {
  return item.name || item.ref;
}

/** The items the label being written would be given today. Pure. */
export function draftMatches(
  items: readonly ItemView[],
  draft: LabelDraft,
  on: 'identifier' | 'name',
): ItemView[] {
  if (draft.how === 'hand') return items.filter((item) => draft.ticked.includes(item.id));
  const glob = draft.pattern.trim();
  if (draft.how !== 'pattern' || glob === '') return [];
  return items.filter((item) => matchesPattern(glob, on === 'identifier' ? item.ref : item.name));
}

/**
 * The editor's read-back: "customer = web, by hand." or "live = *-prod: today
 * acme-prod." `null` until a name and a way are given. Pure.
 */
export function draftReadBack(
  draft: LabelDraft,
  matched: readonly ItemView[],
  nothing: string,
): string | null {
  const name = draft.name.trim().toLowerCase();
  if (name === '' || draft.how === null) return null;
  const names = matched.map(itemName);
  if (draft.how === 'hand') return `${name} = ${names.join(', ') || nothing}, by hand.`;
  const glob = draft.pattern.trim();
  if (glob === '') return null;
  return `${name} = ${glob}: today ${names.join(', ') || nothing}.`;
}

/** Whether the editor may save: a name, a way, and what that way needs. Pure. */
export function draftReady(draft: LabelDraft, written = false): boolean {
  if (draft.name.trim() === '' || draft.how === null) return false;
  if (draft.how === 'pattern') return draft.pattern.trim() !== '';
  return written ? writtenIdentifiers(draft.written).length > 0 : draft.ticked.length > 0;
}

/**
 * The "Today" line under the labels: "main, release-2 → stable · feat/login → dev ·
 * acme-sandbox unlabelled" (or "none unlabelled"). Labels read on the path are left
 * out: they are on every item. Pure.
 */
export function todayLine(
  items: readonly ItemView[],
  labels: readonly LabelLine[],
  words: { readonly none: string; readonly unlabelled: string },
): string {
  const given = labels.filter((label) => label.read_from !== 'path');
  const parts = given
    .filter((label) => label.items.length > 0)
    .map(
      (label) =>
        `${label.items.map((item) => item.display_name || item.ref).join(', ')} → ${label.word}`,
    );
  const carried = new Set(given.flatMap((label) => label.items.map((item) => item.id)));
  const bare = items.filter((item) => !carried.has(item.id)).map(itemName);
  return [...parts, `${bare.length > 0 ? bare.join(', ') : words.none} ${words.unlabelled}`].join(
    ' · ',
  );
}

/** The word of a level of the plugin's paths, or the entity itself when it declares none. */
export function levelWordOf(levels: readonly PathLevel[], entity: string): ServiceWord {
  return levels.find((level) => level.entity === entity)?.word ?? { one: entity, other: entity };
}

/** The labels a rule may name, as the plugin declares it (`ruleCanName`), in the account's order. */
export function nameable(
  labels: readonly LabelLine[],
  ruleCanName: readonly string[],
): LabelLine[] {
  return labels.filter((label) => ruleCanName.includes(label.level));
}

/**
 * "one of your project labels, or preview": what a rule may name, as the plugin
 * declares it. Pure.
 */
export function canNameText(
  labels: readonly LabelLine[],
  ruleCanName: readonly string[],
  levels: readonly PathLevel[],
  userLevels: readonly string[],
): string {
  const own = ruleCanName
    .filter((entity) => userLevels.includes(entity))
    .map((entity) => `one of your ${levelWordOf(levels, entity).one} labels`);
  const service = nameable(labels, ruleCanName)
    .filter((label) => label.kind === 'service')
    .map((label) => label.word);
  return [...own, ...service].join(', or ');
}

/**
 * What one side of a rule touches today: its items ("main, release-2"), "every
 * development environment" for a label read on the path, or `nothing`. Pure.
 */
export function sideToday(label: LabelLine, levels: readonly PathLevel[], nothing: string): string {
  if (label.read_from === 'path')
    return `every ${label.word} ${levelWordOf(levels, label.level).one}`;
  const names = label.items.map((item) => item.display_name || item.ref);
  return names.length > 0 ? names.join(', ') : nothing;
}

/**
 * The two sides of a rule in the order the account reads its rules back (by name, as the
 * store lists them), so the editor's read-back matches the rule once saved. Pure.
 */
export function ruleSides(a: LabelLine, b: LabelLine): [LabelLine, LabelLine] {
  return a.name <= b.name ? [a, b] : [b, a];
}

/**
 * The items both labels of a rule are given to today, by name (`main` by hand and `*`):
 * rules compare the labels a mission holds, not the items they reach, so a mission naming
 * one of them breaks the rule and one holding either label reaches it anyway (ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-12). Pure.
 */
export function sharedItems(a: LabelLine, b: LabelLine): string[] {
  const other = new Set(b.items.map((item) => item.id));
  return a.items.filter((item) => other.has(item.id)).map((item) => item.display_name || item.ref);
}

/** The rule editor's read-back: "you cannot mix dev and stable". Pure. */
export function ruleReadBack(names: readonly string[], labels: readonly LabelLine[]): string {
  return ruleSentence(names, labels);
}

/** A label the plugin suggests that the account does not have yet, as the labels step shows it. */
export interface LabelSuggestionView {
  readonly name: string;
  readonly level: string;
  readonly pattern: string | null;
  readonly why: string;
  /**
   * Given by hand to the items discovery marks (`marked`): those items today, the ones
   * "Add" gives it to. `null`: a suggestion by pattern, or by hand to items the person ticks.
   */
  readonly today: readonly ItemView[] | null;
}

/** A rule the plugin suggests that the account does not have yet, as the rules step shows it. */
export interface RuleSuggestionView {
  readonly apart: readonly [string, string];
  /** "preview never with production" */
  readonly never: string;
  readonly why: string;
  /** The labels it names that the account does not have yet: added first, by hand. */
  readonly missing: readonly string[];
}

/**
 * The plugin's label suggestions still to show: a suggestion whose name the account
 * already has is taken (or the owner chose the name otherwise). Pure.
 */
export function labelSuggestions(
  suggestions: readonly PathSuggestion[],
  labels: readonly Pick<LabelLine, 'name'>[],
  items: readonly ItemView[] = [],
): LabelSuggestionView[] {
  const have = new Set(labels.map((label) => label.name));
  return suggestions.flatMap((suggestion) => {
    if (!('label' in suggestion) || have.has(suggestion.label.name)) return [];
    const mark = suggestion.label.marked;
    return [
      {
        name: suggestion.label.name,
        level: suggestion.label.level,
        pattern: suggestion.label.pattern ?? null,
        why: suggestion.why,
        today: mark === undefined ? null : items.filter((item) => item.marks?.includes(mark)),
      },
    ];
  });
}

/**
 * The plugin's rule suggestions still to show, read with the service's words: a rule the
 * account already has, in either order, is not suggested again. Pure.
 */
export function ruleSuggestions(
  suggestions: readonly PathSuggestion[],
  labels: readonly Pick<LabelLine, 'name' | 'word'>[],
  rules: readonly { readonly labels: readonly string[] }[],
): RuleSuggestionView[] {
  const have = new Set(labels.map((label) => label.name));
  const written = new Set(rules.map((rule) => [...rule.labels].sort().join('\n')));
  return suggestions.flatMap((suggestion) => {
    if (!('rule' in suggestion)) return [];
    const apart = suggestion.rule.apart;
    if (written.has([...apart].sort().join('\n'))) return [];
    return [
      {
        apart,
        never: ruleNever(apart, labels),
        why: suggestion.why,
        missing: apart.filter((name) => !have.has(name)),
      },
    ];
  });
}
