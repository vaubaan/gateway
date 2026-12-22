/**
 * The resource tree of the template plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts; risk model §2).
 *
 * Draw it before anything else: the root is the account itself, in the service's word, and
 * each type under it has one parent. Here the account holds workspaces, listed by the
 * plugin's discovery, and every action acts in a workspace. Rule fields are what a rule may
 * test beside the name (a field the service gives, like a workspace's plan), and the default
 * rules are written when an account is connected, with no rights until a user gives some.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

/**
 * The root: the account the key opens. The service gives it no id of its own, so discovery
 * lists it under `ACCOUNT_ROOT_REF`; a service that does (an organization id) uses that.
 */
export const ACCOUNT_TYPE = 'account';
export const WORKSPACE_TYPE = 'workspace';

/** The plans a workspace has: a rule field discovery reads. */
export const PLANS = ['free', 'team'] as const;

export const templateResourceTypes: readonly ResourceType[] = [
  { id: ACCOUNT_TYPE, word: { one: 'account', other: 'accounts' } },
  {
    id: WORKSPACE_TYPE,
    example: 'prod-*',
    word: { one: 'workspace', other: 'workspaces' },
    parent: ACCOUNT_TYPE,
    fields: [{ name: 'plan', word: 'plan', values: PLANS }],
    defaultRules: [
      { label: 'production', operator: 'and', when: [{ field: 'name', glob: 'prod-*' }] },
      { label: 'work', operator: 'or', when: [{ field: 'name', glob: '*' }] },
    ],
    narrative:
      'A workspace holds the widgets an agent reads and changes. Reading never changes anything; a change and a delete are two actions, because a deleted widget does not come back.',
  },
];
