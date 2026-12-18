/**
 * The resource tree of the `axonaut` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * The root is the Axonaut user the key belongs to; under it, the one company file the key
 * opens, where every action sits. Customers, quotes, invoices or tasks are records inside the
 * file, nobody sorts them by hand: an action names the kind of record it touches.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { COMPANY_FILE_TYPE, USER_TYPE } from './identity.ts';

export const axonautResourceTypes: readonly ResourceType[] = [
  { id: USER_TYPE, word: { one: 'axonaut account', other: 'axonaut accounts' } },
  {
    id: COMPANY_FILE_TYPE,
    word: { one: 'company file', other: 'company files' },
    parent: USER_TYPE,
    narrative:
      'The agent reads customers, the pipeline, quotes, invoices, projects and tickets, keeps the records up to date and prepares the commercial documents. The CRM is apart: personal data of people outside the company. Each sales act is its own action, as each goes further: an accepted quote makes an order, an invoice is a numbered legal document. A deletion cannot be undone.',
  },
];
