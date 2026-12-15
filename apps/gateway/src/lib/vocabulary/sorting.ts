/**
 * The words of an account's ordered rules and labels, rules first (spec §4.2, the account
 * screen; risk model §4.7): the "no label" count, each rule read back as a sentence, the
 * editor of one rule, the labels renamed in place, and the preview before saving. Every noun
 * of a resource and the name field's word come from the plugin's declaration, never from here.
 */
import { formatNumber } from './common';

/** What becomes of a resource a rule matches later, as the editor offers it. */
export const FUTURE_WORDS = {
  auto: 'auto',
  never: 'never',
  approval: 'ask a validator',
} as const;

export const SORTING_WORDS = {
  pageTitle: 'Rules and labels',
  lede: 'The first rule that matches a resource puts it in its label; a mission picks labels.',
  rulesTitle: 'Rules',
  labelsTitle: 'Labels',
  resourcesTitle: (other: string): string => `Where each of the ${other} is`,
  noLabel: (count: number, one: string, other: string): string =>
    `${formatNumber(count)} ${count === 1 ? one : other} in no label: no agent can touch ${count === 1 ? 'it' : 'them'}.`,
  everyPlaced: (other: string): string => `Every one of the ${other} is in a label.`,
  noRuleYet: 'No rule yet: every resource is in no label, and no call is allowed.',
  catches: (count: number): string => `catches ${formatNumber(count)}`,
  shadowed: 'catches nothing: earlier rules take all it matches',
  ruleNumber: (position: number): string => `Rule ${position}`,
  caughtBy: (position: number): string => `rule ${position}`,
  addRule: '+ Add a rule',
  addCondition: '+ Add a condition',
  edit: 'Edit',
  close: 'Done',
  remove: 'Remove',
  moveUp: 'Move up',
  moveDown: 'Move down',
  dragHint: 'Drag a rule, or use Move up and Move down, to change the order.',
  putIn: 'Put in',
  ruleForNoLabel: (other: string): string => `+ Write a rule for these ${other}`,
  putInByHand: 'Put in…',
  placeByHand: (name: string): string => `Put ${name} in a label by hand`,
  noLabelChoice: 'no label',
  newLabelChoice: 'a new label…',
  newLabelName: 'Name of the new label',
  operator: { and: 'all of these (AND)', or: 'any of these (OR)' },
  not: 'not',
  future: 'New ones it matches later',
  /** A resource a rule's choice holds in no label, and the rule that did. */
  held: (state: 'never' | 'asked' | 'refused', rule: string): string =>
    `${
      state === 'never'
        ? 'no label: its rule keeps new ones out'
        : state === 'asked'
          ? 'no label: waiting for a validator to put it in'
          : 'no label: a validator said no'
    } (${rule})`,
  heldYes: (label: string): string => (label === '' ? 'Put it in' : `Put it in ${label}`),
  /** A catch-all label of the migration's: the name made from what it holds, applied on save. */
  suggestedName: (name: string) => `Rename to ${name}`,
  heldNo: 'Keep it out',
  futureChoice: {
    auto: 'go into its label at once',
    never: 'stay in no label',
    approval: 'wait for a validator to put them in',
  },
  noCondition: 'A rule with no condition catches nothing.',
  label: { noLabel: 'no label' },
  addLabel: '+ New label',
  rename: 'Name',
  resourcesIn: (count: number, one: string, other: string): string =>
    `${formatNumber(count)} ${count === 1 ? one : other}`,
  pickedBy: (names: readonly string[]): string =>
    names.length === 0
      ? 'no mission picks it'
      : `${names.length === 1 ? 'picked by' : `picked by ${formatNumber(names.length)} missions:`} ${names.join(', ')}`,
  namedByRule: 'A rule puts resources in it: change that rule first.',
  builtinAccount:
    'account — what names no single resource: creating, listing, repository-wide tools. Closed until an owner opens it.',
  builtinOpen:
    'open — the tools that touch no data of the account; every mission holding a label here holds it.',
  // The preview before saving.
  changesTitle: 'Before you save',
  previewing: 'Reading what this changes…',
  nothingMoves: 'No resource changes label.',
  moveIn: (name: string, to: string): string => `${name} moves into ${to}`,
  moveOut: (name: string, from: string): string => `${name} leaves ${from} for no label`,
  moveAcross: (name: string, from: string, to: string): string =>
    `${name} moves from ${from} to ${to}`,
  reaches: (names: readonly string[]): string =>
    `From the next call, this reaches ${names.length === 1 ? 'the mission' : 'the missions'} ${names.join(', ')}.`,
  reachesNone: 'No mission picks a label this changes.',
  deleting: (label: string, missions: readonly string[]): string =>
    missions.length === 0
      ? `The label ${label} is deleted.`
      : `The label ${label} is deleted and taken out of ${missions.join(', ')}.`,
  confirmDelete: 'Take the deleted labels out of these missions',
  save: 'Save',
  discard: 'Discard changes',
  saved: 'Saved: it applies from the next call.',
  baseMoved:
    "Another owner changed this account's rules since you opened this page: reload it to see their change before saving.",
  reload: 'Reload',
  // An account with no rule: the plugin's presets.
  presetsTitle: 'Start from a common way to sort them',
  presetsLede:
    'A preset only writes rules and labels: read what each rule catches below, change anything, then save. Its labels start closed until you open their rights.',
  presetNone: 'None: I write my own rules',
  // Each label's rights.
  rightsTitle: 'What an agent may do on each label',
  rightsLede:
    'A mission picking a label may do what its rights allow on its resources, nothing more. Open a label at a trust level, then change any line.',
  rightsOf: (label: string): string => `Rights of ${label}`,
  closed: 'Closed: no agent may do anything here.',
  rightsCount: (free: number, ask: number): string =>
    `${formatNumber(free)} ${free === 1 ? 'runs' : 'run'} freely, ${formatNumber(ask)} ${ask === 1 ? 'asks' : 'ask'} first`,
  openAll: 'Open every action at',
  openAction: (action: string): string => `${action} at`,
  notOpened: 'not allowed',
  closeLabel: 'Close the label',
  gate: (action: string): string => `When an agent calls ${action}`,
  quota: (action: string): string => `How many calls of ${action}`,
  period: (action: string): string => `Counted over, for ${action}`,
  perPeriod: {
    3600: 'per hour',
    86400: 'per day',
    604800: 'per week',
    2592000: 'per 30 days',
  } as Readonly<Record<number, string>>,
  perSeconds: (seconds: number): string => `per ${formatNumber(seconds)} seconds`,
  removeLine: (action: string): string => `Remove ${action}`,
  accountClosed: 'Its "account" label allows nothing yet: the mission could not do anything.',
  openAtCareful: 'Open it at Careful',
  rightsChanged: 'The rights of a label change from the next call of every mission picking it.',
} as const;
