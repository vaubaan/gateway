/**
 * The words of labels (intent scope-a-mission-with-my-own-labels): the connect flow's end,
 * the missions of an account, the correspondent labels. Every
 * noun of a level comes from the plugin's declaration (`ServiceWord`), never from here:
 * these are the gateway's own words around it.
 */

function capitalizeFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const LABEL_WORDS = {
  later: 'You can change these rules later, on the account page.',
  connect: 'Connect',
  /** A mission row on the account page that picks none of its own labels. */
  noLabelHere: 'no label of this account',
} as const;

/**
 * The words of the correspondent labels on the account page (Gmail's; spec §2.3, §4.4,
 * `correspondents-section.tsx`): never granted, never a rule, named by a mission's permissions.
 */
export const CORRESPONDENT_WORDS = {
  /** The section's anchor on the account page, linked from the last step of connecting. */
  anchor: 'correspondents',
  /** The anchor of one part of the section (one correspondent type). */
  partAnchor: (type: string): string => `correspondents-${type}`,
  /** The last step of connecting Gmail: the labels of the correspondents are set elsewhere. */
  atConnect: (other: string): string =>
    `Your labels for the ${other} are no rule: name them further down this page, under`,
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
  // SDK 6: the labels are the sorting's, at the plugin's correspondent type.
  /** The last step of connecting: the correspondents are sorted on this page too. */
  atConnectSorted: (other: string): string =>
    `Your labels for the ${other} sort the addresses a call names: write them further down this page, under`,
  ledeSorted: (other: string, service: string): string =>
    `Your labels for the ${other}. ${service} lists none of them: a call names them, and each label holds those its patterns and addresses match. Its rights are set on the Labels page.`,
  /** "picked by Mail bot, Triage": the running missions that pick it. */
  pickedBy: (missions: readonly string[]): string => `picked by ${missions.join(', ')}`,
  /** A label that carries no right yet, before its link to the Labels page. */
  noRights: 'allows nothing yet:',
  giveRights: 'give it rights on the Labels page',
  /** A label whose rule the section cannot write. */
  readOnly: 'written on the Labels page in a form this section cannot edit:',
  editThere: 'edit it there',
} as const;
