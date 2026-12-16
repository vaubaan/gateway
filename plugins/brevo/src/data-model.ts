/**
 * Data model of the `brevo` service.
 *
 * Spec     : docs/spec/brevo.md §2 ; docs/spec/gateway-risk-model.md §2.
 * Handbook : docs/handbook/services/brevo.md.
 *
 * One plane, `email`, Resend's shape on Brevo's words : sending domains root
 * every transactional send, contact lists root every campaign, contacts and
 * sent emails are account-level. `to-zone`, `recipient-count` and `member`
 * are synthetic, so a risk can be named for each.
 */

import type { DataModel } from '@vaubaan/plugin-sdk';

import { SERVICE_ID } from './identity.ts';

export const brevoDataModel: DataModel = {
  service: SERVICE_ID,
  planes: [
    {
      slug: 'email',
      description:
        'Brevo email: sending domains, contact lists with their campaigns, contacts, sent emails.',
      entities: [
        {
          name: 'domain',
          parent: null,
          cardinalities: ['one', 'bounded'],
          description:
            'A sending domain, a mission resource labelled by its owner; its metadata holds the recipient zone lists.',
        },
        {
          name: 'to-zone',
          parent: 'domain',
          cardinalities: ['one', 'bounded'],
          description:
            'Synthetic: the worst recipient zone of a send (internal | allowlist | external-unbounded).',
        },
        {
          name: 'recipient-count',
          parent: 'domain',
          cardinalities: ['one', 'bounded'],
          description: 'Synthetic: emitted by a batch send only; its one value is batch.',
        },
        {
          name: 'template',
          parent: 'domain',
          cardinalities: ['one', 'unbounded'],
          description:
            "A transactional email template, under the domain of its sender's address; written and read, never sent by the plugin.",
        },
        {
          name: 'list',
          parent: null,
          cardinalities: ['one', 'bounded'],
          description: 'A contact list campaigns target, a mission resource labelled by its owner.',
        },
        {
          name: 'member',
          parent: 'list',
          cardinalities: ['one', 'unbounded'],
          description: 'Synthetic: a contact as a member of a list.',
        },
        {
          name: 'campaign',
          parent: 'list',
          cardinalities: ['one', 'unbounded'],
          description:
            'An email campaign targeting a list; the verb leaf send separates sending from drafting.',
        },
        {
          name: 'contact',
          parent: null,
          cardinalities: ['one', 'unbounded'],
          description: 'A contact of the account: personal data.',
        },
        {
          name: 'email',
          parent: null,
          cardinalities: ['one', 'unbounded'],
          description: 'A sent transactional email and its delivery events.',
        },
        // Root leaves (SDK 5.0): the mission's items as a listing answers them.
        {
          name: 'domains',
          parent: null,
          cardinalities: ['one'],
          description:
            "The mission's sending domains with their zones, as `list_domains` and `describe_zones` answer them.",
        },
        {
          name: 'lists',
          parent: null,
          cardinalities: ['one'],
          description: "The mission's contact lists, as `list_lists` answers them.",
        },
        {
          name: 'campaigns',
          parent: null,
          cardinalities: ['one'],
          description: "The campaigns of the mission's lists, as `list_campaigns` answers them.",
        },
        {
          name: 'templates',
          parent: null,
          cardinalities: ['one'],
          description:
            'The templates sent from a mission domain, as `list_templates` answers them.',
        },
      ],
    },
  ],
};
