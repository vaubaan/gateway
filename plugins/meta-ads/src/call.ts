/**
 * The one reader of a `meta-ads` call, shared by `parts` and `execute`.
 *
 * Spec     : docs/spec/meta-ads.md §3.3, §4, §6, §7.
 * Handbook : docs/handbook/services/meta-ads.md.
 *
 * `readCall` turns `(tool, args, resources)` into the slices the call touches
 * and what `execute` sends : the request, and the object whose ad account
 * must be checked first. Budgets and bids are checked here against the
 * owner's ceiling, so an amount above it is never split.
 *
 *   reads       meta-ads.account[<a>].(campaign|adset|ad|pixel|video)[<id>|*].R, …insights.R
 *   audiences   meta-ads.account[<a>].audience[*].R ; create and add: `audiences.ts`
 *   the lists   meta-ads.(ad-accounts|pages|instagram-accounts)-list.R (root : names no ad account)
 *   pause       meta-ads.account[<a>].<level>[<id>].pause.W
 *   activate    meta-ads.account[<a>].<level>[<id>].activate.W
 *   launch      meta-ads.account[<a>].campaign[<id>].launch.W
 *   budget      meta-ads.account[<a>].(campaign|adset)[<id>].budget.W
 *   bid         meta-ads.account[<a>].adset[<id>].bid.W
 *   create      meta-ads.account[<a>].(campaign|adset|creative|ad).W
 *   import      meta-ads.account[<a>].(image|video).W
 *
 * A creative also names its Page, and its Instagram account when it has one: each must be a
 * resource given (`identities`), refused otherwise as one that does not exist.
 */

import {
  ANY_IDENT,
  declaredArgumentsOf,
  type Denial,
  undeclaredArgumentDenial,
  unknownResource,
  type Resource,
  type Slice,
} from '@vaubaan/plugin-sdk';

import {
  ID,
  IMAGE_MAX_BYTES,
  Refused,
  TIME,
  hashOf,
  httpsOf,
  idOf,
  ident,
  idsOf,
  isDomain,
  listOf,
  name,
  oneOf,
  pageOf,
  refuse,
  slice,
  textOf,
  withinCeiling,
} from './call-args.ts';
import { isAudienceTool, readAudienceTool } from './audiences.ts';
import { SERVICE_ID, TOOL } from './identity.ts';
import { AD_ACCOUNT_TYPE, INSTAGRAM_TYPE, PAGE_TYPE } from './resource-types.ts';
import { CEILINGS } from './money.ts';
import { META_ADS_ENUMS, ROOT_TOOLS, metaAdsTools } from './tools.ts';

/** A request to the Graph API, relative to `https://graph.facebook.com/<version>`. */
export interface GraphRequest {
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly query?: Readonly<Record<string, string | number | undefined>>;
  /** Sent as form fields, as the Marketing API takes them. */
  readonly form?: Readonly<Record<string, string>>;
}

/** What the gateway answers from the mission's resources, for a tool on the business. */
export type RootAnswer = 'ad-accounts' | 'pages' | 'instagram-accounts';

/** Objects of the ad account a call names, checked against its own lists before anything. */
export interface Listed {
  readonly pixels?: readonly string[];
  readonly images?: readonly string[];
  readonly videos?: readonly string[];
}

/** A Page or an Instagram account a creative speaks in the name of: a resource given. */
export interface Identity {
  readonly type: typeof PAGE_TYPE | typeof INSTAGRAM_TYPE;
  readonly ref: string;
}

/** A call `execute` carries out in several requests, not one. */
export type Special =
  | { readonly kind: 'launch'; readonly campaign: string }
  | { readonly kind: 'video'; readonly video: string };

export interface MetaAdsCall {
  /** The mission ad account (`null` for a tool on the business, which names none). */
  readonly account: string | null;
  readonly slices: readonly Slice[];
  /** Objects to read first : the call is declined unless each belongs to `account`. */
  readonly owned: readonly string[];
  readonly listed?: Listed;
  readonly identities: readonly Identity[];
  /** Set for a tool on the business: what the gateway answers, `request` being `null`. */
  readonly answer?: RootAnswer;
  readonly special?: Special;
  /** `null` : answered from the mission's resources, or carried out as `special`. */
  readonly request: GraphRequest | null;
}

