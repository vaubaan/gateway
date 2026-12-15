/**
 * The words of labels (intent scope-a-mission-with-my-own-labels): the account page's
 * read-back, the connect flow's end, the mission picker, the correspondent labels. Every
 * noun of a level comes from the plugin's declaration (`ServiceWord`), never from here:
 * these are the gateway's own words around it.
 */

function capitalizeFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The items a label held now and later reaches, in a few words, never stuttering: "every
 * branch" for a label over every item (pattern `*`, a GitHub account's `all-branches`),
 * "every dev branch", "every feature branch" for `feature-branches`. The label's own
 * words drop a leading "all" or "every" and a trailing word of the level; none left reads
 * as every item. Pure.
 */
export function everyItemsPhrase(
  word: string,
  noun: { readonly one: string; readonly other: string },
  everyItem = false,
): string {
  const one = noun.one.toLowerCase();
  const other = noun.other.toLowerCase();
  const parts = everyItem ? [] : word.split(/[\s_-]+/).filter((p) => p !== '');
  if (parts.length > 0 && ['all', 'every'].includes(parts[0]!.toLowerCase())) parts.shift();
  const last = parts.at(-1)?.toLowerCase();
  if (last === one || last === other) parts.pop();
  return parts.length === 0 ? `every ${noun.one}` : `every ${parts.join(' ')} ${noun.one}`;
}

export const LABEL_WORDS = {
  /** The end of the read-back line on the account page, and of the picker's rule line. */
  changeTheRules: 'Change the rules',
  later: 'You can change these rules later, on the account page.',
  connect: 'Connect',
  done: 'Done',
  /** "Every dev branch, now and later"; "Every branch, now and later" for `all-branches`. */
  everyLabel: (
    word: string,
    noun: { readonly one: string; readonly other: string },
    everyItem = false,
  ): string => `${capitalizeFirst(everyItemsPhrase(word, noun, everyItem))}, now and later`,
} as const;

/**
 * The words of the correspondent labels on the account page (Gmail's; spec §2.3, §4.4,
 * `correspondents-section.tsx`): never granted, never a rule, named by a mission's permissions.
 */
export const CORRESPONDENT_WORDS = {
  /** The section's anchor on the account page, linked from the last step of connecting. */
  anchor: 'correspondents',
  /** The last step of connecting Gmail: the labels of the correspondents are set elsewhere. */
  atConnect: (other: string): string =>
    `Your labels for the ${other} are no rule: name them on the account page, under`,
  /** "Correspondents". */
  title: (other: string): string => capitalizeFirst(other),
  lede: (other: string, service: string): string =>
    `Your labels for the ${other}. ${service} lists none of them: a call names them, and a mission's permissions are written with your labels.`,
  none: 'No label of yours yet.',
  newLabel: '+ New label',
  name: 'Name',
  patterns: 'Patterns',
  patternsShape: '* stands for any run of characters; separate several patterns with commas',
  /** "The correspondents by hand, one per line". */
  written: (other: string): string => `The ${other} by hand, one per line`,
  save: 'Save the label',
  edit: 'Edit',
  remove: 'Remove',
  matching: 'matching',
  byHand: 'by hand',
  /** "named by Mail bot, Triage": the running missions whose permissions name it. */
  namedBy: (missions: readonly string[]): string => `named by ${missions.join(', ')}`,
} as const;
