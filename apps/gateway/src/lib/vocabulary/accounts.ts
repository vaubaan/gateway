// ─────────────────────────────────────────────────────────────────────────────
// Accounts and their users (the pages under `/accounts`). Protocol names: account,
// account user, resource, discovery, revoke.
// ─────────────────────────────────────────────────────────────────────────────

export const ACCOUNT_PAGES = {
  connect: {
    title: 'Connect an account',
    lede: 'With a key you create once at the service, reaching what your missions need: each mission narrows it further. A sign-in at the service only where it has no key. The credential never leaves this gateway.',
  },
  yours: 'You are a user of these: all permissions, and you manage each as its other users do.',
  users:
    'Every user uses this account in their missions and manages it as you do: its key, its labels, its users.',
  missions:
    'Disconnecting stops this account in every mission using it: they keep running on their other accounts. A user removed no longer reaches them; their keys keep working.',
  empty: 'No account yet. Connect one: agents then reach it only through a mission key.',
} as const;

export const ACCOUNT_ACTIONS = {
  reconnect: 'Reconnect',
  disconnect: 'Disconnect',
  refresh: 'Refresh',
  addUser: 'Add a user',
  removeUser: 'Remove',
  leave: 'Leave',
  connect: 'Connect',
  save: 'Save',
  rename: 'Rename',
  renameByDoubleClick: 'Double-click to rename',
  /** On the Vaubaan account: the prefilled creation (ADR platform-management-is-a-plugin-on-the-execution-door). */
  createPlatformMission: 'Create the platform management mission',
} as const;

/** Column heads and short facts of the accounts pages. */
export const ACCOUNT_WORDS = {
  /** The account page's last section, and the header's link to it. */
  accessAndCredential: 'Access and credential',
  account: 'Account',
  /** The column of what each account holds, counted in its plugin's word. */
  resources: 'Holds',
  missions: 'Missions',
  lastChecked: 'Updated',
  neverChecked: 'never checked',
  /** Where "Refresh" was: when the account last refreshed itself, "Updated 12 min ago". */
  updated: (when: string) => `Updated ${when}`,
  /** While a page refreshes the stale accounts it shows. */
  refreshing: 'Refreshing…',
  /** After the time of a check the gateway ran itself: "after a call of fly__create_app". */
  afterCallOf: 'after a call of',
  checkFailed: 'Check failed',
  added: 'Added',
  status: 'Status',
  who: 'Who',
  since: 'Since',
  /** The labels column and the label a user gave a resource (spec §0 "Label"). */
  label: 'Label',
  /** A label the service itself gives a resource (Supabase preview, Stripe test). */
  serviceLabel: 'Label of the service',
  hidden: 'hidden from new missions',
  /** Hidden by the service's discovery (a public repository the token likely cannot act on). */
  hiddenByDiscovery: 'hidden from new missions: the key may only read it',
  /** The part of an account with two resource types whose items have no type yet. */
  typeUnknown: 'type not known until the next refresh',
  /** A list the service refused at the last discovery (`DiscoveryRecord.unread`). */
  notRead: (service: string): string => `${service} refused this list at the last refresh`,
  /** An owner list left empty (`ownerListsLine`). */
  notSet: 'not set',
  /** The link, always visible, that opens a resource's settings in its label card. */
  itemSettings: 'Settings',
  gone: 'no longer found',
  /** A resource of `InstanceConfig.selfResources` (SEC 2026-10-15 H1). */
  self: "this instance's own project: never reachable by a mission",
  /** A service this instance cannot connect yet: an OAuth broker it needs is not configured. */
  notConfigured: 'not configured on this gateway',
} as const;

/** "used by you", "used by you and Bob", "used by you, Bob and 2 others". */
export function usedBy(users: readonly { readonly name: string; readonly you: boolean }[]): string {
  const names = [...users]
    .sort((a, b) => Number(b.you) - Number(a.you))
    .map((user) => (user.you ? 'you' : user.name));
  if (names.length === 0) return 'no user left';
  if (names.length === 1) return `used by ${names[0]}`;
  const shown = names.length <= 3 ? names : [...names.slice(0, 2), `${names.length - 2} others`];
  return `used by ${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}

/** Why an account no longer serves a mission that still runs. Keyed by `PartLossCause`. */
export const PART_LOSS_WORDS = {
  'account-revoked': 'no longer uses this account: it was disconnected',
  'account-missing': 'no longer uses this account: it no longer exists',
} as const;

/**
 * The card of an account that no longer serves a mission (ADR
 * decisions/a-lost-account-is-lost-for-its-part-of-a-mission.md): red, folded on the mission
 * page and in "Edit mission", where a user who reaches the mission removes it.
 */
export const LOST_ACCOUNT_WORDS = {
  showDetails: 'Show the details',
  hideDetails: 'Hide the details',
  /** Edit mission: takes the account out of the mission when the edit is saved. */
  remove: 'Remove from mission',
  /** Edit mission: undoes "Remove from mission" before saving. */
  keep: 'Keep it',
  /** Edit mission: the card once "Remove from mission" is pressed, before saving. */
  removedOnSave: 'Removed from the mission when you save.',
  /** The phrase of the summary bar. */
  removed: (label: string): string => `${label} removed`,
} as const;
