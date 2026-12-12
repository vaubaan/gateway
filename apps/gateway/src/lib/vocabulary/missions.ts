import { formatDay } from '../dates';
import { LIMIT_WORDS, ago, formatNumber, limitsReset } from './common';
import { UNLABELLED } from '../labels/labels';
import { everyItemsPhrase } from './labels';

// ─────────────────────────────────────────────────────────────────────────────
// Missions: the list, the mission page, "New mission", the key and its kit.
// ─────────────────────────────────────────────────────────────────────────────

/** The acts of the mission pages that `ACTIONS` does not name. */
export const MISSION_ACTIONS = {
  stop: 'Stop the mission',
  duplicate: 'Duplicate',
  activity: 'Activity',
  generateKey: 'Generate my key',
  revokeMyKey: 'Revoke my key',
  removeTeammate: 'Remove',
  openMission: 'Open the mission',
  savedKey: 'I saved the key',
  startFrom: 'Start from a mission…',
  pasteProposal: 'Paste an agent’s proposal',
  change: 'Change',
  editMission: 'Edit mission',
  saveChanges: 'Save changes',
  leave: 'Leave the mission',
} as const;

/** A trust-raise proposal (risk model §4.7), on the mission page and Now. */
export const TRUST_RAISE_WORDS = {
  /** "Raise “Change” to Autonomous?" */
  title: (macroAction: string, to: string): string => `Raise “${macroAction}” to ${to}?`,
  /** Why it is offered: what was approved, where. */
  because: (approvals: number, where: string, from: string): string =>
    `You approved it ${approvals} times on ${where}, with no refusal since it was set to ${from}.`,
  /** The account, and its card when the account has several ("Acme main, card 2"). */
  where: (accountName: string, cardPosition: number | null): string =>
    cardPosition === null ? accountName : `${accountName}, card ${cardPosition}`,
  rule: 'Raising is an ordinary edit of the mission, shown before it is saved. Nothing is raised without you.',
  raise: 'Raise',
  notNow: 'Not now',
  /** The toast after "Not now". */
  hidden: 'Hidden until as many approvals again.',
  /** The edit form opened by "Raise". */
  editTitle: (macroAction: string, from: string, to: string, where: string): string =>
    `Raising “${macroAction}” from ${from} to ${to} on ${where}`,
  editLede: 'Its lines are rewritten at the new level. Save to apply; nothing changes until then.',
  /** Lines of the macro-action edited by hand, which the raise replaces. */
  replaced: 'These lines were edited by hand and are replaced:',
} as const;

/**
 * A holding as the screen names it (risk model §4.7): a card, a label held now and later
 * or items named one by one, with its own trust levels and limits. The screen never says
 * "holding"; nothing is said of cards while an account has one.
 */
export const HOLDING_CARD_WORDS = {
  /** "Card 2: partners", "Card 1". */
  title: (position: number, label: string | null): string =>
    label === null
      ? `Card ${position}`
      : `Card ${position}: ${label === UNLABELLED ? 'unlabelled items' : label}`,
} as const;

/** The filter of the missions list: running ones by default, stopped ones one click away. */
export const MISSION_LIST_FILTERS = {
  label: 'Which missions',
  running: 'running',
  stopped: 'stopped',
  noneStopped: 'No stopped mission.',
} as const;

/** The History of a mission: the versions of its configuration (spec §4.2 "History"). */
export const MISSION_HISTORY = {
  title: 'History',
  note: 'Every change of its configuration, newest first. Keys, teammates and what was used are not part of a version: restoring one resets no usage and replaces no key.',
  version: (n: number) => `Version ${n}`,
  current: 'Current',
  restore: 'Restore this version',
  showChanges: 'What changed',
  hideChanges: 'Hide what changed',
  by: (who: string) => `by ${who}`,
  restored: 'Restored',
  restoredAs: (from: number, to: number) =>
    `Version ${from} is the configuration again, as version ${to}. The keys, the mission log and what was used this period are unchanged.`,
  alreadyCurrent: (from: number) =>
    `Version ${from} is already the configuration: nothing changed.`,
  leftOut: 'Left out:',
  notRestored: 'Not restored',
  /** Why a version was written; a rollback names its source. */
  causes: {
    issued: 'Created',
    'before-versions': 'As it was when the history began',
    edit: 'Edited',
    'permission-request': 'Permission request accepted',
    'resource-created': 'A resource it created joined',
    'resources-discovered': 'Resources joined or left on their own',
    'claim-granted': 'End moved by an answered request',
    rollback: 'Restored',
  },
  restoredFrom: (n: number) => `Restored from version ${n}`,
} as const;

