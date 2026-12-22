/**
 * The resource types of the `cloudflare-dns` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts): the account, the root, and its DNS
 * zones. Records are what an action does in its zone, not resources: an apex, wildcard, MX or
 * NS record is told apart by the call's arguments, as an action of its own. Every zone starts in
 * Zones, with no rights; the owner puts a domain apart by hand.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, ZONE_TYPE } from './identity.ts';

export const cloudflareDnsResourceTypes: readonly ResourceType[] = [
  {
    id: ACCOUNT_TYPE,
    word: { one: 'account', other: 'accounts' },
    narrative:
      'What the token reaches as a whole: the list of its DNS zones, answered from the zones of the mission.',
  },
  {
    id: ZONE_TYPE,
    example: '*.dev',
    word: { one: 'zone', other: 'zones' },
    parent: ACCOUNT_TYPE,
    defaultRules: [{ label: 'zones', operator: 'or', when: [{ field: 'name', glob: '*' }] }],
    narrative:
      'A DNS zone, one domain: its records, its zone file, its settings, DNSSEC and its cache. A change of the apex, a wildcard, MX or NS, a deletion, an import and the deletion of the zone are actions of their own.',
  },
];