export type Denied = Denial;

export { IMAGE_MAX_BYTES } from './call-args.ts';

const LEVELS = ['campaign', 'adset', 'ad'] as const;
type Level = (typeof LEVELS)[number];

const OBJECTIVES = [
  'OUTCOME_AWARENESS',
  'OUTCOME_TRAFFIC',
  'OUTCOME_ENGAGEMENT',
  'OUTCOME_LEADS',
  'OUTCOME_APP_PROMOTION',
  'OUTCOME_SALES',
] as const;

const SPECIAL_CATEGORIES = [
  'CREDIT',
  'EMPLOYMENT',
  'HOUSING',
  'ISSUES_ELECTIONS_POLITICS',
  'ONLINE_GAMBLING_AND_GAMING',
  'FINANCIAL_PRODUCTS_SERVICES',
] as const;

const DATE_PRESETS = [
  'today',
  'yesterday',
  'last_7d',
  'last_14d',
  'last_30d',
  'this_month',
  'last_month',
  'maximum',
] as const;

/** What a list returns of each object. */
const FIELDS: Readonly<Record<Level, string>> = {
  campaign: 'id,name,status,effective_status,objective,daily_budget,lifetime_budget,account_id',
  adset:
    'id,name,status,effective_status,campaign_id,daily_budget,lifetime_budget,bid_amount,bid_strategy,account_id',
  ad: 'id,name,status,effective_status,adset_id,campaign_id,creative{id},account_id',
};

const INSIGHT_FIELDS =
  'account_currency,spend,impressions,reach,clicks,ctr,cpc,cpm,actions,date_start,date_stop';

/** Where a refused call finds the ad accounts it may name (`list_ad_accounts` keeps to the mission). */
const PICK_AD_ACCOUNT = `${TOOL.listAdAccounts} lists the ones you can name.`;

/**
 * The ad account a call names : `args.ad_account`, a numeric id (`act_` optional) AND one of
 * the ad accounts given (the account's known ones for `parts`, the mission's for `execute`).
 * Anything else is refused, never substituted, and an absent ad account is never deduced,
 * even when one alone is given. A refusal names no ad account and counts none: those `parts`
 * reads may lie outside the mission.
 */
export function resolveAccount(
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): { readonly resource: Resource } | Denied {
  if (args.ad_account === undefined) {
    return {
      denied: `ad_account: argument missing; name one with ad_account. ${PICK_AD_ACCOUNT}`,
    };
  }
  const raw =
    typeof args.ad_account === 'string' ? args.ad_account.replace(/^act_/, '') : args.ad_account;
  const value = typeof raw === 'number' && Number.isSafeInteger(raw) ? String(raw) : raw;
  if (typeof value !== 'string' || !ID.test(value))
    return { denied: 'ad_account: expected the numeric id of an ad account' };
  // An ad account, never the business (SDK 6 root); a resource with no type is one (SDK 5).
  const found = resources.find(
    (r) => r.service === SERVICE_ID && (r.type ?? 'account') === 'account' && r.ref === value,
  );
  return found ? { resource: found } : unknownResource(AD_ACCOUNT_TYPE, String(args.ad_account));
}

// ─────────────────────────────────────────────────────────────────────────────

const DECLARED = declaredArgumentsOf(metaAdsTools);

export function readCall(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): MetaAdsCall | Denied {
  if (!DECLARED.has(tool)) return { denied: `unknown tool '${tool}'` };
  const undeclared = undeclaredArgumentDenial(DECLARED, tool, args);
  if (undeclared !== null) return { denied: undeclared };
  // The business's ad accounts, Pages and Instagram accounts this mission holds, answered from
  // the mission : a root leaf naming no ad account, so the root decides it (ADR
  // a-plugin-declares-its-resource-tree-from-root).
  if (ROOT_TOOLS.includes(tool)) {
    const answer: RootAnswer =
      tool === TOOL.listPages
        ? 'pages'
        : tool === TOOL.listInstagramAccounts
          ? 'instagram-accounts'
          : 'ad-accounts';
    return {
      account: null,
      slices: [{ service: SERVICE_ID, path: [name(`${answer}-list`)], action: 'R' }],
      owned: [],
      identities: [],
      answer,
      request: null,
    };
  }
  const resolved = resolveAccount(args, resources);
  if ('denied' in resolved) return resolved;
  try {
    const draft = isAudienceTool(tool)
      ? readAudienceTool(tool, args, resolved.resource)
      : readTool(tool, args, resolved.resource, resources);
    return { owned: [], identities: [], ...draft };
  } catch (error) {
    if (error instanceof Refused) return error.denial;
    throw error;
  }
}

