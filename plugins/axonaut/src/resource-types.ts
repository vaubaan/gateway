/**
 * The resource tree of the `axonaut` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * The root is the one company file the key opens, the account itself (risk model §2.3): every
 * action sits on it. Customers, quotes, invoices or tasks are records inside the file, nobody
 * sorts them by hand: an action names the kind of record it touches.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { COMPANY_FILE_TYPE } from './identity.ts';

export const axonautResourceTypes: readonly ResourceType[] = [
  {
    id: COMPANY_FILE_TYPE,
    example: 'acme-*',
    word: { one: 'company file', other: 'company files' },
    narrative:
      'The agent reads customers, the pipeline, quotes, invoices, projects and tickets, keeps the records up to date and prepares the commercial documents. The CRM is apart: personal data of people outside the company. Each sales act is its own action, as each goes further: an accepted quote makes an order, an invoice is a numbered legal document. A deletion cannot be undone.',
  },
];
