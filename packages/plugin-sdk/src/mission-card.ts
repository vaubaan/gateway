/**
 * `ServicePlugin.missionCard` — a section of the plugin's own on a mission's card (SDK 3.1).
 *
 * ADR  : docs/decisions/a-plugin-declares-levels-labels-and-rule-names-on-its-paths.md
 *        (amendment 2026-12-08).
 * Intent : docs/intents/scope-a-mission-with-my-own-labels.md, "Label and grant each
 *          service at its own level".
 *
 * The card already reads what the mission holds and what it may do there. A plugin adds
 * only what the service needs beside it, the Git remote address of each repository: plain
 * text and values to copy, no markup and no screen code. The host draws it, checks it
 * against `MISSION_CARD_LIMITS` (`missionCardIssues`) and drops it when it breaks them.
 */

/** An item the card holds today, as the host hands it to `missionCard`. */
export interface MissionCardItem {
  /** Its identifier, as the classifier cites it (`acme-org/web`, `prj_x`). */
  readonly ref: string;
  /** Its name, as the account page shows it. */
  readonly name: string;
}

/** What the card holds, and the addresses only the host knows. */
export interface MissionCardInput {
  /** The items the card reaches today, in the account's order. */
  readonly items: readonly MissionCardItem[];
  /**
   * The gateway's git remote of an item (`<public url>/git/<service>/<ref>.git`) when the
   * plugin declares `gitRemote`; `null` otherwise.
   */
  gitRemoteOf(ref: string): string | null;
}

/** One line of a section: a sentence, or a label and a value to copy (an address). */
export interface MissionCardLine {
  /** A few words before the value (`acme-org/web`), or the sentence itself. */
  readonly text: string;
  /** A value a person copies as it is, shown in a fixed font. */
  readonly value?: string;
}

/** What the plugin adds to its card. */
export interface MissionCardSection {
  /** A few words (`Git remote`). */
  readonly title: string;
  /** At least one line. */
  readonly lines: readonly MissionCardLine[];
}

/** The bounds of a section; past them the host does not draw it. */
export const MISSION_CARD_LIMITS = {
  title: 40,
  lines: 20,
  text: 200,
  value: 300,
} as const;

/** Every reason the host would not draw `section`. Empty: drawn. Pure. */
export function missionCardIssues(section: unknown): string[] {
  if (typeof section !== 'object' || section === null) return ['expected an object'];
  const { title, lines } = section as { title?: unknown; lines?: unknown };
  const issues: string[] = [];
  if (!isText(title, MISSION_CARD_LIMITS.title)) {
    issues.push(`title: one line of 1 to ${MISSION_CARD_LIMITS.title} characters`);
  }
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > MISSION_CARD_LIMITS.lines) {
    issues.push(`lines: 1 to ${MISSION_CARD_LIMITS.lines} lines`);
    return issues;
  }
  lines.forEach((line: unknown, i) => {
    if (typeof line !== 'object' || line === null) {
      issues.push(`lines[${i}]: expected { text, value? }`);
      return;
    }
    const { text, value } = line as { text?: unknown; value?: unknown };
    if (!isText(text, MISSION_CARD_LIMITS.text)) {
      issues.push(`lines[${i}].text: one line of 1 to ${MISSION_CARD_LIMITS.text} characters`);
    }
    if (value !== undefined && !isText(value, MISSION_CARD_LIMITS.value)) {
      issues.push(`lines[${i}].value: one line of 1 to ${MISSION_CARD_LIMITS.value} characters`);
    }
  });
  return issues;
}

// A control character (a line break included) would let a value pass for two lines.
// eslint-disable-next-line no-control-regex -- refusing control characters is the point
const CONTROL = /[\u0000-\u001f\u007f]/;

function isText(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' && value.trim() !== '' && value.length <= max && !CONTROL.test(value)
  );
}