/** What `readTool` gives; `readCall` fills what a tool leaves out. */
type Draft = Omit<MetaAdsCall, 'owned' | 'identities'> &
  Partial<Pick<MetaAdsCall, 'owned' | 'identities'>>;

/**
 * A Page or an Instagram account a creative names: one of the resources given, refused
 * otherwise in the words of one that does not exist (`unknownResource`, P852 option B).
 */
function identityOf(
  args: Readonly<Record<string, unknown>>,
  argument: string,
  type: Identity['type'],
  resources: readonly Resource[],
): Identity {
  const ref = idOf(args, argument);
  const found = resources.some((r) => r.service === SERVICE_ID && r.type === type && r.ref === ref);
  if (!found) throw new Refused(unknownResource(type, String(args[argument])));
  return { type, ref };
}

function readTool(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resource: Resource,
  resources: readonly Resource[],
): Draft {
  const a = resource.ref;
  const list = (level: Level, edge: string, filter?: { field: string; value: string }): Draft => {
    const { limit, after } = pageOf(args);
    return {
      account: a,
      slices: [slice('R', a, [name(level), ANY_IDENT])],
      request: {
        method: 'GET',
        path: `/act_${a}/${edge}`,
        query: {
          fields: FIELDS[level],
          limit: limit ?? 25,
          after,
          filtering: filter
            ? JSON.stringify([{ field: filter.field, operator: 'EQUAL', value: filter.value }])
            : undefined,
        },
      },
    };
  };
  const get = (level: Level, idName: string): Draft => {
    const id = idOf(args, idName);
    return {
      account: a,
      slices: [slice('R', a, [name(level), ident(id)])],
      owned: [id],
      request: { method: 'GET', path: `/${id}`, query: { fields: FIELDS[level] } },
    };
  };

  switch (tool) {
    case TOOL.listCampaigns:
      return list('campaign', 'campaigns');
    case TOOL.getCampaign:
      return get('campaign', 'campaign_id');
    case TOOL.listAdSets:
      return list(
        'adset',
        'adsets',
        args.campaign_id === undefined
          ? undefined
          : { field: 'campaign.id', value: idOf(args, 'campaign_id') },
      );
    case TOOL.getAdSet:
      return get('adset', 'adset_id');
    case TOOL.listAds:
      return list(
        'ad',
        'ads',
        args.adset_id === undefined
          ? undefined
          : { field: 'adset.id', value: idOf(args, 'adset_id') },
      );
    case TOOL.getAd:
      return get('ad', 'ad_id');
    case TOOL.getInsights: {
      const level =
        args.level === undefined
          ? 'account'
          : oneOf(args, 'level', ['account', 'campaign', 'adset', 'ad'] as const);
      const preset =
        args.date_preset === undefined ? 'last_7d' : oneOf(args, 'date_preset', DATE_PRESETS);
      return {
        account: a,
        slices: [slice('R', a, [name('insights')])],
        request: {
          method: 'GET',
          path: `/act_${a}/insights`,
          query: {
            level,
            date_preset: preset,
            fields:
              level === 'account' ? INSIGHT_FIELDS : `${level}_id,${level}_name,${INSIGHT_FIELDS}`,
            limit: 100,
          },
        },
      };
    }
    case TOOL.pause:
    case TOOL.activate: {
      const level = oneOf(args, 'level', LEVELS);
      const id = idOf(args, 'id');
      const verb = tool === TOOL.pause ? 'pause' : 'activate';
      return {
        account: a,
        slices: [slice('W', a, [name(level), ident(id), name(verb)])],
        owned: [id],
        request: {
          method: 'POST',
          path: `/${id}`,
          form: { status: verb === 'pause' ? 'PAUSED' : 'ACTIVE' },
        },
      };
    }
    case TOOL.setDailyBudget: {
      const level = oneOf(args, 'level', ['campaign', 'adset'] as const);
      const id = idOf(args, 'id');
      const minor = withinCeiling(
        resource,
        args.daily_budget,
        'daily_budget',
        CEILINGS.dailyBudget,
      );
      return {
        account: a,
        slices: [slice('W', a, [name(level), ident(id), name('budget')])],
        owned: [id],
        request: { method: 'POST', path: `/${id}`, form: { daily_budget: minor } },
      };
    }
    case TOOL.setBid: {
      const id = idOf(args, 'adset_id');
      const minor = withinCeiling(resource, args.bid_amount, 'bid_amount', CEILINGS.bid);
      return {
        account: a,
        slices: [slice('W', a, [name('adset'), ident(id), name('bid')])],
        owned: [id],
        request: { method: 'POST', path: `/${id}`, form: { bid_amount: minor } },
      };
    }
    case TOOL.createCampaign: {
      const campaignName = args.name;
      if (
        typeof campaignName !== 'string' ||
        campaignName.trim() === '' ||
        campaignName.length > 400
      ) {
        refuse('name: expected a non-empty string of at most 400 characters');
      }
      const objective = oneOf(args, 'objective', OBJECTIVES);
      const categories = args.special_ad_categories ?? [];
      if (
        !Array.isArray(categories) ||
        !categories.every((c) => (SPECIAL_CATEGORIES as readonly unknown[]).includes(c))
      ) {
        refuse(`special_ad_categories: expected a list of ${SPECIAL_CATEGORIES.join(', ')}`);
      }
      const sharing =
        args.is_adset_budget_sharing_enabled === undefined
          ? false
          : args.is_adset_budget_sharing_enabled;
      if (typeof sharing !== 'boolean')
        refuse('is_adset_budget_sharing_enabled: expected true or false');
      return {
        account: a,
        slices: [slice('W', a, [name('campaign')])],
        request: {
          method: 'POST',
          path: `/act_${a}/campaigns`,
          // Always PAUSED : `status` is not an argument (spec §6).
          form: {
            name: campaignName,
            objective,
            status: 'PAUSED',
            special_ad_categories: JSON.stringify(categories),
            // Required by Meta since v24 when the campaign has no budget of its own, which
            // a created campaign never has: sent false included (handbook, traps).
            is_adset_budget_sharing_enabled: sharing ? '1' : '0',
          },
        },
      };
    }
    case TOOL.listCustomAudiences:
    case TOOL.listPixels: {
      const { limit, after } = pageOf(args);
      const audiences = tool === TOOL.listCustomAudiences;
      return {
        account: a,
        slices: [slice('R', a, [name(audiences ? 'audience' : 'pixel'), ANY_IDENT])],
        request: {
          method: 'GET',
          path: `/act_${a}/${audiences ? 'customaudiences' : 'adspixels'}`,
          query: {
            fields: audiences ? AUDIENCE_FIELDS : PIXEL_FIELDS,
            limit: limit ?? 25,
            after,
          },
        },
      };
    }
    case TOOL.createAdSet:
      return createAdSet(args, resource);
    case TOOL.uploadImage: {
      const image = imageOf(args.image_base64);
      const label = textOf(args, 'name', 100);
      return {
        account: a,
        slices: [slice('W', a, [name('image')])],
        request: {
          method: 'POST',
          path: `/act_${a}/adimages`,
          form: { bytes: image, ...(label !== undefined ? { name: label } : {}) },
        },
      };
    }
    case TOOL.uploadVideo: {
      const fileUrl = httpsOf(args.file_url, 'file_url');
      const label = textOf(args, 'name', 250);
      return {
        account: a,
        slices: [slice('W', a, [name('video')])],
        request: {
          method: 'POST',
          path: `/act_${a}/advideos`,
          form: { file_url: fileUrl, ...(label !== undefined ? { name: label } : {}) },
        },
      };
    }
    case TOOL.getVideo: {
      const video = idOf(args, 'video_id');
      return {
        account: a,
        slices: [slice('R', a, [name('video'), ident(video)])],
        special: { kind: 'video', video },
        request: null,
      };
    }
    case TOOL.createAdCreative:
      return createCreative(args, a, resources);
    case TOOL.createAd: {
      const adset = idOf(args, 'adset_id');
      const creative = idOf(args, 'creative_id');
      const adName = textOf(args, 'name', 400, true) as string;
      const domain = args.conversion_domain;
      if (domain !== undefined && (typeof domain !== 'string' || !isDomain(domain))) {
        refuse('conversion_domain: expected a domain such as example.com, without scheme nor path');
      }
      return {
        account: a,
        slices: [slice('W', a, [name('ad')])],
        owned: [adset, creative],
        request: {
          method: 'POST',
          path: `/act_${a}/ads`,
          // Always PAUSED : `status` is not an argument (spec §4).
          form: {
            name: adName,
            adset_id: adset,
            creative: JSON.stringify({ creative_id: creative }),
            status: 'PAUSED',
            ...(domain !== undefined ? { conversion_domain: domain } : {}),
          },
        },
      };
    }
    case TOOL.launchCampaign: {
      const campaign = idOf(args, 'campaign_id');
      return {
        account: a,
        slices: [slice('W', a, [name('campaign'), ident(campaign), name('launch')])],
        owned: [campaign],
        special: { kind: 'launch', campaign },
        request: null,
      };
    }
    default:
      return refuse(`unknown tool '${tool}'`);
  }
}

