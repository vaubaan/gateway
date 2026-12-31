/**
 * Upstream calls of the `brevo` service.
 *
 * Spec     : docs/spec/brevo.md §7 ; docs/spec/vaubaan-gateway.md §2.4.
 * Handbook : docs/handbook/services/brevo.md.
 *
 * Every request goes through the SDK's `httpJson` to Brevo's API v3 with the
 * key in the `api-key` header. The request comes from `readCall`, which
 * `parts` ran on the same arguments. Lists of domains, lists and campaigns
 * are filtered to the mission ; a campaign is read before it is sent, and
 * declined unless it targets exactly the named list ; a template is read
 * before it is answered or changed, and declined unless its sender is on the
 * named mission domain.
 */

import {
  ACCOUNT_ROOT_REF,
  UpstreamProtocolError,
  anyJson,
  expectCredentialKind,
  httpJson,
  isList,
  isRecord,
  jsonResult,
  refusalResult,
  type AccountContext,
  type DiscoveredResources,
  type ExecuteContext,
  type Guard,
  type McpToolResult,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { readCall, type BrevoRequest } from './call.ts';
import { API_KEY_FIELD, BREVO_API_BASE, SERVICE_ID } from './identity.ts';
import { ACCOUNT_TYPE, LIST_TYPE, SENDING_DOMAIN_TYPE } from './resource-types.ts';
import { domainName, domainResources, listResources, parseAddress } from './zones.ts';

/** At most this many contact lists are read at discovery (Brevo pages by 50). */
export const MAX_DISCOVERED_LISTS = 500;

export async function executeBrevo(
  ctx: ExecuteContext,
  tool: string,
  args: Readonly<Record<string, unknown>>,
): Promise<McpToolResult> {
  const call = readCall(tool, args, ctx.resources);
  if ('denied' in call) return refusalResult(call.denied);
  const action = call.action;
  switch (action.kind) {
    case 'request':
      return jsonResult((await send(ctx, action.request)) ?? { done: true });

    case 'describe-zones':
      return jsonResult(describeZones(ctx.resources));

    case 'list-domains': {
      const answer = await request(ctx, 'GET', '/senders/domains', isRecord);
      const mission = new Map(domainResources(ctx.resources).map((r) => [r.ref, r]));
      const domains = (isList(answer.domains) ? answer.domains : []).flatMap((d) => {
        if (!isRecord(d)) return [];
        const ref = domainName(d.domain_name);
        const resource = ref === null ? undefined : mission.get(ref);
        return resource === undefined ? [] : [d];
      });
      return jsonResult({ domains });
    }

    case 'list-lists': {
      const mission = new Set(listResources(ctx.resources).map((r) => r.ref));
      const lists = (await allLists(ctx)).lists.filter((l) => mission.has(String(l.id)));
      return jsonResult({ lists });
    }

    case 'list-campaigns': {
      const mission = new Set(listResources(ctx.resources).map((r) => Number(r.ref)));
      const answer = await send(ctx, action.request);
      const campaigns = (
        isRecord(answer) && isList(answer.campaigns) ? answer.campaigns : []
      ).filter((c) => targetedList(c) !== null && mission.has(targetedList(c)!));
      return jsonResult({ campaigns });
    }

    case 'campaign': {
      const campaign = await request(ctx, 'GET', `/emailCampaigns/${action.campaignId}`, isRecord);
      if (targetedList(campaign) !== action.listId) {
        return refusalResult(
          `campaign ${action.campaignId} does not target list ${action.listId} alone: it is not acted on`,
        );
      }
      if (action.domain !== null && campaignSenderDomain(campaign) !== action.domain) {
        return refusalResult(
          `campaign ${action.campaignId} does not send from ${action.domain}: it is not acted on`,
        );
      }
      if (action.then === null) return jsonResult(campaign);
      await send(ctx, action.then);
      return jsonResult({ sent: action.campaignId, list: action.listId });
    }

    case 'list-templates': {
      const mission = new Set(domainResources(ctx.resources).map((r) => r.ref));
      const answer = await send(ctx, action.request);
      // Brevo's `count` counts every template of the account : not answered.
      const templates = (
        isRecord(answer) && isList(answer.templates) ? answer.templates : []
      ).filter((t) => {
        const domain = senderDomain(t);
        return domain !== null && mission.has(domain);
      });
      return jsonResult({ templates });
    }

    case 'template': {
      const template = await request(ctx, 'GET', `/smtp/templates/${action.templateId}`, isRecord);
      if (senderDomain(template) !== action.domain) {
        return refusalResult(
          `template ${action.templateId} does not send from ${action.domain}: it is not acted on`,
        );
      }
      if (action.then === null) return jsonResult(template);
      await send(ctx, action.then);
      return jsonResult({ updated: action.templateId, domain: action.domain });
    }
  }
}

/** The domain of a campaign's sender address, or `null` when it names none. */
export function campaignSenderDomain(campaign: unknown): string | null {
  return senderDomain(campaign);
}

/** The domain of a template's sender address, or `null` when it names none. */
export function senderDomain(template: unknown): string | null {
  if (!isRecord(template) || !isRecord(template.sender)) return null;
  return parseAddress(template.sender.email)?.domain ?? null;
}

/**
 * The one list a campaign targets, or `null` when it targets none, several,
 * or any segment : only a campaign on exactly one list is acted on (spec §7).
 */
export function targetedList(campaign: unknown): number | null {
  if (!isRecord(campaign) || !isRecord(campaign.recipients)) return null;
  const { lists, segments } = campaign.recipients;
  if (isList(segments) && segments.length > 0) return null;
  if (!isList(lists) || lists.length !== 1 || typeof lists[0] !== 'number') return null;
  return lists[0];
}

/**
 * Where an agent reads who a recipient is sorted to: the mission's catalog. SDK 6 sorts the
 * recipients of each sending domain by the user's labels and rules, which the catalog shows; the
 * 5.x zone lists still on the domains decide nothing, so `describe_zones` never answers them.
 */
export const RECIPIENT_LABELS_IN_THE_CATALOG =
  "The labels of the people each sending domain writes to, with their rules, are in the mission's catalog: GET /mcp/catalog with the mission's key (or the tool vaubaan__get_mission_catalog), under the account of this call, resource type `recipient`. An address the catalog does not list yet is placed by the first of those rules that matches it; a rule shown only by its rank above that one belongs to a label outside the mission, so where the address goes is then not certain.";

/**
 * What `describe_zones` answers without calling Brevo: the mission's sending domains by ref,
 * and where the labels of their recipients are read.
 */
export function describeZones(resources: readonly Resource[]) {
  return {
    domains: domainResources(resources).map((r) => ({ domain: r.ref })),
    labels_of_people: RECIPIENT_LABELS_IN_THE_CATALOG,
  };
}

/**
 * One resource per sending domain (zone lists empty until the owner fills
 * them) and one per contact list. When the list ceiling stops on a full page,
 * the list is flagged as cut (`truncated`), so no list past it is taken for gone.
 */
export async function discoverBrevoResources(
  ctx: AccountContext,
): Promise<readonly Resource[] | DiscoveredResources> {
  const answer = await request(ctx, 'GET', '/senders/domains', isRecord);
  const domains: Resource[] = (isList(answer.domains) ? answer.domains : []).flatMap((d) => {
    if (!isRecord(d)) return [];
    const ref = domainName(d.domain_name);
    if (ref === null) return [];
    return [
      {
        service: SERVICE_ID,
        ref,
        type: SENDING_DOMAIN_TYPE,
        parent: ACCOUNT_ROOT_REF,
        displayName: ref,
        level: 'domain',
        metadata: {
          kind: 'domain',
          internal_domains: [],
          allowlist_domains: [],
          allowlist_addresses: [],
        },
      },
    ];
  });
  const { lists: found, cut } = await allLists(ctx);
  const lists: Resource[] = found.map((l) => ({
    service: SERVICE_ID,
    ref: String(l.id),
    type: LIST_TYPE,
    parent: ACCOUNT_ROOT_REF,
    displayName: l.name,
    level: 'list',
    metadata: { kind: 'list' },
  }));
  // SDK 6: the root first (Brevo names no account id in what discovery reads), then the
  // sending domains and lists under it.
  const root: Resource = {
    service: SERVICE_ID,
    ref: ACCOUNT_ROOT_REF,
    type: ACCOUNT_TYPE,
    displayName: 'Brevo account',
  };
  const resources = [root, ...domains, ...lists];
  return cut ? { resources, truncated: true } : resources;
}

interface ListDto {
  readonly id: number;
  readonly name: string;
}

/** The contact lists up to the ceiling ; `cut` when its last page was full (Brevo may have more). */
async function allLists(
  ctx: AccountContext,
): Promise<{ readonly lists: readonly ListDto[]; readonly cut: boolean }> {
  const out: ListDto[] = [];
  let full = false;
  for (let offset = 0; offset < MAX_DISCOVERED_LISTS; offset += 50) {
    const page = await request(ctx, 'GET', `/contacts/lists?limit=50&offset=${offset}`, isRecord);
    const lists = isList(page.lists) ? page.lists : [];
    for (const l of lists) {
      if (!isRecord(l) || typeof l.id !== 'number' || !Number.isSafeInteger(l.id) || l.id < 1) {
        throw new UpstreamProtocolError(`${SERVICE_ID}: a contact list carries no numeric id`);
      }
      out.push({ id: l.id, name: typeof l.name === 'string' ? l.name : String(l.id) });
    }
    full = lists.length >= 50;
    if (!full) break;
  }
  return { lists: out, cut: full };
}

function send(ctx: AccountContext, req: BrevoRequest): Promise<unknown> {
  const query = req.query
    ? Object.entries(req.query)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&')
    : '';
  return request(ctx, req.method, `${req.path}${query ? `?${query}` : ''}`, anyJson, req.body);
}

/** One call to Brevo with the account's key ; a failure is thrown, typed (`httpJson`). */
export async function request<T>(
  ctx: AccountContext,
  method: string,
  path: string,
  guard: Guard<T>,
  body?: unknown,
): Promise<T> {
  const secret = expectCredentialKind(SERVICE_ID, ctx.credential, 'api-key');
  const key = secret.fields[API_KEY_FIELD];
  if (!key) throw new Error(`${SERVICE_ID}: the credential has no '${API_KEY_FIELD}' field`);
  return httpJson(
    ctx,
    {
      url: `${BREVO_API_BASE}${path}`,
      method,
      headers: { 'api-key': key, accept: 'application/json' },
      ...(body !== undefined ? { body } : {}),
      what: `Brevo ${method} ${path.split('?')[0]}`,
    },
    guard,
  );
}
