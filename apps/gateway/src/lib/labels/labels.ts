/**
 * The labels of an account's items, as pure functions (spec §0 Label, Service label; risk
 * model §4.7; ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths): which labels
 * an item carries now (given by hand or by the plugin's discovery, and every user label whose
 * pattern its identifier or name matches), the service label a discovery gave it, and the
 * grammar of a label's name and pattern (Gmail's correspondent labels, `correspondents.ts`).
 *
 * Browser-safe, no IO.
 */

import { matchesLabelPattern, NOT_LABELLED, patternGlobs } from '@vaubaan/shared/label-pattern';

export { NOT_LABELLED };

/** Who gives a label: the service (a word it has, with an effect there), or a user. */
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
   * given the label by hand, as a user wrote them. Absent: none.
   */
  readonly identifiers?: readonly string[];
}

/** An item of an account, as a label sees it. */
export interface LabelledItem {
  readonly id: string;
  /** Its identifier at the service (`ref`). */
  readonly ref: string;
  readonly displayName: string;
}

/**
 * The one rule of a correspondent label's name (SDK 6 sorting), written once: the server's
 * refusal and the section's hint both read this text.
 */
export const CORRESPONDENT_NAME_RULE = 'a label needs a name, never starting with *';

/** Whether a correspondent label's name keeps CORRESPONDENT_NAME_RULE (trimmed, no control). */
export const isCorrespondentName = (raw: string): boolean => {
  const name = raw.trim();
  return name !== '' && !name.startsWith('*') && ![...name].some((c) => c.charCodeAt(0) < 0x20);
};

/** A label name: lowercase letters, digits, `-` and `_`, starting with a letter or digit. */
export const LABEL_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/**
 * What a holding holds in place of a label when it holds the account's unlabelled items,
 * now and later (risk model §4.7; stored as `mission_holdings.unlabelled`). Outside the
 * label grammar on purpose (`LABEL_NAME_RE`, the service labels' too): no label is ever
 * named so, and every place that carries a held label's name carries it unchanged.
 */
export const UNLABELLED = '*unlabelled';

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
