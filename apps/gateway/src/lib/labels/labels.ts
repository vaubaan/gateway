/**
 * Labels, rules and what a mission holds, as pure functions (spec §0 Label, Rule; risk
 * model §4.7; ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths; intent
 * scope-a-mission-with-my-own-labels).
 *
 * One statement of each rule, read by the store (a mission saved whatever the client),
 * the execution door (each call), the issuance preview and the screens:
 *
 *   - which labels an item carries now: the ones given to it by hand or by the plugin's
 *     discovery, and every user label whose pattern its identifier or name matches;
 *   - which labels a mission holds on an account: the labels it holds "now and later",
 *     and the labels its named items carry now (a label read on the call's path is
 *     held only as a label: a named item reaches every one of them);
 *   - which rules that breaks, and the sentence that says so, the picker's own
 *     ("you cannot mix preview and production").
 *
 * Browser-safe, no IO.
 */

import { matchesLabelPattern, NOT_LABELLED, patternGlobs } from '@vaubaan/shared/label-pattern';

export { NOT_LABELLED };

/** Who gives a label: the service (a word it has, with an effect there), or the owner. */
export const LABEL_KINDS = ['service', 'user'] as const;
export type LabelKind = (typeof LABEL_KINDS)[number];

/** What a user label's pattern is matched against: the item's identifier, or its name. */
export const LABEL_PATTERN_TARGETS = ['identifier', 'name'] as const;
export type LabelPatternTarget = (typeof LABEL_PATTERN_TARGETS)[number];

/** Where a service label is read: on the call's path, or given by the plugin's discovery. */
export const SERVICE_LABEL_SOURCES = ['path', 'discovery'] as const;
export type ServiceLabelSource = (typeof SERVICE_LABEL_SOURCES)[number];

/** A label of an account, as every reader needs it. */
export interface LabelDefinition {
  readonly id: string;
  readonly name: string;
  readonly level: string;
  readonly kind: LabelKind;
  /** The service's own word when it differs from `name` (`production` for `prod`). */
  readonly word: string | null;
  /** A service label: where it is read. `null` for a user label. */
  readonly readFrom: ServiceLabelSource | null;
  /** A user label given to every item matching it; `null`: by hand only. */
  readonly pattern: { readonly glob: string; readonly on: LabelPatternTarget } | null;
  /** The items given the label by hand, or by discovery for a service label. */
  readonly itemIds: readonly string[];
  /**
   * At a level whose items are never listed (Gmail's correspondents): the identifiers
   * given the label by hand, as the owner wrote them. Absent: none.
   */
  readonly identifiers?: readonly string[];
}

/** "Never in the same mission": the labels (names) a mission never holds two of. */
export interface RuleDefinition {
  readonly id: string;
  readonly labels: readonly string[];
}

/** An item of an account, as a label sees it. */
export interface LabelledItem {
  readonly id: string;
  /** Its identifier at the service (`ref`). */
  readonly ref: string;
  readonly displayName: string;
}

/** A label name: lowercase letters, digits, `-` and `_`, starting with a letter or digit. */
export const LABEL_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/**
 * What a holding holds in place of a label when it holds the account's unlabelled items,
 * now and later (risk model §4.7; stored as `mission_holdings.unlabelled`). Outside the
 * label grammar on purpose (`LABEL_NAME_RE`, the service labels' too): no label is ever
 * named so, and every place that carries a held label's name carries it unchanged.
 */
export const UNLABELLED = '*unlabelled';

/**
 * Whether an item carries one of the owner's labels (`kind: 'user'`) of the account:
 * service labels aside, the test of a holding of the unlabelled items. Pure.
 */
export function carriesUserLabel(
  itemLabels: readonly string[],
  accountLabels: readonly { readonly name: string; readonly kind: string }[],
): boolean {
  return itemLabels.some((name) => accountLabels.some((l) => l.name === name && l.kind === 'user'));
}

/** Whether a holding's label is the unlabelled items (`UNLABELLED`). */
export function isUnlabelled(label: string | null | undefined): boolean {
  return label === UNLABELLED;
}

