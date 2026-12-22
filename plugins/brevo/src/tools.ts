/**
 * MCP tools of the `brevo` service : email only, over Brevo's API v3.
 *
 * Spec     : docs/spec/brevo.md.
 * Handbook : docs/handbook/services/brevo.md.
 *
 * Resource arguments are explicit : the sender's address (its domain is the
 * resource), `list_id` for lists and campaigns. The schemas declare only what
 * `call.ts` reads : attachments, schedules, a template id on a send and
 * headers are not declared, so asking for them is refused. Templates are
 * written and read, never sent from here.
 */

import type { McpToolDeclaration } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';

const person = {
  type: 'object',
  properties: {
    email: { type: 'string', description: 'A bare address, name@domain.' },
    name: { type: 'string', description: 'Display name.' },
  },
  required: ['email'],
};

const people = (what: string) => ({
  type: 'array',
  items: person,
  description: `${what}: a list of { email, name? }.`,
});

const sender = {
  sender: {
    ...person,
    description: 'The sender: its address must be on a sending domain of the mission.',
  },
};

const content = {
  subject: { type: 'string', description: 'Subject line.' },
  htmlContent: { type: 'string', description: 'HTML body.' },
  textContent: { type: 'string', description: 'Plain-text body.' },
};

const listId = {
  list_id: { type: 'integer', description: 'Id of a contact list of the mission.' },
};
const page = {
  limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Page size (1 to 50).' },
  offset: { type: 'integer', minimum: 0, description: 'How many to skip.' },
};
const emails = {
  emails: {
    type: 'array',
    items: { type: 'string' },
    description: 'Contact addresses, 1 to 150.',
  },
};

function tool(
  name: string,
  description: string,
  properties: Readonly<Record<string, unknown>>,
  required: readonly string[] = [],
): McpToolDeclaration {
  return {
    name,
    description,
    inputSchema: {
      type: 'object',
      properties: { ...properties },
      ...(required.length > 0 ? { required: [...required] } : {}),
    },
  };
}

const templateRef = {
  domain: {
    type: 'string',
    description: "The mission sending domain the template's sender is on, e.g. mail.acme.com.",
  },
  template_id: { type: 'integer', description: 'Id of the transactional template.' },
};

const templateFields = {
  templateName: { type: 'string', description: 'Internal name of the template.' },
  subject: {
    type: 'string',
    description: 'Subject line; may hold Brevo placeholders such as {{params.NAME}}.',
  },
  htmlContent: {
    type: 'string',
    description: 'HTML body, at least 10 characters; may hold Brevo placeholders.',
  },
  replyTo: { type: 'string', description: 'Reply-to address.' },
  toField: {
    type: 'string',
    description: 'How the recipient is named in To, e.g. {{contact.FIRSTNAME}}.',
  },
  tag: { type: 'string', description: 'A tag to find the template by.' },
  isActive: {
    type: 'boolean',
    description: 'Whether the template can be used to send (Brevo default false).',
  },
};

