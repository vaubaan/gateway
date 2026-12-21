/**
 * The one reader of a `brevo` call, shared by `classify` and `execute`.
 *
 * Spec     : docs/spec/brevo.md §3.3, §4, §6, §7.
 * Handbook : docs/handbook/services/brevo.md.
 *
 * `readCall` turns `(tool, args, resources)` into the slices the call touches
 * and the request it sends ; `classify` keeps the slices, `execute` the
 * request, so what is executed is what was classified. Fields follow Brevo's
 * OpenAPI (`https://api.brevo.com/v3/swagger_definition_v3.yml`, read
 * 2026-12-01).
 *
 *   send_email          domain[<sender domain>].to-zone[<worst zone>].W
 *   send_batch_email    the same + domain[<d>].recipient-count[batch].W
 *   lists, contacts     list[<id>|*].R, list[<id>].member[*].R|W, contact.W
 *   campaigns           list[<id>].campaign[<c>|*].R, list[<id>].campaign.W,
 *                       list[<id>].campaign[<c>].send.W
 *   events              email[*].R ; domains, zones  domain[*].R
 *   templates           domain[<d>|*].template[<t>|*].R, domain[<d>].template.W,
 *                       domain[<d>].template[<t>].W
 */

import {
  ANY_IDENT,
  declaredArgumentsOf,
  undeclaredArgumentDenial,
  unknownResource,
  type Denial,
  type Resource,
  type UnknownResource,
  type Slice,
  type SliceSegment,
} from '@vaubaan/plugin-sdk';

import { SERVICE_ID, TOOL } from './identity.ts';
import { LIST_TYPE, SENDING_DOMAIN_TYPE } from './resource-types.ts';
import { brevoTools } from './tools.ts';
import {
  displayName,
  domainName,
  domainResources,
  listResources,
  parseAddress,
  worstZone,
  zoneConfigOf,
  type EmailAddress,
} from './zones.ts';

/** A request to Brevo, relative to `https://api.brevo.com/v3`. */
export interface BrevoRequest {
  readonly method: 'GET' | 'POST' | 'PUT';
  readonly path: string;
  readonly query?: Readonly<Record<string, string | number | undefined>>;
  readonly body?: Readonly<Record<string, unknown>>;
}

/**
 * What `execute` must do besides the request : answer locally, filter a list
 * to the mission, or check a campaign's lists before acting.
 */
export type BrevoAction =
  | { readonly kind: 'request'; readonly request: BrevoRequest }
  | { readonly kind: 'describe-zones' }
  | { readonly kind: 'list-domains' }
  | { readonly kind: 'list-lists' }
  | { readonly kind: 'list-campaigns'; readonly request: BrevoRequest }
  | {
      readonly kind: 'campaign';
      readonly listId: number;
      readonly campaignId: number;
      /** For a send: the mission domain the campaign's sender must be on. */
      readonly domain: string | null;
      readonly then: BrevoRequest | null;
    }
  | { readonly kind: 'list-templates'; readonly request: BrevoRequest }
  | {
      readonly kind: 'template';
      /** The mission domain the template's current sender must be on. */
      readonly domain: string;
      readonly templateId: number;
      readonly then: BrevoRequest | null;
    };

export interface BrevoCall {
  readonly slices: readonly Slice[];
  readonly action: BrevoAction;
  /** SDK 6: the sending domain a send, a batch or a campaign goes out from. */
  readonly sendingDomain?: string;
  /** SDK 6: the recipients' bare addresses, lower-cased, as the request sends them. */
  readonly recipients?: readonly string[];
}

export type Denied = Denial;

/** Most recipients of one email (`to` ∪ `cc` ∪ `bcc`) ; more is a batch or a campaign. */
export const MAX_RECIPIENTS = 50;

/** Most versions of a batch. */
export const MAX_VERSIONS = 100;

/** Most addresses added to or removed from a list at once (Brevo's own bound is 150). */
export const MAX_LIST_EMAILS = 150;

const ID = /^[1-9][0-9]{0,17}$/;

