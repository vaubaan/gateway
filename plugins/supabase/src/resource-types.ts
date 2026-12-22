/**
 * The resource tree of the `supabase` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts; risk model §2.3).
 *
 * One account is one Supabase access token: the root, on which the gateway lists the
 * mission's projects. Under it, each project the token reaches, and each preview branch, a
 * project of its own that Supabase opens for one pull request; the rule field `type` tells
 * them apart (`preview` read at discovery, `main` otherwise). The default rules put preview
 * branches in `preview` and the other projects in `main`, with no rights.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

/** The root: the account itself, one access token. */
export const ACCOUNT_TYPE = 'account';
export const PROJECT_TYPE = 'project';
/** The rule field telling a preview branch from a main project. */
export const PROJECT_KIND_FIELD = 'type';

export const supabaseResourceTypes: readonly ResourceType[] = [
  {
    id: ACCOUNT_TYPE,
    word: { one: 'account', other: 'accounts' },
    narrative:
      "The Supabase access token. Listing the mission's projects is answered by the gateway from what it discovered: no project outside the mission is named.",
  },
  {
    id: PROJECT_TYPE,
    example: '*-staging',
    word: { one: 'project', other: 'projects' },
    parent: ACCOUNT_TYPE,
    fields: [{ name: PROJECT_KIND_FIELD, word: 'branch type', values: ['main', 'preview'] }],
    defaultRules: [
      { label: 'preview', operator: 'or', when: [{ field: PROJECT_KIND_FIELD, glob: 'preview' }] },
      { label: 'main', operator: 'or', when: [{ field: PROJECT_KIND_FIELD, glob: 'main' }] },
    ],
    narrative:
      'One Supabase project or preview branch: its database, storage, auth users and edge functions. Reads are one action, with its users, objects and functions apart; schema, row, policy and role changes go through a migration, each its own action. Deleting or resetting a branch, a credential set on a user and a function deploy each stand alone.',
  },
];
