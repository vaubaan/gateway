/**
 * Identity of the `brevo` service — the one place its ids are written.
 *
 * The plugin id, the data-model service, the tool names, the resources
 * `discoverResources` returns and the credential field are derived from this
 * module. `service:` and the ids of `risk-catalog.yaml`, and the package name
 * in `package.json`, are the other places the id is written.
 */

import { toolPrefixFor } from '@vaubaan/plugin-sdk';

/** The service id. */
export const SERVICE_ID = 'brevo';

/** Name of the secret field of the `api-key` credential. */
export const API_KEY_FIELD = 'api_key';

/** Brevo's API v3 (its OpenAPI `servers`, read 2026-12-01). */
export const BREVO_API_BASE = 'https://api.brevo.com/v3';

const prefix = toolPrefixFor(SERVICE_ID);

/** The MCP tool names, `brevo__<verb>_<noun>`. Declared in `tools.ts`, read in `call.ts`. */
export const TOOL = {
  listDomains: `${prefix}list_domains`,
  describeZones: `${prefix}describe_zones`,
  sendEmail: `${prefix}send_email`,
  sendBatchEmail: `${prefix}send_batch_email`,
  getEmailEvents: `${prefix}get_email_events`,
  listLists: `${prefix}list_lists`,
  getListContacts: `${prefix}get_list_contacts`,
  createContact: `${prefix}create_contact`,
  addContactsToList: `${prefix}add_contacts_to_list`,
  removeContactsFromList: `${prefix}remove_contacts_from_list`,
  listCampaigns: `${prefix}list_campaigns`,
  getCampaign: `${prefix}get_campaign`,
  createCampaign: `${prefix}create_campaign`,
  sendCampaign: `${prefix}send_campaign`,
  listTemplates: `${prefix}list_templates`,
  getTemplate: `${prefix}get_template`,
  createTemplate: `${prefix}create_template`,
  updateTemplate: `${prefix}update_template`,
} as const;