const AUDIENCE_FIELDS =
  'id,name,subtype,approximate_count_lower_bound,approximate_count_upper_bound,delivery_status';
const PIXEL_FIELDS = 'id,name,last_fired_time,is_unavailable';

/** A JPEG or PNG image in base64, at most `IMAGE_MAX_BYTES` once decoded. */
function imageOf(value: unknown): string {
  const wrong = (): never =>
    refuse(
      `image_base64: expected a JPEG or PNG image in base64, at most ${IMAGE_MAX_BYTES / 1024 / 1024} MB once decoded`,
    );
  if (typeof value !== 'string' || value.length < 16 || value.length % 4 !== 0) return wrong();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) wrong();
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  if ((value.length / 4) * 3 - padding > IMAGE_MAX_BYTES) wrong();
  const head = Array.from(atob(value.slice(0, 12)), (c) => c.charCodeAt(0));
  const jpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => head[i] === b);
  if (!jpeg && !png) wrong();
  return value;
}

function createAdSet(args: Readonly<Record<string, unknown>>, resource: Resource): Draft {
  const a = resource.ref;
  const campaign = idOf(args, 'campaign_id');
  const setName = textOf(args, 'name', 400, true) as string;
  const goal = oneOf(args, 'optimization_goal', META_ADS_ENUMS.optimizationGoals);
  const billing =
    args.billing_event === undefined
      ? 'IMPRESSIONS'
      : oneOf(args, 'billing_event', META_ADS_ENUMS.billingEvents);
  const budget =
    args.daily_budget === undefined
      ? undefined
      : withinCeiling(resource, args.daily_budget, 'daily_budget', CEILINGS.dailyBudget);
  const strategy =
    args.bid_strategy === undefined
      ? undefined
      : oneOf(args, 'bid_strategy', META_ADS_ENUMS.bidStrategies);
  const bid =
    args.bid_amount === undefined
      ? undefined
      : withinCeiling(resource, args.bid_amount, 'bid_amount', CEILINGS.bid);
  if (bid === undefined && (strategy === 'LOWEST_COST_WITH_BID_CAP' || strategy === 'COST_CAP')) {
    refuse(`bid_amount: required with bid_strategy ${strategy}`);
  }
  const countries = args.countries;
  if (
    !Array.isArray(countries) ||
    countries.length === 0 ||
    countries.length > 50 ||
    !countries.every((c) => typeof c === 'string' && /^[A-Z]{2}$/.test(c))
  ) {
    refuse('countries: expected a list of two-letter country codes, such as FR');
  }
  const age = (field: 'age_min' | 'age_max'): number | undefined => {
    const value = args[field];
    if (value === undefined) return undefined;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 18 || value > 65) {
      refuse(`${field}: expected an integer from 18 to 65`);
    }
    return value;
  };
  const ageMin = age('age_min');
  const ageMax = age('age_max');
  if (ageMin !== undefined && ageMax !== undefined && ageMin > ageMax) {
    refuse('age_min: expected at most age_max');
  }
  const genders = listOf(args, 'genders', ['male', 'female'] as const);
  const included = idsOf(args, 'custom_audiences');
  const excluded = idsOf(args, 'excluded_custom_audiences');
  const advantage = args.advantage_audience ?? false;
  if (typeof advantage !== 'boolean') refuse('advantage_audience: expected true or false');
  const platforms = listOf(args, 'publisher_platforms', META_ADS_ENUMS.platforms);
  const facebook = listOf(args, 'facebook_positions', META_ADS_ENUMS.facebookPositions);
  const instagram = listOf(args, 'instagram_positions', META_ADS_ENUMS.instagramPositions);
  const pixel = args.pixel_id === undefined ? undefined : idOf(args, 'pixel_id');
  const event =
    args.conversion_event === undefined
      ? undefined
      : oneOf(args, 'conversion_event', META_ADS_ENUMS.conversionEvents);
  if ((pixel === undefined) !== (event === undefined)) {
    refuse('pixel_id: given with conversion_event, or neither');
  }
  const time = (field: 'start_time' | 'end_time'): string | undefined => {
    const value = args[field];
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !TIME.test(value)) {
      refuse(
        `${field}: expected an ISO 8601 time with its offset, such as 2027-01-05T08:00:00+0100`,
      );
    }
    return value;
  };
  const start = time('start_time');
  const end = time('end_time');
  const targeting = {
    geo_locations: { countries: [...new Set(countries as string[])] },
    ...(ageMin !== undefined ? { age_min: ageMin } : {}),
    ...(ageMax !== undefined ? { age_max: ageMax } : {}),
    ...(genders !== undefined && genders.length === 1
      ? { genders: [genders[0] === 'male' ? 1 : 2] }
      : {}),
    ...(included.length > 0 ? { custom_audiences: included.map((id) => ({ id })) } : {}),
    ...(excluded.length > 0 ? { excluded_custom_audiences: excluded.map((id) => ({ id })) } : {}),
    ...(platforms !== undefined ? { publisher_platforms: platforms } : {}),
    ...(facebook !== undefined ? { facebook_positions: facebook } : {}),
    ...(instagram !== undefined ? { instagram_positions: instagram } : {}),
    // Required by Meta since v23 on a new ad set, 0 or 1 (handbook, traps): sent off included.
    targeting_automation: { advantage_audience: advantage ? 1 : 0 },
  };
  return {
    account: a,
    slices: [slice('W', a, [name('adset')])],
    owned: [campaign, ...new Set([...included, ...excluded])],
    ...(pixel !== undefined ? { listed: { pixels: [pixel] } } : {}),
    request: {
      method: 'POST',
      path: `/act_${a}/adsets`,
      // Always PAUSED : `status` is not an argument (spec §4).
      form: {
        name: setName,
        campaign_id: campaign,
        status: 'PAUSED',
        optimization_goal: goal,
        billing_event: billing,
        targeting: JSON.stringify(targeting),
        ...(budget !== undefined ? { daily_budget: budget } : {}),
        ...(strategy !== undefined ? { bid_strategy: strategy } : {}),
        ...(bid !== undefined ? { bid_amount: bid } : {}),
        ...(pixel !== undefined
          ? { promoted_object: JSON.stringify({ pixel_id: pixel, custom_event_type: event }) }
          : {}),
        ...(start !== undefined ? { start_time: start } : {}),
        ...(end !== undefined ? { end_time: end } : {}),
      },
    },
  };
}

