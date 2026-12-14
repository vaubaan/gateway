/**
 * The words of labels and "Never in the same mission" rules (intent
 * scope-a-mission-with-my-own-labels): the account page's Label column and read-back,
 * the "+ New label" and rule editors, the connect flow's two steps, the mission picker.
 * Every noun of a level comes from the plugin's declaration (`ServiceWord`), never from
 * here: these are the gateway's own words around it.
 */
import { formatNumber } from './common';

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
  fromServiceTitle: (service: string): string => `From ${service}`,
  /** A service label read on the path: "an environment of every project, as Vercel names it". */
  onEveryLevel: (level: string, one: string, service: string): string =>
    `${/^[aeiou]/i.test(level) ? 'an' : 'a'} ${level} of every ${one}, as ${service} names it`,
  givenBy: (service: string): string => `given by ${service}`,
  yourLabels: 'Your labels',
  noLabelYet: 'No label of yours yet.',
  later: 'You can change these rules later, on the account page.',
  connect: 'Connect',
  done: 'Done',
  newLabel: '+ New label',
  /** The editor's title: "New label, on projects." */
  newLabelOn: (other: string): string => `New label, on ${other}.`,
  name: 'Name',
  howGiven: 'How it is given',
  byPattern: (one: string): string => `To every ${one} matching a pattern`,
  byHand: (other: string): string => `By hand, to the ${other} I tick`,
  pattern: 'Pattern',
  patternShape:
    '* stands for any run of characters; separate several patterns with commas; ! leaves out what it matches (*, !main)',
  /** At a level whose items are never listed (Gmail's correspondents). */
  patternsShape: '* stands for any run of characters; separate several patterns with commas',
  /** "By hand, to the correspondents I write" */
  byHandWritten: (other: string): string => `By hand, to the ${other} I write`,
  /** The field of a label given by hand at such a level: "The correspondents, one per line". */
  written: (other: string): string => `The ${other}, one per line`,
  /** The lede of such a level: what the labels are for. */
  qualifierLede: (other: string, service: string): string =>
    `Your labels for the ${other}. ${service} lists none of them: a call names them, and a mission's permissions are written with your labels.`,
  /** After a label at such a level is saved: a permission names it. */
  qualifierLater: (one: string): string =>
    `A ${one} a call names gets every label whose pattern or list it is in; a mission's permissions name the label.`,
  notLabelled: 'not labelled',
  anyoneElse: 'anyone else',
  /** "Who": the line listing each label of such a level and who it is given to. */
  who: 'Who',
  /** "Reads: customer = web, by hand." */
  reads: 'Reads:',
  /** After a label given by hand: a new item does not get it by itself. */
  byHandLater: (one: string): string =>
    `A new ${one} gets no label until you give it one, here or on the account page.`,
  byPatternLater: (one: string): string => `A new ${one} matching it gets it.`,
  saveLabel: 'Save the label',
  remove: 'Remove',
  matching: 'matching',
  byHandWord: 'by hand',
  nothingYet: 'nothing yet',
  /** The "Today" line: what each item carries now. */
  today: 'Today',
  unlabelled: 'unlabelled',
  none: 'none',
  /** Before what the plugin suggests: shown, never applied. */
  suggested: 'Suggested by the plugin:',
  /** After a suggestion given by hand to what the service marks: "Today: main, release-2." */
  markedToday: (names: readonly string[]): string =>
    `Today: ${names.length > 0 ? names.join(', ') : 'none'}.`,
  add: 'Add',
  // ── Deleting a label missions hold ─────────────────────────────────────────
  heldTitle: (name: string, n: number): string =>
    `${formatNumber(n)} ${n === 1 ? 'mission holds' : 'missions hold'} ${name}`,
  heldBody: (noun: string): string =>
    `Deleting it takes it out of them. A card that also names ${noun} keeps them; one that held only this label keeps its permissions and reaches nothing here until its mission is edited.`,
  reachesNothing: 'then reaches nothing on this account',
  heldDelete: 'Delete it and take it out of them',
  /** "Every dev branch, now and later"; "Every branch, now and later" for `all-branches`. */
  everyLabel: (
    word: string,
    noun: { readonly one: string; readonly other: string },
    everyItem = false,
  ): string => `${capitalizeFirst(everyItemsPhrase(word, noun, everyItem))}, now and later`,
} as const;
