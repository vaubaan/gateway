/**
 * The words of an account's ordered rules and labels, rules first (spec §4.2, the account
 * screen; risk model §4.7): the Unsorted count, each rule read back as a sentence, the
 * editor of one rule, the labels renamed in place, and the preview before saving. Every noun
 * of a resource and the name field's word come from the plugin's declaration, never from here.
 */
import { formatNumber } from './common';

/** What becomes of a resource a rule matches later, as the editor offers it. */
export const FUTURE_WORDS = {
  auto: 'auto',
  never: 'never',
  approval: 'ask a user of the account',
} as const;

/** "Projects", from the plugin's noun. */
function capitalized(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

export const SORTING_WORDS = {
  // The labels table of the account page.
  labelsTitle: 'Labels and the rules that fill them',
  labelsLede: (one: string): string =>
    `The first rule that matches a ${one} puts it in its label. A mission picks labels.`,
  columnLabel: 'Label',
  columnRule: 'Rule that fills it (checked top to bottom)',
  columnHolds: (other: string): string => `${capitalized(other)} in it now`,
  columnMissions: 'Picked by',
  noRuleFills: 'No rule fills it yet.',
  accountRule: (one: string): string => `Built in · calls that name no ${one}`,
  accountMeta: 'listing, creating, account-wide tools',
  /** What root holds: "calls that name no branch: the whole repository". */
  rootHolds: (one: string, root: string): string => `calls that name no ${one}: the ${root}`,
  noMission: 'no mission',
  nothingIn: '—',
  andMore: (count: number): string => `and ${formatNumber(count)} more`,
  newOnes: {
    auto: 'new ones: go in at once',
    never: 'new ones: stay out',
    approval: 'new ones: wait for a user’s yes',
  },
  addLabelAndRule: '+ New label and rule',
  reorder: 'Reorder rules',
  reorderTitle: 'The rules, in the order they are checked',
  addRuleFor: '+ Add a rule for it',
  removeRule: 'Remove this rule',
  removeLabel: 'Remove the label',
  byHand: (one: string): string => `Put one ${one} in a label by hand`,
  findOne: (one: string): string => `Which ${one}`,
  putIt: 'Put it in',
  stillHeld: 'Waiting for a user’s yes:',
  /** What no rule places, type by type (`2 lists, 1 domain`): the Unsorted label of each. */
  unsorted: (
    parts: readonly { readonly count: number; readonly one: string; readonly other: string }[],
  ): string => {
    const total = parts.reduce((n, p) => n + p.count, 0);
    const counts = parts.map((p) => `${formatNumber(p.count)} ${p.count === 1 ? p.one : p.other}`);
    return `${counts.join(', ')} in Unsorted: no agent can touch ${total === 1 ? 'it' : 'them'}.`;
  },
  everyPlaced: (other: string): string => `Every one of the ${other} is in a label.`,
  noRuleYet: 'No rule yet: every resource is in Unsorted, and no call is allowed.',
  catches: (count: number): string => `catches ${formatNumber(count)}`,
  shadowed: 'catches nothing: earlier rules take all it matches',
  addRule: '+ Add a rule',
  addCondition: '+ Add a condition',
  edit: 'Edit',
  close: 'Done',
  remove: 'Remove',
  moveUp: 'Move up',
  moveDown: 'Move down',
  dragHint: 'Drag a rule, or use Move up and Move down: the first that matches wins.',
  putIn: 'Put in',
  ruleForNoLabel: (other: string): string => `+ Write a rule for these ${other}`,
  noLabelChoice: 'Unsorted',
  /** The Unsorted label of one type, on an account with two (`Unsorted (lists)`). */
  unsortedOf: (other: string): string => `Unsorted (${other})`,
  newLabelChoice: 'a new label…',
  newLabelName: 'Name of the new label',
  operator: { and: 'all of these (AND)', or: 'any of these (OR)' },
  not: 'not',
  future: 'New ones it matches later',
  /** A resource a rule's choice holds in Unsorted, and the rule that did. */
  held: (state: 'never' | 'asked' | 'refused', rule: string): string =>
    `${
      state === 'never'
        ? 'Unsorted: its rule keeps new ones out'
        : state === 'asked'
          ? 'Unsorted: waiting for a user of the account to put it in'
          : 'Unsorted: a user of the account said no'
    } (${rule})`,
  heldYes: (label: string): string => (label === '' ? 'Put it in' : `Put it in ${label}`),
  /** A catch-all label of the migration's: the name made from what it holds, applied on save. */
  suggestedName: (name: string) => `Rename to ${name}`,
  heldNo: 'Keep it out',
  futureChoice: {
    auto: 'go into its label at once',
    never: 'stay in Unsorted',
    approval: 'wait for a user of the account to put them in',
  },
  noCondition: 'A rule with no condition catches nothing.',
  label: { noLabel: 'Unsorted' },
  addLabel: '+ New label',
  rename: 'Name',
  resourcesIn: (count: number, one: string, other: string): string =>
    `${formatNumber(count)} ${count === 1 ? one : other}`,
  pickedBy: (names: readonly string[]): string =>
    names.length === 0
      ? 'no mission picks it'
      : `${names.length === 1 ? 'picked by' : `picked by ${formatNumber(names.length)} missions:`} ${names.join(', ')}`,
  namedByRule: 'A rule puts resources in it: change that rule first.',
  /** The level a label holds, on a plugin granting two (Brevo's domains or lists). */
  labelLevel: 'Holds',
  // The save bar.
  changes: (count: number): string =>
    count === 0
      ? 'Nothing changed yet'
      : `${formatNumber(count)} ${count === 1 ? 'change' : 'changes'}`,
  previewing: 'Reading what this changes…',
  nothingMoves: 'No resource changes label.',
  /** A resource named with its type, on an account with two: "newsletter (list)". */
  typedName: (name: string, type: string | null): string =>
    type === null ? name : `${name} (${type})`,
  moveIn: (name: string, to: string): string => `${name} moves into ${to}`,
  moveOut: (name: string, from: string): string => `${name} leaves ${from} for Unsorted`,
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
    "Another user changed this account's rules since you opened this page: reload it to see their change before saving.",
  reload: 'Reload',
  // An account with no rule: the plugin's presets.
  presetsTitle: 'Start from a common way to sort them',
  presetsLede:
    'A preset only writes rules and labels: read what each rule catches below, change anything, then save. Its labels start closed until you open their rights.',
  presetNone: 'None: I write my own rules',
  // Each label's rights: a card per label, a row per group (the mission card of 2.0.0-alpha.47).
  rightsTitle: 'What an agent may do on each label',
  rightsLede: 'Every mission that picks a label gets these rights there, nothing more.',
  noResourceYet: (one: string): string => `no ${one} yet`,
  grantsNothing: 'grants nothing yet',
  /** A label whose level decides no permission of the plugin (Stripe's root), as the mission editor says it. */
  nothingToAllow: 'nothing to allow here',
  cardFree: (count: number): string => `${formatNumber(count)} run freely`,
  cardAsk: (count: number): string => `${formatNumber(count)} ask first`,
  whatItCanDo: 'What it can do',
  trust: 'Trust',
  custom: 'Custom',
  trustOf: (group: string, label: string): string => `Trust level of ${group} on ${label}`,
  allow: (group: string, label: string): string => `Allow ${group} on ${label}`,
  permission: 'Permission',
  behaviour: 'Behaviour',
  limit: 'Limit',
  behaviourOf: (permission: string): string => `When an agent calls ${permission}`,
  limitOf: (permission: string): string => `How many calls of ${permission}`,
  runsFreely: 'Runs freely',
  asksFirst: 'Asks first',
  leftOut: 'Left out',
  perPeriod: {
    3600: '/ hour',
    86400: '/ day',
    604800: '/ week',
    2592000: '/ 30 days',
  } as Readonly<Record<number, string>>,
  perSeconds: (seconds: number): string => `/ ${formatNumber(seconds)} s`,
  foot: (on: number, total: number, free: number, ask: number): string =>
    `${formatNumber(on)} of ${formatNumber(total)} ${total === 1 ? 'group' : 'groups'} allowed · ${formatNumber(free)} run freely · ${formatNumber(ask)} ask first`,
  setAll: 'Set every row to',
  setAllTo: (level: string, label: string): string => `Set every row of ${label} to ${level}`,
  accountClosed: (word: string): string =>
    `Its "${word}" label allows nothing yet: the mission could not do anything.`,
  openAtCareful: 'Open it at Careful',
  rightsChanged: 'The rights of a label change from the next call of every mission picking it.',
} as const;

/**
 * The words of a label's rights as groups (`RightsGroups`), the same on the account page's
 * label cards and in the mission's "Details".
 */
export const RIGHTS_WORDS = {
  whatItCanDo: 'What it can do',
  preset: 'Preset · fills every action below',
  /** A folded group's chip: "2 free · 1 ask"; a group the label grants nothing of. */
  summary: (free: number, ask: number): string =>
    [free > 0 ? `${formatNumber(free)} free` : '', ask > 0 ? `${formatNumber(ask)} ask` : '']
      .filter(Boolean)
      .join(' · '),
  closed: 'closed',
  /** A group whose lines were changed by hand: no preset is lit. */
  custom: 'custom',
  unfold: (group: string): string => `Show the permissions of ${group}`,
  /** A built-in label whose calls reach no permission of this service. */
  /** A label whose level holds no group: on root, a service whose every call names a resource. */
  decidesNothing: (label: string): string =>
    `Nothing reaches the ${label} on this service: every call names what it touches.`,
} as const;