const FORMATS = ['image', 'video', 'carousel'] as const;
const CARD_FIELDS = ['image_hash', 'video_id', 'link', 'headline', 'description'];

function createCreative(
  args: Readonly<Record<string, unknown>>,
  a: string,
  resources: readonly Resource[],
): Draft {
  const creativeName = textOf(args, 'name', 400, true) as string;
  const format = oneOf(args, 'format', FORMATS);
  const link = httpsOf(args.link, 'link');
  const message = textOf(args, 'message', 2200);
  const headline = textOf(args, 'headline', 255);
  const description = textOf(args, 'description', 255);
  const cta =
    args.call_to_action === undefined
      ? 'LEARN_MORE'
      : oneOf(args, 'call_to_action', META_ADS_ENUMS.callsToAction);
  const only = (field: string, formats: readonly string[]) => {
    if (args[field] !== undefined && !formats.includes(format)) {
      refuse(`${field}: not with format ${format}`);
    }
  };
  only('image_hash', ['image', 'video']);
  only('video_id', ['video']);
  only('cards', ['carousel']);
  const callToAction = { type: cta, ...(cta === 'NO_BUTTON' ? {} : { value: { link } }) };
  const images: string[] = [];
  const videos: string[] = [];
  let content: Record<string, unknown>;
  if (format === 'carousel') {
    const cards = args.cards;
    if (!Array.isArray(cards) || cards.length < 2 || cards.length > 10) {
      refuse('cards: expected 2 to 10 cards');
    }
    const children = (cards as unknown[]).map((card, i) => {
      const at = `cards[${i}]`;
      if (typeof card !== 'object' || card === null || Array.isArray(card)) {
        refuse(`${at}: expected an object`);
      }
      const c = card as Record<string, unknown>;
      const extra = Object.keys(c).find((k) => !CARD_FIELDS.includes(k));
      if (extra !== undefined) refuse(`${at}.${extra}: not an argument of a card`);
      const hash = hashOf(c.image_hash, `${at}.image_hash`);
      images.push(hash);
      const video = c.video_id === undefined ? undefined : idOf(c, 'video_id', `${at}.video_id`);
      if (video !== undefined) videos.push(video);
      const cardHeadline = textOf(c, 'headline', 255);
      const cardDescription = textOf(c, 'description', 255);
      return {
        link: httpsOf(c.link, `${at}.link`),
        image_hash: hash,
        ...(video !== undefined ? { video_id: video } : {}),
        ...(cardHeadline !== undefined ? { name: cardHeadline } : {}),
        ...(cardDescription !== undefined ? { description: cardDescription } : {}),
      };
    });
    content = {
      link_data: {
        link,
        ...(message !== undefined ? { message } : {}),
        child_attachments: children,
        call_to_action: callToAction,
      },
    };
  } else if (format === 'image') {
    const hash = hashOf(args.image_hash, 'image_hash');
    images.push(hash);
    content = {
      link_data: {
        link,
        image_hash: hash,
        ...(message !== undefined ? { message } : {}),
        ...(headline !== undefined ? { name: headline } : {}),
        ...(description !== undefined ? { description } : {}),
        call_to_action: callToAction,
      },
    };
  } else {
    const video = idOf(args, 'video_id');
    const hash = hashOf(args.image_hash, 'image_hash');
    videos.push(video);
    images.push(hash);
    content = {
      video_data: {
        video_id: video,
        image_hash: hash,
        ...(message !== undefined ? { message } : {}),
        ...(headline !== undefined ? { title: headline } : {}),
        ...(description !== undefined ? { link_description: description } : {}),
        call_to_action: callToAction,
      },
    };
  }
  // The Page and the Instagram account last: every argument is read before a resource is
  // looked up, so a refusal of the arguments reads the same whatever the account holds.
  const page = identityOf(args, 'page_id', PAGE_TYPE, resources);
  const instagram =
    args.instagram_user_id === undefined
      ? undefined
      : identityOf(args, 'instagram_user_id', INSTAGRAM_TYPE, resources);
  return {
    account: a,
    slices: [slice('W', a, [name('creative')])],
    identities: instagram !== undefined ? [page, instagram] : [page],
    listed: {
      images: [...new Set(images)],
      ...(videos.length > 0 ? { videos: [...new Set(videos)] } : {}),
    },
    request: {
      method: 'POST',
      path: `/act_${a}/adcreatives`,
      form: {
        name: creativeName,
        object_story_spec: JSON.stringify({
          page_id: page.ref,
          ...(instagram !== undefined ? { instagram_user_id: instagram.ref } : {}),
          ...content,
        }),
      },
    },
  };
}