// ─────────────────────────────────────────────────────────────────────────────
// Arguments
// ─────────────────────────────────────────────────────────────────────────────

/** A refusal thrown while reading, with the unknown value it names, if any. */
class Refused extends Error {
  constructor(
    message: string,
    readonly unknown?: UnknownResource,
  ) {
    super(message);
  }
}

function refuse(message: string): never {
  throw new Refused(message);
}

/** The refusal of a value no resource of the account carries (`unknownResource`). */
function refuseUnknown(type: string, value: string): never {
  const { denied, unknown } = unknownResource(type, value);
  throw new Refused(denied, unknown);
}

/** A Brevo numeric id (list, campaign), as a number. */
function requiredId(args: Readonly<Record<string, unknown>>, name: string): number {
  const value = args[name];
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof text !== 'string' || !ID.test(text)) refuse(`${name}: expected a numeric Brevo id`);
  return Number(text);
}

function optionalText(
  args: Readonly<Record<string, unknown>>,
  name: string,
  max: number,
): string | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > max) {
    refuse(`${name}: expected a string of at most ${max} characters`);
  }
  return value;
}

function requiredText(args: Readonly<Record<string, unknown>>, name: string, max: number): string {
  const value = optionalText(args, name, max);
  if (value === undefined || value.trim() === '') refuse(`${name}: expected a non-empty string`);
  return value;
}

function optionalInteger(
  args: Readonly<Record<string, unknown>>,
  name: string,
  min: number,
  max: number,
): number | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    refuse(`${name}: expected an integer from ${min} to ${max}`);
  }
  return value;
}

/** A `{ email, name? }` : the address bare, the name without a header break. */
interface Person {
  readonly email: string;
  readonly name?: string;
}

function person(
  value: unknown,
  field: string,
): { readonly person: Person; readonly address: EmailAddress } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    refuse(`${field}: expected { email, name? }`);
  }
  const record = value as Readonly<Record<string, unknown>>;
  const extra = Object.keys(record).find((k) => k !== 'email' && k !== 'name');
  if (extra !== undefined) refuse(`${field}: '${extra}' is not accepted, only email and name`);
  const address = parseAddress(record.email);
  if (address === null) refuse(`${field}: malformed address '${String(record.email)}'`);
  if (record.name === undefined) return { person: { email: address.address }, address };
  const name = displayName(record.name);
  if (name === null) refuse(`${field}: malformed display name`);
  return { person: { email: address.address, name }, address };
}

function people(
  value: unknown,
  field: string,
  required: boolean,
): { readonly people: readonly Person[] | undefined; readonly addresses: readonly EmailAddress[] } {
  if (value === undefined) {
    if (required) refuse(`${field}: at least one recipient is required`);
    return { people: undefined, addresses: [] };
  }
  if (!Array.isArray(value) || (required && value.length === 0)) {
    refuse(`${field}: expected a list of { email, name? }`);
  }
  const read = value.map((item, i) => person(item, `${field}[${i}]`));
  return { people: read.map((r) => r.person), addresses: read.map((r) => r.address) };
}

/** The recipients of one email ; more than `MAX_RECIPIENTS` is refused. */
function recipientsOf(args: Readonly<Record<string, unknown>>) {
  const to = people(args.to, 'to', true);
  const cc = people(args.cc, 'cc', false);
  const bcc = people(args.bcc, 'bcc', false);
  const addresses = [...to.addresses, ...cc.addresses, ...bcc.addresses];
  if (addresses.length > MAX_RECIPIENTS) {
    refuse(
      `to, cc, bcc: ${addresses.length} recipients, at most ${MAX_RECIPIENTS} per email; use a batch or a campaign`,
    );
  }
  return { fields: { to: to.people, cc: cc.people, bcc: bcc.people }, addresses };
}

/**
 * The domain resource the sender's address is on (the account's known ones for `parts`, the
 * mission's for `execute`). A refusal names no domain of the account.
 */
