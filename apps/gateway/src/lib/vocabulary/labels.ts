/**
 * The words of labels (intent scope-a-mission-with-my-own-labels): the connect flow's end,
 * the missions of an account, the correspondent labels. Every
 * noun of a level comes from the plugin's declaration (`ServiceWord`), never from here:
 * these are the gateway's own words around it.
 */

function capitalizeFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The display name of a built-in label on an account of a service, where the gateway words it
 * otherwise than its key: GitHub's "account" holds one repository's calls that name no
 * branch (one repository per account), so it reads "whole repository". The one place a
 * service renames one; the label's key, its rules and what it decides do not change.
 */
const BUILTIN_LABEL_RENAMED: Readonly<Record<string, Partial<Record<'account' | 'open', string>>>> =
  {
    github: { account: 'whole repository' },
  };

/** How a person reads the built-in label `builtin` on an account of `service`. */
export function builtinLabelWord(builtin: 'account' | 'open', service: string): string {
  return BUILTIN_LABEL_RENAMED[service]?.[builtin] ?? builtin;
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
} as const;