/** Sentences the mission pages share. */
export const MISSION_WORDS = {
  editLede:
    'Change anything but how often the limits reset. Same key, same mission log, same counters: the next call of every holder sees the edited mission.',
  nothingChangedYet: 'Nothing changed yet.',
  periodFixed:
    'How often the limits reset does not change on a running mission: its counters are kept per period. Duplicate the mission for another one.',
  edited: 'Saved. The next call of every holder sees the edited mission, with the same key.',
  yours: 'Created by you',
  sharedWithYou: 'Shared with you',
  noneYet: 'No mission yet.',
  noneShared: 'No mission is shared with you.',
  noneSharedHow:
    'The creator of a mission adds teammates on its page; a teammate works on it with their own key.',
  teammateRule:
    'You work on it as it is, with your own key: same permissions and limits as everyone on it.',
  sameForEveryone: 'One key each, same permissions and limits; every call is signed by its key.',
  keyShownOnce:
    'Shown once. Lost it? Replace it from the mission page; the mission does not change.',
  kitWithoutKey: 'Three snippets and a check. The key itself was shown once.',
  noKeyWorks: 'No key works on this mission now.',
  notServing: 'No key can be made now: the mission does not serve calls.',
  /** An account a mission was given whole (resource scope `account`). */
  wholeAccount: 'the whole account, including resources found later',
  /** A holding of a label, now and later (ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths). */
  futureResources: 'items given the same label later',
  /** After a resource the mission created itself (ADR created-resources-join-the-mission). */
  createdByMission: 'created by this mission',
  peopleLater: 'Just you for now; teammates and machine keys are added after creating.',
  railTitle: 'What this mission will be able to do',
  /** The details line of a mission page: what a report or the audit names it by. */
  missionId: 'Mission id',
} as const;

/**
 * The cards of the mission screen and page (spec §4.2): generic words only. What a card
 * names comes from fields every plugin declares — its resource noun, the catalog's
 * macro-action and permission labels, the data model's plane slugs — and the
 * labels of the account; nothing here is written for one service.
 */
export const CARD_WORDS = {
  addAccount: '+ Add an account',
  searchAccounts: 'Search accounts…',
  pickAccount: 'Which account?',
  addCard: 'Add card',
  saveCard: 'Apply',
  /** An item or a label another card of the mission holds: each is in one card only. */
  inAnotherCard: 'in another card',
  /** A permission the catalog does not accept in that environment. */
  neverIn: (env: string): string => `never in ${env}`,
  /** A card of an account that lists no item. */
  accountItself: 'the account itself',
  /** The head of a card holding a label: "every preview project, now and later". */
  everyLabel: (
    word: string,
    noun: { readonly one: string; readonly other: string },
    everyItem = false,
  ): string => `${everyItemsPhrase(word, noun, everyItem)}, now and later`,
  noneToday: 'none today',
  /** A card left with nothing to hold (its label deleted). */
  holdsNothing: (other: string): string => `holds no ${other}: choose ${other} or a label`,
  /** A card naming only items the service no longer lists. */
  onlyGone: (other: string): string =>
    `holds only ${other} no longer found: choose ${other} or a label`,
  /** Beside a label of the picker: "2 branches today". */
  todayCount: (count: string): string => `${count} today`,
  /** The collapsed list of the items hidden from new missions: "Hidden from new missions (12)". */
  hiddenResources: (n: number): string => `Hidden from new missions (${formatNumber(n)})`,
  /** "2 of 4 boards free": what another card of the account may still take. */
  free: (free: number, total: number, other: string): string =>
    `${formatNumber(free)} of ${formatNumber(total)} ${other} free`,
  noAccountLeft: 'You may use no account yet: connect one, or ask its owner to share it.',
  whatItCanDo: 'What it can do',
  trust: 'Trust',
  /** The foot of a card with two ticked rows or more: one level for all of them. */
  setAll: 'Set every ticked row to',
  setAllTo: (level: string, account: string): string =>
    `Set every ticked row of ${account} to ${level}`,
  removeCard: (account: string): string => `Remove ${account}`,
  changeHolding: (account: string): string => `Change what ${account} holds`,
  /** The foot of a card. */
  digest: (total: number, free: number, asks: number): string =>
    `${formatNumber(total)} ${total === 1 ? 'permission' : 'permissions'} · ${formatNumber(free)} run freely · ${formatNumber(asks)} ask you`,
  notTicked: 'Not ticked.',
  /** The three behaviours of a permission in the Custom modal and the (i). */
  runsFreely: 'Runs freely',
  asksFirst: 'Asks first',
  asksYouFirst: 'Asks you first',
  leftOut: 'Left out',
  limitsTimes: (factor: number): string => `Limits ×${formatNumber(factor)}`,
  startFrom: 'Start from',
  thenSingleLines: 'then change single lines',
  allPlanes: 'all',
  planesOnlyFilter: 'These chips only filter the list; the mission stores permissions.',
  apply: 'Apply',
  permission: 'Permission',
  behaviour: 'Behaviour',
  /** A card holding a label now and later: when discovery last ran, and running it now. */
  checked: (ago: string): string => `checked ${ago}`,
  neverChecked: 'not checked yet',
  checkNow: '↻ Check now',
  raiseLimit: 'Raise this limit',
  /** A permission whose gate the creator opened for the rest of the period. */
  runsFreelyUntil: 'runs freely until',
  closeOpening: 'Close',
  closeOpeningOf: (riskId: string): string => `Close “runs freely until” for ${riskId}`,
  /** The hover of a gauge. */
  usageOf: (action: string, period: string): string => `${action} · ${period}`,
  gaugeRule: 'The bar follows the permission closest to its limit.',
  nothingYet: 'No account yet: add one, then tick what the agent may do there.',
  /** The summary bar of a creation. */
  creationSummary: (cards: number, total: number, free: number, asks: number): string =>
    `${formatNumber(cards)} ${cards === 1 ? 'card' : 'cards'} · ${formatNumber(total)} ${total === 1 ? 'permission' : 'permissions'} · ${formatNumber(free)} run freely · ${formatNumber(asks)} ask you`,
  /** The summary bar of an edit: "2 changes: …". */
  changes: (n: number): string => `${formatNumber(n)} ${n === 1 ? 'change' : 'changes'}`,
} as const;