/** At most this many characters in a pattern, its globs together. */
export const LABEL_PATTERN_MAX = 1000;

/** At most this many identifiers given one label by hand. */
export const LABEL_IDENTIFIERS_MAX = 500;

/**
 * The name of a label at a level that qualifies permissions: it is written in the
 * permission's id (`gmail[partners].send-to`), so a lowercase letter first, then
 * lowercase letters, digits and dashes, and never `NOT_LABELLED`.
 */
export const QUALIFIER_LABEL_NAME_RE = /^[a-z][a-z0-9-]{0,39}$/;

/** What starts a glob that leaves out what it matches (`*, !main`). */
export const EXCLUDE_GLOB = '!';

/** Whether the pattern has a glob that leaves names out (`!main`). Pure. */
export function hasExclusion(pattern: string): boolean {
  return patternGlobs(pattern).some((glob) => glob.startsWith(EXCLUDE_GLOB));
}

/**
 * Whether `value` matches the pattern: one glob or several separated by commas
 * (`main, release-*`), where `*` stands for any run of characters (none included) and
 * every other character for itself, case aside; a glob starting with `!` leaves out
 * what it matches, and a pattern of such globs only starts from `*` (`!main` reads
 * `*, !main`). Each glob is matched by the rule of `@vaubaan/shared`; the exclusion is
 * the gateway's own, never handed to a plugin's classifier, which reads only patterns
 * without `!` (ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths,
 * amendment 2026-12-12). Pure.
 */
export function matchesPattern(pattern: string, value: string): boolean {
  const globs = patternGlobs(pattern);
  const kept = globs.filter((glob) => !glob.startsWith(EXCLUDE_GLOB));
  const left = globs
    .filter((glob) => glob.startsWith(EXCLUDE_GLOB))
    .map((glob) => glob.slice(EXCLUDE_GLOB.length).trim())
    .filter((glob) => glob !== '');
  const included =
    kept.length > 0 ? kept.some((glob) => matchesLabelPattern(glob, value)) : left.length > 0;
  return included && !left.some((glob) => matchesLabelPattern(glob, value));
}

/** Whether the label is given to the item now: by hand, by discovery, or by its pattern. */
export function carriesLabel(item: LabelledItem, label: LabelDefinition): boolean {
  if (label.itemIds.includes(item.id)) return true;
  if (label.pattern === null) return false;
  const value = label.pattern.on === 'identifier' ? item.ref : item.displayName;
  return matchesPattern(label.pattern.glob, value);
}

/** The names of the labels an item carries now, in the account's order of labels. */
export function labelsOfItem(item: LabelledItem, labels: readonly LabelDefinition[]): string[] {
  return labels.filter((label) => carriesLabel(item, label)).map((label) => label.name);
}

/**
 * The service label discovery gave the item (the one a label-qualified risk of the
 * catalog reads, risk model §6 step 2), or `null`. A label read on the path is never an
 * item's.
 */
export function serviceLabelOfItem(
  item: Pick<LabelledItem, 'id'>,
  labels: readonly LabelDefinition[],
): string | null {
  const given = labels.find(
    (label) =>
      label.kind === 'service' && label.readFrom === 'discovery' && label.itemIds.includes(item.id),
  );
  return given?.name ?? null;
}

/** How a person reads a label: the service's word, else its name. */
export function labelWord(label: Pick<LabelDefinition, 'name' | 'word'>): string {
  return label.word ?? label.name;
}

