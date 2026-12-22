/**
 * The resource types of the `fly` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts): the organization the account was
 * made for, the root, and its apps. Machines, volumes, secrets, addresses and certificates are
 * what an action does on its app, not resources: Fly creates and destroys machines on every
 * deploy, so a label could not keep them. Every app starts in Apps, with no rights; the owner
 * puts production apart by hand.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { APP_TYPE, ORGANIZATION_TYPE } from './identity.ts';

export const flyResourceTypes: readonly ResourceType[] = [
  {
    id: ORGANIZATION_TYPE,
    word: { one: 'organization', other: 'organizations' },
    narrative:
      'The Fly organization the account was made for: the list of its apps, the platform regions and the creation of an app.',
  },
  {
    id: APP_TYPE,
    example: '*-staging',
    word: { one: 'app', other: 'apps' },
    parent: ORGANIZATION_TYPE,
    defaultRules: [{ label: 'apps', operator: 'or', when: [{ field: 'name', glob: '*' }] }],
    narrative:
      'A Fly app: its machines and the image they run, its volumes and their snapshots, its secrets, IP addresses, certificates and logs. A command run in a machine, a volume destroyed and an address released are actions of their own.',
  },
];
