/**
 * The resource tree of the `github-org` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts; risk model §2, §7.2bis).
 *
 * The root is the organization, the account itself (its form's `organization`). Under it,
 * its Actions secrets and its variables, two types: a secret and a variable may share a name,
 * so each keeps its store in its ref (`secrets:DEPLOY_KEY`, `variables:REGION`) while its
 * name is the bare name rules read. Which repositories read one (its visibility at GitHub) is
 * a rule field, read at discovery; naming those repositories is an action on it, never a
 * label. The default rules put every secret in Secrets and every variable in Variables, with
 * no rights.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { ORGANIZATION_TYPE, SECRET_TYPE, VARIABLE_TYPE } from './identity.ts';

/** The rule field of the repositories that read a secret or a variable, and its values. */
export const VISIBILITY_FIELD = 'visibility';
const visibility = {
  name: VISIBILITY_FIELD,
  word: 'visibility',
  values: ['all', 'private', 'selected'],
};

export const githubOrgResourceTypes: readonly ResourceType[] = [
  {
    id: ORGANIZATION_TYPE,
    word: { one: 'organization', other: 'organizations' },
    narrative:
      'The organization as a whole. Listing its secrets shows every name, never a value; listing its variables shows every value, those no label holds included. Each listing is an action of its own on the organization, because it names no secret or variable.',
  },
  {
    id: SECRET_TYPE,
    example: 'DEPLOY_*',
    word: { one: 'secret', other: 'secrets' },
    parent: ORGANIZATION_TYPE,
    fields: [visibility],
    defaultRules: [{ label: 'secrets', operator: 'or', when: [{ field: 'name', glob: '*' }] }],
    narrative:
      'An Actions secret every repository it reaches reads in its workflows. Setting a value, deleting it, naming the repositories that read it and opening it to every repository are four actions: a value read cannot be unread, and the repair is a new value at its source.',
  },
  {
    id: VARIABLE_TYPE,
    example: 'DEPLOY_*',
    word: { one: 'variable', other: 'variables' },
    parent: ORGANIZATION_TYPE,
    fields: [visibility],
    defaultRules: [{ label: 'variables', operator: 'or', when: [{ field: 'name', glob: '*' }] }],
    narrative:
      'An Actions variable: a region, a target or a flag the workflows that read it obey. Its value is no secret. Setting it, deleting it and choosing which repositories read it are three actions.',
  },
];
