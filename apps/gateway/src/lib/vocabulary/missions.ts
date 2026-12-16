import { formatDay } from '../dates';
import { LIMIT_WORDS, ago, formatNumber, limitsReset } from './common';
import { UNLABELLED } from '../labels/labels';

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
    'Tick the labels this mission may work on. What it may do there is set on each account’s labels. Same key, same mission log, same counters: the next call of every holder sees the edited mission.',
  nothingChangedYet: 'Nothing changed yet.',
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
  /** Beside an account of "+ Add an account" already in the mission. */
  inTheMission: 'in the mission',
  /** Beside an account of "+ Add an account": how many labels it has. */
  labelCount: (n: number): string => `${formatNumber(n)} ${n === 1 ? 'label' : 'labels'}`,
  /** The column heads of an account card. */
  label: 'Label',
  picked: 'Picked',
  tickLabel: (word: string, account: string): string => `Label ${word} of ${account}`,
  /** An account with no label a mission may pick. */
  noLabel: 'This account has no label yet: its owners sort its resources into labels first.',
  /** What the built-in root label holds, in the plugin's words: "calls that name no branch: the whole repository". */
  rootLabelHolds: (one: string, root: string): string => `calls that name no ${one}: the ${root}`,
  /** Every resource of a label hidden from new missions by its owner: counted, never named. */
  allHidden: 'all hidden from new missions',
  andHidden: (n: number): string => `and ${formatNumber(n)} hidden from new missions`,
  /** A label that holds no resource now. */
  noneToday: (one: string): string => `no ${one} today`,
  /** A label whose owners opened no right on it. */
  grantsNothing: 'grants nothing yet: its owners set what it allows',
  /** A label whose level decides no permission of the plugin (Stripe's root). */
  nothingToAllow: 'nothing to allow here',
  /** An account whose every label has nothing to allow: in the mission, it reaches nothing. */
  accountAllowsNothing:
    'Nothing on this account can be allowed until its owners sort its resources into labels.',
  /** The column head of a label's badges. */
  mayDo: 'What an agent may do there',
  /** The badges of a label's row. */
  freeBadge: (n: number): string => `${formatNumber(n)} run freely`,
  askBadge: (n: number): string => `${formatNumber(n)} ask first`,
  actionsBadge: (n: number): string => `${formatNumber(n)} ${n === 1 ? 'action' : 'actions'}`,
  runsFreely: 'Runs freely',
  asksFirst: 'Asks first',
  /** The button that unfolds a label's rights, read-only, below its row. */
  details: 'Details',
  detailsOf: (label: string): string => `Details of ${label}`,
  detailsIntro: (label: string): string =>
    `Every action this mission may take on “${label}”, read-only. Set on the account’s page, for every mission that picks this label.`,
  changeItThere: 'Change it there',
  /** The column heads of the "Details" panel. */
  detailsAction: 'Action',
  detailsBehaviour: 'Behaviour',
  detailsLimit: 'Limit',
  /** The group of the rights no macro-action of the catalog holds. */
  anythingElse: 'Anything else',
  /** A folded group of "Details": "all 4 run freely", "3 run freely, 1 ask first". */
  groupSummary: (free: number, ask: number): string =>
    ask === 0
      ? `all ${formatNumber(free)} run freely`
      : free === 0
        ? `all ${formatNumber(ask)} ask first`
        : `${formatNumber(free)} run freely, ${formatNumber(ask)} ask first`,
  /** A right's limit: "500 / day". */
  limitPer: (quota: string, period: string): string => `${quota} / ${period}`,
  /** A right's period, after "/": "day", "hour", "week", "30 days". */
  period: (seconds: number): string => {
    if (seconds === 3600) return 'hour';
    if (seconds === 86_400) return 'day';
    if (seconds === 604_800) return 'week';
    if (seconds % 86_400 === 0) return `${formatNumber(seconds / 86_400)} days`;
    if (seconds % 3600 === 0) return `${formatNumber(seconds / 3600)} hours`;
    return `${formatNumber(Math.round(seconds / 60))} minutes`;
  },
  removeCard: (account: string): string => `Remove ${account}`,
  /** A card on the mission page: when discovery last ran, and running it now. */
  checked: (ago: string): string => `checked ${ago}`,
  neverChecked: 'not checked yet',
  checkNow: '↻ Check now',
  /** The column of the mission page and the hover of a gauge. */
  use: 'Use',
  usageOf: (label: string): string => `Use of ${label}, each right in its own period`,
  gaugeRule: 'The bar follows the right closest to its quota.',
  nothingYet:
    'No account yet: add the accounts this role needs, then untick the labels it leaves out.',
  /** The summary bar of a creation. */
  creationSummary: (accounts: number, labels: number): string =>
    `${formatNumber(accounts)} ${accounts === 1 ? 'account' : 'accounts'} · ${formatNumber(labels)} ${labels === 1 ? 'label' : 'labels'}`,
  /** The summary bar of an edit: "2 changes: …". */
  changes: (n: number): string => `${formatNumber(n)} ${n === 1 ? 'change' : 'changes'}`,
  nameChanged: 'Name changed',
  endChanged: 'End date changed',
  accountAdded: (account: string): string => `${account} added`,
  accountRemoved: (account: string): string => `${account} removed`,
  labelsTicked: (account: string, labels: string): string => `${account}: ${labels} ticked`,
  labelsUnticked: (account: string, labels: string): string => `${account}: ${labels} unticked`,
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