function senderOf(
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): { readonly person: Person; readonly resource: Resource } {
  if (args.sender === undefined) refuse('sender: required');
  const { person: sender, address } = person(args.sender, 'sender');
  const resource = domainResources(resources).find((r) => r.ref === address.domain);
  if (resource === undefined) refuseUnknown(SENDING_DOMAIN_TYPE, address.domain);
  return { person: sender, resource };
}

/** The list `list_id` names, among those given; a refusal names no list of the account. */
function listOf(value: unknown, resources: readonly Resource[], name = 'list_id'): number {
  const id = requiredId({ [name]: value }, name);
  if (!listResources(resources).some((r) => r.ref === String(id))) {
    refuseUnknown(LIST_TYPE, String(id));
  }
  return id;
}

/** The sending domain `domain` names, among those given; a refusal names no other. */
function domainOf(value: unknown, resources: readonly Resource[], field = 'domain'): string {
  const ref = domainName(value);
  if (ref === null) refuse(`${field}: expected a domain name`);
  if (!domainResources(resources).some((r) => r.ref === ref)) {
    refuseUnknown(SENDING_DOMAIN_TYPE, ref);
  }
  return ref;
}

function optionalBoolean(
  args: Readonly<Record<string, unknown>>,
  name: string,
): boolean | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') refuse(`${name}: expected true or false`);
  return value;
}

/** Brevo's smallest template body. */
const MIN_TEMPLATE_HTML = 10;

/** The fields of a template a create or an update sends, sender apart. */
function templateFieldsOf(args: Readonly<Record<string, unknown>>, creating: boolean) {
  const html = creating
    ? requiredText(args, 'htmlContent', 1_000_000)
    : optionalText(args, 'htmlContent', 1_000_000);
  if (html !== undefined && html.length < MIN_TEMPLATE_HTML) {
    refuse(`htmlContent: Brevo requires at least ${MIN_TEMPLATE_HTML} characters`);
  }
  const replyTo = args.replyTo === undefined ? undefined : parseAddress(args.replyTo)?.address;
  if (args.replyTo !== undefined && replyTo === undefined) refuse('replyTo: malformed address');
  return {
    templateName: creating
      ? requiredText(args, 'templateName', 255)
      : optionalText(args, 'templateName', 255),
    subject: creating ? requiredText(args, 'subject', 998) : optionalText(args, 'subject', 998),
    htmlContent: html,
    replyTo,
    toField: optionalText(args, 'toField', 255),
    tag: optionalText(args, 'tag', 255),
    isActive: optionalBoolean(args, 'isActive'),
  };
}

function emailList(args: Readonly<Record<string, unknown>>): readonly string[] {
  const value = args.emails;
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_LIST_EMAILS) {
    refuse(`emails: expected 1 to ${MAX_LIST_EMAILS} addresses`);
  }
  return value.map(
    (item, i) => parseAddress(item)?.address ?? refuse(`emails[${i}]: malformed address`),
  );
}

/** Contact attributes : a flat object of strings, numbers or booleans under upper-case names. */
function attributesOf(
  args: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> | undefined {
  const value = args.attributes;
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    refuse('attributes: expected an object');
  }
  for (const [key, inner] of Object.entries(value)) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key)) refuse(`attributes: malformed name '${key}'`);
    if (!['string', 'number', 'boolean'].includes(typeof inner)) {
      refuse(`attributes.${key}: expected a string, a number or a boolean`);
    }
  }
  return value as Readonly<Record<string, unknown>>;
}

function defined(fields: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
}

// ─────────────────────────────────────────────────────────────────────────────
// Slices
// ─────────────────────────────────────────────────────────────────────────────

const name = (value: string): SliceSegment => ({ kind: 'name', value });
const ident = (value: string): SliceSegment => ({ kind: 'ident', value });

function slice(action: 'R' | 'W', path: readonly SliceSegment[]): Slice {
  return { service: SERVICE_ID, path: [...path], action };
}

// ─────────────────────────────────────────────────────────────────────────────
// The reader
// ─────────────────────────────────────────────────────────────────────────────