/** How often the limits of a mission start again, keyed by the period in seconds (`null`: never). */
export function limitsResetEvery(lengthSeconds: number | null): string {
  if (lengthSeconds === null) return 'limits do not reset';
  if (lengthSeconds === 3600) return 'limits reset every hour';
  if (lengthSeconds === 86_400) return limitsReset('day');
  if (lengthSeconds === 604_800) return limitsReset('week');
  if (lengthSeconds % 86_400 === 0) return `limits reset every ${lengthSeconds / 86_400} days`;
  if (lengthSeconds % 3600 === 0) return `limits reset every ${lengthSeconds / 3600} hours`;
  return `limits reset every ${Math.round(lengthSeconds / 60)} minutes`;
}

/** The head of the limit column for a period: "Per day", "Per hour", "In total". */
export function limitColumn(lengthSeconds: number | null): string {
  if (lengthSeconds === null) return 'In total';
  if (lengthSeconds === 3600) return 'Per hour';
  if (lengthSeconds === 86_400) return LIMIT_WORDS.perDay;
  if (lengthSeconds === 604_800) return 'Per week';
  return 'Per period';
}

/** The head of the usage column for a period: "Used today", "Used this week". */
export function usedColumn(lengthSeconds: number | null): string {
  if (lengthSeconds === null) return 'Used';
  if (lengthSeconds === 3600) return 'Used this hour';
  if (lengthSeconds === 86_400) return LIMIT_WORDS.usedToday;
  if (lengthSeconds === 604_800) return 'Used this week';
  return 'Used this period';
}

/** "today", "this week": the period a count belongs to, said after it. */
export function periodWord(lengthSeconds: number | null): string {
  if (lengthSeconds === null) return 'in total';
  if (lengthSeconds === 3600) return 'this hour';
  if (lengthSeconds === 86_400) return 'today';
  if (lengthSeconds === 604_800) return 'this week';
  return 'this period';
}

/**
 * A day in the fewest characters: "12 Nov", with the year when it is not this
 * one. Read in UTC so that the server and the browser print the same text;
 * the full date belongs to a `title`.
 */
export function shortDate(at: Date | string, now: Date = new Date()): string {
  return formatDay(at, { now });
}

/** "expires 12 Nov", "expired 12 Nov", "never expires". */
export function expiresOn(at: string | null, now: Date = new Date()): string {
  if (at === null) return 'never expires';
  const past = new Date(at).getTime() <= now.getTime();
  return `${past ? 'expired' : 'expires'} ${shortDate(at, now)}`;
}

/** A list in a sentence, cut after `max` items: "a, b, c and 4 more". */
export function listed(items: readonly string[], max = 4): string {
  if (items.length <= max) return items.join(', ');
  return `${items.slice(0, max).join(', ')} and ${formatNumber(items.length - max)} more`;
}

/**
 * What a mission reaches on one account, in a few words: the resources it reaches,
 * "the account itself, no resource", or — for an account given whole — that later
 * resources join the ones known now.
 */
export function reachedOnAccount(
  names: readonly string[],
  labels: readonly string[],
  max = 3,
): string {
  if (labels.length > 0) {
    const own = labels.filter((l) => l !== UNLABELLED);
    const held = [
      ...(own.length > 0 ? [`everything labelled ${own.map((l) => `“${l}”`).join(' or ')}`] : []),
      ...(own.length < labels.length ? ['every unlabelled item'] : []),
    ].join(' and ');
    return names.length === 0 ? `${held} (none yet)` : `${listed(names, max)} — ${held}`;
  }
  return names.length === 0 ? 'the account itself, no resource' : listed(names, max);
}

/** How long ago, inside a sentence: "just now", "4 min ago", "yesterday", "4 d ago". */
export function agoSentence(from: Date | string, now: Date = new Date()): string {
  const short = ago(from, now);
  if (short === 'now') return 'just now';
  return short === 'yesterday' ? short : `${short} ago`;
}
