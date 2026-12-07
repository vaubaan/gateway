// ─────────────────────────────────────────────────────────────────────────────
// Reference (the pages under `/reference`). Protocol names: service, plugin,
// risk, macro-action, trust level, tool, plane, slice pattern.
// ─────────────────────────────────────────────────────────────────────────────

export const REFERENCE_WORDS = {
  services: 'Services',
  /** The strip above a service's page: what this instance runs. */
  runs: 'This gateway runs',
  gitRemote: 'Its git remote for this service:',
} as const;

/**
 * Finding a service by name, in the services to connect and in the Reference: the
 * search field, the chips of how an account is connected, and what is said when
 * nothing matches.
 */
export const SERVICE_FINDER_WORDS = {
  search: 'Search services',
  ways: 'How an account is connected',
  empty: 'No service matches. Try another word, or clear the filters.',
  way: {
    'sign-in': 'Sign in',
    key: 'Paste a key',
    'one-click': 'One click',
    ssh: 'SSH host',
    catalog: 'From the catalog',
  },
} as const;

/**
 * The fourth segment of a macro-action's trust control: its lines were edited by hand,
 * so no trust level writes exactly them (spec §4.2).
 */
export const TRUST_LEVEL_CUSTOM = 'Custom';