export const brevoTools: readonly McpToolDeclaration[] = [
  tool(
    TOOL.listDomains,
    'List the sending domains of the mission, with their authentication status and env.',
    {},
  ),
  tool(
    TOOL.describeZones,
    "Return the sending domains of the mission, and say where the labels of their recipients are read: the mission's catalog (GET /mcp/catalog, or vaubaan__get_catalog) lists, for this account, the labels the mission holds with their rules in order, so the agent knows where an address not listed yet is placed. Answered by the gateway without calling Brevo.",
    {},
  ),
  tool(
    TOOL.sendEmail,
    "Send one transactional email, to at most 50 recipients. Each recipient of to, cc and bcc is a part on its `recipient` under the sending domain, decided on the label the account's rules put it in: one part per recipient; each must pass, and one no rule matches is Unsorted and receives nothing. The labels and their rules are in the mission's catalog (GET /mcp/catalog).",
    {
      ...sender,
      to: people('Recipients'),
      cc: people('Copy recipients'),
      bcc: people('Blind copy recipients'),
      replyTo: { ...person, description: 'Reply-to address.' },
      ...content,
      tags: { type: 'array', items: { type: 'string' }, description: 'Tags to find the email by.' },
    },
    ['sender', 'to', 'subject'],
  ),
  tool(
    TOOL.sendBatchEmail,
    "Send 1 to 100 versions of one email, each to its own recipients (at most 50 per version). Each recipient of every version is a part on its `recipient` under the sending domain, decided on the label the account's rules put it in: one part per recipient; each must pass. The call also needs send-batch on the sending domain. The labels and their rules are in the mission's catalog (GET /mcp/catalog).",
    {
      ...sender,
      ...content,
      versions: {
        type: 'array',
        description: 'The versions: { to, cc?, bcc?, subject?, htmlContent? } each.',
        items: {
          type: 'object',
          properties: {
            to: people('Recipients'),
            cc: people('Copy recipients'),
            bcc: people('Blind copy recipients'),
            subject: { type: 'string' },
            htmlContent: { type: 'string' },
          },
          required: ['to'],
        },
      },
    },
    ['sender', 'subject', 'versions'],
  ),
  tool(
    TOOL.getEmailEvents,
    'Read the delivery events of transactional emails (delivered, opened, bounced…).',
    {
      messageId: { type: 'string', description: 'The message id a send returned.' },
      email: { type: 'string', description: 'A recipient address.' },
      days: { type: 'integer', minimum: 1, maximum: 90, description: 'How many days back.' },
      limit: { type: 'integer', minimum: 1, maximum: 100 },
      offset: { type: 'integer', minimum: 0 },
    },
  ),
  tool(TOOL.listLists, 'List the contact lists of the mission.', {}),
  tool(
    TOOL.getListContacts,
    'List the contacts of a mission list: their addresses and attributes, personal data.',
    { ...listId, ...page },
    ['list_id'],
  ),
  tool(
    TOOL.createContact,
    'Create a contact, optionally in mission lists.',
    {
      email: { type: 'string', description: 'The contact address.' },
      attributes: {
        type: 'object',
        description:
          'Contact attributes by name (FIRSTNAME, LASTNAME…), strings, numbers or booleans.',
      },
      list_ids: {
        type: 'array',
        items: { type: 'integer' },
        description: 'Mission lists to add it to.',
      },
    },
    ['email'],
  ),
  tool(
    TOOL.addContactsToList,
    'Add existing contacts to a mission list, by address.',
    { ...listId, ...emails },
    ['list_id', 'emails'],
  ),
  tool(
    TOOL.removeContactsFromList,
    'Remove contacts from a mission list, by address; the contacts stay in the account.',
    { ...listId, ...emails },
    ['list_id', 'emails'],
  ),
  tool(TOOL.listCampaigns, 'List the email campaigns that target a list of the mission.', {
    status: {
      type: 'string',
      enum: ['draft', 'sent', 'queued', 'suspended', 'archive', 'inProcess'],
    },
    limit: { type: 'integer', minimum: 1, maximum: 100 },
    offset: { type: 'integer', minimum: 0 },
  }),
  tool(
    TOOL.getCampaign,
    'Read a campaign of a mission list: content, status and statistics.',
    { ...listId, campaign_id: { type: 'integer', description: 'Id of the campaign.' } },
    ['list_id', 'campaign_id'],
  ),
  tool(
    TOOL.createCampaign,
    'Draft an email campaign to one mission list. Nothing is sent.',
    {
      ...listId,
      name: { type: 'string', description: 'Internal name of the campaign.' },
      ...sender,
      subject: { type: 'string' },
      htmlContent: { type: 'string', description: 'HTML body, more than 10 characters.' },
      previewText: { type: 'string' },
      replyTo: { type: 'string', description: 'Reply-to address.' },
    },
    ['list_id', 'name', 'sender', 'subject', 'htmlContent'],
  ),
  tool(
    TOOL.sendCampaign,
    "Send a campaign now to every contact of its list. Cannot be recalled. Declined unless the campaign's sender is on sender_domain.",
    {
      ...listId,
      campaign_id: { type: 'integer', description: 'Id of the campaign.' },
      sender_domain: {
        type: 'string',
        description: "The mission's sending domain the campaign's sender address is on.",
      },
    },
    ['list_id', 'campaign_id', 'sender_domain'],
  ),
  tool(
    TOOL.listTemplates,
    'List the transactional email templates whose sender is on a sending domain of the mission.',
    {
      templateStatus: {
        type: 'boolean',
        description: 'True for active templates only, false for inactive ones only.',
      },
      limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Page size (1 to 50).' },
      offset: { type: 'integer', minimum: 0, description: 'How many to skip.' },
    },
  ),
  tool(
    TOOL.getTemplate,
    'Read a transactional template, its content included. Declined unless its sender is on the named mission domain.',
    { ...templateRef },
    ['domain', 'template_id'],
  ),
  tool(
    TOOL.createTemplate,
    'Create a transactional email template with a sender on a mission domain. Nothing is sent.',
    { ...sender, ...templateFields },
    ['sender', 'templateName', 'subject', 'htmlContent'],
  ),
  tool(
    TOOL.updateTemplate,
    'Change a transactional template whose sender is on the named mission domain; a new sender must be on a mission domain too. Nothing is sent, but every later send of the template uses the new content.',
    { ...templateRef, ...sender, ...templateFields },
    ['domain', 'template_id'],
  ),
];

/** What each tool does, in a few words a person reads at a glance. Never part of `tools/list`. */
export const brevoToolTitles: Readonly<Record<string, string>> = {
  [TOOL.listDomains]: 'List sending domains',
  [TOOL.describeZones]: 'Show where the domains sort recipients',
  [TOOL.sendEmail]: 'Send an email',
  [TOOL.sendBatchEmail]: 'Send a batch of emails',
  [TOOL.getEmailEvents]: 'Read email events',
  [TOOL.listLists]: 'List contact lists',
  [TOOL.getListContacts]: "Read a list's contacts",
  [TOOL.createContact]: 'Create a contact',
  [TOOL.addContactsToList]: 'Add contacts to a list',
  [TOOL.removeContactsFromList]: 'Remove contacts from a list',
  [TOOL.listCampaigns]: 'List campaigns',
  [TOOL.getCampaign]: 'Read a campaign',
  [TOOL.createCampaign]: 'Draft a campaign',
  [TOOL.sendCampaign]: 'Send a campaign',
  [TOOL.listTemplates]: 'List email templates',
  [TOOL.getTemplate]: 'Read an email template',
  [TOOL.createTemplate]: 'Create an email template',
  [TOOL.updateTemplate]: 'Change an email template',
};
