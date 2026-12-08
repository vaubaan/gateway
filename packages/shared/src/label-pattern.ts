/**
 * The pattern of a user label, and the labels an identifier named on a call's path
 * carries (spec §0 Label; risk model §2.3, §4.4; ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * One statement of the rule, read by the gateway (its screens, the labels of an item)
 * and by a plugin's classifier through the SDK (the correspondents of a Gmail call):
 *
 *   - a pattern is one glob or several separated by commas (`main, release-*`,
 *     `*@acme.com, *@acme.fr`), `*` standing for any run of characters (none included)
 *     and every other character for itself, case aside; a value matches the pattern when
 *     it matches one of its globs;
 *   - at a level whose items are named on the call and never listed (Gmail's
 *     correspondents), a label is given by its pattern or by hand to identifiers, and an
 *     identifier no label is given to is `NOT_LABELLED`.
 *
 * Browser-safe, no IO, no regular expression: a pattern is the owner's input, matched by
 * the linear matcher of `wildcard.ts`.
 */
import { WILDCARD_ANY, matchWildcard, type WildcardToken } from './wildcard.ts';

/**
 * The qualifier of what no label of the level is given to ("not labelled", "anyone not
 * labelled" on screen). Never the name of a label of such a level.
 */
export const NOT_LABELLED = 'unlabelled';

/** The globs of a pattern, trimmed, empty ones dropped, in order. */
export function patternGlobs(pattern: string): string[] {
  return pattern
    .split(',')
    .map((glob) => glob.trim())
    .filter((glob) => glob.length > 0);
}

function tokensOf(glob: string): WildcardToken[] {
  return Array.from(glob.toLowerCase(), (char) =>
    char === '*' ? WILDCARD_ANY : { kind: 'char', char },
  );
}

/** Whether `value` matches one glob of `pattern`, case aside. Pure. */
export function matchesLabelPattern(pattern: string, value: string): boolean {
  const text = value.toLowerCase();
  return patternGlobs(pattern).some((glob) => matchWildcard(tokensOf(glob), text));
}

/** A label of a level whose items are named on the call, as a classifier reads it. */
export interface IdentifierLabel {
  readonly name: string;
  /** The level of the plugin's `paths` it sits on. */
  readonly level: string;
  /** Given to every identifier matching it; `null`: by hand only. */
  readonly pattern: string | null;
  /** The identifiers given the label by hand, as the owner wrote them. */
  readonly identifiers: readonly string[];
}

/**
 * The names of the labels `level` gives `identifier` (by pattern or by hand, case
 * aside), in the order of `labels`; `[NOT_LABELLED]` when none does. Pure.
 */
export function labelsOfIdentifier(
  labels: readonly IdentifierLabel[],
  level: string,
  identifier: string,
): string[] {
  const lower = identifier.toLowerCase();
  const given = labels
    .filter(
      (label) =>
        label.level === level &&
        (label.identifiers.some((id) => id.toLowerCase() === lower) ||
          (label.pattern !== null && matchesLabelPattern(label.pattern, identifier))),
    )
    .map((label) => label.name);
  return given.length > 0 ? given : [NOT_LABELLED];
}