const DECLARED = declaredArgumentsOf(brevoTools);

export function readCall(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): BrevoCall | Denied {
  if (!DECLARED.has(tool)) return { denied: `unknown tool '${tool}'` };
  const undeclared = undeclaredArgumentDenial(DECLARED, tool, args);
  if (undeclared !== null) return { denied: undeclared };
  try {
    return readTool(tool, args, resources);
  } catch (error) {
    if (error instanceof Refused) {
      return error.unknown === undefined
        ? { denied: error.message }
        : { denied: error.message, unknown: error.unknown };
    }
    throw error;
  }
}

function readTool(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): BrevoCall {
  switch (tool) {
    // The listings answer the mission's items only: one root leaf each (SDK 5.0), never a
    // read of each item, which a pattern could not tell from a named one.
    case TOOL.listDomains:
      return {
        slices: [slice('R', [name('domains')])],
        action: { kind: 'list-domains' },
      };
    case TOOL.describeZones:
      return {
        slices: [slice('R', [name('domains')])],
        action: { kind: 'describe-zones' },
      };

    case TOOL.sendEmail: {
      const sender = senderOf(args, resources);
      const { fields, addresses } = recipientsOf(args);
      const zone = worstZone(addresses, zoneConfigOf(sender.resource));
      const replyTo =
        args.replyTo === undefined ? undefined : person(args.replyTo, 'replyTo').person;
      const html = optionalText(args, 'htmlContent', 1_000_000);
      const text = optionalText(args, 'textContent', 1_000_000);
      if (html === undefined && text === undefined)
        refuse('htmlContent or textContent: a body is required');
      return {
        slices: [
          slice('W', [name('domain'), ident(sender.resource.ref), name('to-zone'), ident(zone)]),
        ],
        sendingDomain: sender.resource.ref,
        recipients: addresses.map((a) => a.address),
        action: {
          kind: 'request',
          request: {
            method: 'POST',
            path: '/smtp/email',
            body: defined({
              sender: sender.person,
              ...fields,
              replyTo,
              subject: requiredText(args, 'subject', 998),
              htmlContent: html,
              textContent: text,
              tags: tagsOf(args),
            }),
          },
        },
      };
    }

    case TOOL.sendBatchEmail: {
      const sender = senderOf(args, resources);
      const raw = args.versions;
      if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_VERSIONS) {
        refuse(`versions: expected 1 to ${MAX_VERSIONS} versions`);
      }
      const all: EmailAddress[] = [];
      const versions = raw.map((version, i) => {
        if (typeof version !== 'object' || version === null || Array.isArray(version)) {
          refuse(`versions[${i}]: expected an object`);
        }
        const v = version as Readonly<Record<string, unknown>>;
        const extra = Object.keys(v).find(
          (k) => !['to', 'cc', 'bcc', 'subject', 'htmlContent'].includes(k),
        );
        if (extra !== undefined) refuse(`versions[${i}]: '${extra}' is not accepted`);
        const { fields, addresses } = recipientsOf(v);
        all.push(...addresses);
        return defined({
          ...fields,
          subject: optionalText(v, 'subject', 998),
          htmlContent: optionalText(v, 'htmlContent', 1_000_000),
        });
      });
      const html = optionalText(args, 'htmlContent', 1_000_000);
      const text = optionalText(args, 'textContent', 1_000_000);
      if (html === undefined && text === undefined)
        refuse('htmlContent or textContent: a body is required');
      const root = [name('domain'), ident(sender.resource.ref)];
      return {
        slices: [
          slice('W', [
            ...root,
            name('to-zone'),
            ident(worstZone(all, zoneConfigOf(sender.resource))),
          ]),
          slice('W', [...root, name('recipient-count'), ident('batch')]),
        ],
        sendingDomain: sender.resource.ref,
        recipients: all.map((a) => a.address),
        action: {
          kind: 'request',
          request: {
            method: 'POST',
            path: '/smtp/email',
            body: defined({
              sender: sender.person,
              subject: requiredText(args, 'subject', 998),
              htmlContent: html,
              textContent: text,
              messageVersions: versions,
            }),
          },
        },
      };
    }

    case TOOL.getEmailEvents: {
      const email = args.email === undefined ? undefined : parseAddress(args.email)?.address;
      if (args.email !== undefined && email === undefined) refuse('email: malformed address');
      const messageId = optionalText(args, 'messageId', 256);
      return {
        slices: [slice('R', [name('email'), ANY_IDENT])],
        action: {
          kind: 'request',
          request: {
            method: 'GET',
            path: '/smtp/statistics/events',
            query: {
              messageId,
              email,
              days: optionalInteger(args, 'days', 1, 90),
              limit: optionalInteger(args, 'limit', 1, 100) ?? 50,
              offset: optionalInteger(args, 'offset', 0, 1_000_000),
            },
          },
        },
      };
    }

    case TOOL.listLists:
      return { slices: [slice('R', [name('lists')])], action: { kind: 'list-lists' } };

    case TOOL.getListContacts: {
      const list = listOf(args.list_id, resources);
      return {
        slices: [slice('R', [name('list'), ident(String(list)), name('member'), ANY_IDENT])],
        action: {
          kind: 'request',
          request: {
            method: 'GET',
            path: `/contacts/lists/${list}/contacts`,
            query: {
              limit: optionalInteger(args, 'limit', 1, 50),
              offset: optionalInteger(args, 'offset', 0, 1_000_000),
            },
          },
        },
      };
    }

    case TOOL.createContact: {
      const address = parseAddress(args.email);
      if (address === null) refuse('email: malformed address');
      const lists = args.list_ids === undefined ? [] : args.list_ids;
      if (!Array.isArray(lists) || lists.length > 20)
        refuse('list_ids: expected at most 20 list ids');
      const ids = lists.map((id, i) => listOf(id, resources, `list_ids[${i}]`));
      return {
        slices: [
          slice('W', [name('contact')]),
          ...ids.map((id) =>
            slice('W', [name('list'), ident(String(id)), name('member'), ANY_IDENT]),
          ),
        ],
        action: {
          kind: 'request',
          request: {
            method: 'POST',
            path: '/contacts',
            body: defined({
              email: address.address,
              attributes: attributesOf(args),
              listIds: ids.length === 0 ? undefined : ids,
            }),
          },
        },
      };
    }

    case TOOL.addContactsToList:
    case TOOL.removeContactsFromList: {
      const list = listOf(args.list_id, resources);
      const verb = tool === TOOL.addContactsToList ? 'add' : 'remove';
      return {
        slices: [slice('W', [name('list'), ident(String(list)), name('member'), ANY_IDENT])],
        action: {
          kind: 'request',
          request: {
            method: 'POST',
            path: `/contacts/lists/${list}/contacts/${verb}`,
            body: { emails: emailList(args) },
          },
        },
      };
    }

    case TOOL.listCampaigns: {
      const status = optionalText(args, 'status', 16);
      if (status !== undefined && !/^[A-Za-z]{1,16}$/.test(status))
        refuse('status: expected a single word');
      return {
        slices: [slice('R', [name('campaigns')])],
        action: {
          kind: 'list-campaigns',
          request: {
            method: 'GET',
            path: '/emailCampaigns',
            query: {
              type: 'classic',
              status,
              limit: optionalInteger(args, 'limit', 1, 100),
              offset: optionalInteger(args, 'offset', 0, 1_000_000),
              excludeHtmlContent: 'true',
            },
          },
        },
      };
    }

    case TOOL.getCampaign:
    case TOOL.sendCampaign: {
      const list = listOf(args.list_id, resources);
      const campaign = requiredId(args, 'campaign_id');
      const path = [name('list'), ident(String(list)), name('campaign'), ident(String(campaign))];
      const send = tool === TOOL.sendCampaign;
      // A send names the domain the campaign goes out from; `execute` checks it on the campaign.
      const domain = send ? domainOf(args.sender_domain, resources, 'sender_domain') : null;
      return {
        slices: [slice(send ? 'W' : 'R', send ? [...path, name('send')] : path)],
        ...(domain === null ? {} : { sendingDomain: domain }),
        action: {
          kind: 'campaign',
          listId: list,
          campaignId: campaign,
          domain,
          then: send ? { method: 'POST', path: `/emailCampaigns/${campaign}/sendNow` } : null,
        },
      };
    }

    case TOOL.createCampaign: {
      const list = listOf(args.list_id, resources);
      const sender = senderOf(args, resources);
      const html = requiredText(args, 'htmlContent', 1_000_000);
      if (html.length <= 10) refuse('htmlContent: Brevo requires more than 10 characters');
      const replyTo = args.replyTo === undefined ? undefined : parseAddress(args.replyTo)?.address;
      if (args.replyTo !== undefined && replyTo === undefined) refuse('replyTo: malformed address');
      return {
        slices: [slice('W', [name('list'), ident(String(list)), name('campaign')])],
        sendingDomain: sender.resource.ref,
        action: {
          kind: 'request',
          request: {
            method: 'POST',
            path: '/emailCampaigns',
            body: defined({
              name: requiredText(args, 'name', 255),
              sender: sender.person,
              subject: requiredText(args, 'subject', 998),
              htmlContent: html,
              previewText: optionalText(args, 'previewText', 255),
              replyTo,
              recipients: { listIds: [list] },
            }),
          },
        },
      };
    }

    case TOOL.listTemplates:
      return {
        slices: [slice('R', [name('templates')])],
        action: {
          kind: 'list-templates',
          request: {
            method: 'GET',
            path: '/smtp/templates',
            query: {
              templateStatus:
                optionalBoolean(args, 'templateStatus') === undefined
                  ? undefined
                  : String(args.templateStatus),
              limit: optionalInteger(args, 'limit', 1, 50) ?? 50,
              offset: optionalInteger(args, 'offset', 0, 1_000_000),
            },
          },
        },
      };

    case TOOL.getTemplate: {
      const domain = domainOf(args.domain, resources);
      const id = requiredId(args, 'template_id');
      return {
        slices: [slice('R', [name('domain'), ident(domain), name('template'), ident(String(id))])],
        action: { kind: 'template', domain, templateId: id, then: null },
      };
    }

    case TOOL.createTemplate: {
      const sender = senderOf(args, resources);
      return {
        slices: [slice('W', [name('domain'), ident(sender.resource.ref), name('template')])],
        action: {
          kind: 'request',
          request: {
            method: 'POST',
            path: '/smtp/templates',
            body: defined({ sender: sender.person, ...templateFieldsOf(args, true) }),
          },
        },
      };
    }

    case TOOL.updateTemplate: {
      const domain = domainOf(args.domain, resources);
      const id = requiredId(args, 'template_id');
      const sender = args.sender === undefined ? undefined : senderOf(args, resources);
      const fields = defined({ sender: sender?.person, ...templateFieldsOf(args, false) });
      if (Object.keys(fields).length === 0) refuse('nothing to change: name a field to update');
      const written = (d: string) =>
        slice('W', [name('domain'), ident(d), name('template'), ident(String(id))]);
      const moved = sender !== undefined && sender.resource.ref !== domain;
      return {
        // A template moved to another mission domain is written on both.
        slices: moved ? [written(domain), written(sender.resource.ref)] : [written(domain)],
        action: {
          kind: 'template',
          domain,
          templateId: id,
          then: { method: 'PUT', path: `/smtp/templates/${id}`, body: fields },
        },
      };
    }

    default:
      return refuse(`unknown tool '${tool}'`);
  }
}

function tagsOf(args: Readonly<Record<string, unknown>>): readonly string[] | undefined {
  const value = args.tags;
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    value.length > 10 ||
    !value.every((t) => typeof t === 'string' && t.length <= 64)
  ) {
    refuse('tags: expected at most 10 strings of 64 characters');
  }
  return value as string[];
}