/** "a", "a and b", "a, b and c". */
function joined(words: readonly string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1] ?? ''}`;
}

/**
 * The sentence of a rule, the picker's and the server's: "you cannot mix preview and
 * production". `names` are the labels it keeps apart, read with the service's word.
 */
export function ruleSentence(
  names: readonly string[],
  labels: readonly Pick<LabelDefinition, 'name' | 'word'>[],
): string {
  const words = names.map((name) => {
    const label = labels.find((l) => l.name === name);
    return label ? labelWord(label) : name;
  });
  return `you cannot mix ${joined(words)}`;
}

/** What a mission holds on one account, for the rules. */
export interface HeldOnAccount {
  /** The labels it holds now and later, by name. */
  readonly labels: readonly string[];
  /** The items it names one by one, as the account knows them now. */
  readonly items: readonly LabelledItem[];
}

/**
 * The labels a mission holds on an account: the ones it holds now and later, and every
 * label its named items carry now. Pure.
 */
export function heldLabels(held: HeldOnAccount, labels: readonly LabelDefinition[]): Set<string> {
  const names = new Set(held.labels);
  for (const item of held.items) for (const name of labelsOfItem(item, labels)) names.add(name);
  return names;
}

/** A rule a mission breaks: the labels of it the mission holds, and the sentence. */
export interface BrokenRule {
  readonly ruleId: string;
  readonly held: readonly string[];
  readonly sentence: string;
}

/**
 * The rules of the account the holdings break: every rule two labels of which the
 * mission holds (`heldLabels`). Empty when none. Pure.
 */
export function brokenRules(
  held: HeldOnAccount,
  labels: readonly LabelDefinition[],
  rules: readonly RuleDefinition[],
): BrokenRule[] {
  const names = heldLabels(held, labels);
  return rules.flatMap((rule) => {
    const together = rule.labels.filter((name) => names.has(name));
    return together.length >= 2
      ? [{ ruleId: rule.id, held: together, sentence: ruleSentence(together, labels) }]
      : [];
  });
}

/** The refusal of a save that breaks a rule: the picker's sentence, then what to do. */
export function ruleRefusal(accountName: string, broken: BrokenRule): string {
  const sentence = broken.sentence.charAt(0).toUpperCase() + broken.sentence.slice(1);
  return `${sentence} in the same mission on "${accountName}": a rule of the account keeps them apart. Keep one of them, or change the rule.`;
}

/** The refusal of a call made while the mission breaks a rule (an item relabelled since). */
export function ruleCallRefusal(accountName: string, broken: BrokenRule): string {
  const sentence = broken.sentence.charAt(0).toUpperCase() + broken.sentence.slice(1);
  return `${sentence}: this mission now holds on "${accountName}" what a rule of the account keeps apart (an item was labelled since it was saved). Every call on that account is refused until its creator changes the mission or the account's owner the labels.`;
}

/** "stable never with dev": a rule read back in one line, each label in the service's word. */
export function ruleNever(
  names: readonly string[],
  labels: readonly Pick<LabelDefinition, 'name' | 'word'>[],
): string {
  const words = names.map((name) => {
    const label = labels.find((l) => l.name === name);
    return label ? labelWord(label) : name;
  });
  const [first = '', ...others] = words;
  return `${first} never with ${others.join(' or ')}`;
}

/**
 * How a user label is given, read back: "main, release-*" (its pattern), "by hand", or
 * both. A service label is the service's: `null`.
 */
export function givenAs(
  label: Pick<LabelDefinition, 'kind' | 'pattern' | 'itemIds' | 'identifiers'>,
): string | null {
  if (label.kind === 'service') return null;
  const ways = [
    ...(label.pattern ? [label.pattern.glob] : []),
    ...(label.itemIds.length > 0 || (label.identifiers ?? []).length > 0 || label.pattern === null
      ? ['by hand']
      : []),
  ];
  return ways.join(', ');
}

/**
 * The one short line above an account's items that reads its patterns and rules back:
 * "stable = main, release-* · dev = by hand · stable never with dev", "no rule" when
 * there is none. The service's labels are not read back here: they are the service's.
 * Pure.
 */
export function labelsReadBack(
  labels: readonly Pick<
    LabelDefinition,
    'name' | 'word' | 'kind' | 'pattern' | 'itemIds' | 'identifiers'
  >[],
  rules: readonly Pick<RuleDefinition, 'labels'>[],
): string {
  const own = labels.flatMap((label) => {
    const how = givenAs(label);
    return how === null ? [] : [`${label.name} = ${how}`];
  });
  const kept = rules.map((rule) => ruleNever(rule.labels, labels));
  return [
    ...(own.length > 0 ? own : ['no label of yours']),
    ...(kept.length > 0 ? kept : ['no rule']),
  ].join(' · ');
}
