/**
 * The one reader of a `meta-ads` call, shared by `classify` and `execute`.
 *
 * Spec     : docs/spec/meta-ads.md §3.3, §4, §6, §7.
 * Handbook : docs/handbook/services/meta-ads.md.
 *
 * `readCall` turns `(tool, args, resources)` into the slices the call touches
 * and what `execute` sends : the request, and the object whose ad account
 * must be checked first. Budgets and bids are checked here against the
 * owner's ceiling, so an amount above it never classifies.
 *
 *   reads       meta-ads.account[<a>].(campaign|adset|ad)[<id>|*].R, …insights.R
 *   the list    meta-ads.ad-accounts-list.R (root : names no ad account)
 *   pause       meta-ads.account[<a>].<level>[<id>].pause.W
 *   activate    meta-ads.account[<a>].<level>[<id>].activate.W
 *   budget      meta-ads.account[<a>].(campaign|adset)[<id>].budget.W
 *   bid         meta-ads.account[<a>].adset[<id>].bid.W
 *   create      meta-ads.account[<a>].campaign.W
 */

import {
  ANY_IDENT,
  declaredArgumentsOf,
  undeclaredArgumentDenial,
  type Resource,
  type Slice,
  type SliceSegment,
} from '@vaubaan/plugin-sdk';

import { SERVICE_ID, TOOL } from './identity.ts';
import {
  CEILINGS,
  amountOf,
  ceilingOf,
  currencyOf,
  offsetOf,
  toMinor,
  type Ceiling,
} from './money.ts';
import { metaAdsTools } from './tools.ts';

/** A request to the Graph API, relative to `https://graph.facebook.com/<version>`. */
export interface GraphRequest {
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly query?: Readonly<Record<string, string | number | undefined>>;
  /** Sent as form fields, as the Marketing API takes them. */
  readonly form?: Readonly<Record<string, string>>;
}

export interface MetaAdsCall {
  /** The mission ad account (`null` for `list_ad_accounts`, which names none). */
  readonly account: string | null;
  readonly slices: readonly Slice[];
  /** An object to read first : the call is declined unless it belongs to `account`. */
  readonly owned?: string;
  /** `null` : answered from the mission's resources. */
  readonly request: GraphRequest | null;
}

export type Denied = { readonly denied: string };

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

/** A Graph id : digits only. */
const ID = /^[1-9][0-9]{0,24}$/;

// ─────────────────────────────────────────────────────────────────────────────

class Refused extends Error {}

function refuse(message: string): never {
  throw new Refused(message);
}

function idOf(args: Readonly<Record<string, unknown>>, name: string): string {
  const value = args[name];
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof text !== 'string' || !ID.test(text)) refuse(`${name}: expected a numeric Meta id`);
  return text;
}

function oneOf<T extends string>(
  args: Readonly<Record<string, unknown>>,
  name: string,
  values: readonly T[],
): T {
  const value = args[name];
  if (typeof value !== 'string' || !(values as readonly string[]).includes(value)) {
    refuse(`${name}: expected one of ${values.join(', ')}`);
  }
  return value as T;
}

function pageOf(args: Readonly<Record<string, unknown>>): { limit?: number; after?: string } {
  const limit = args.limit;
  if (
    limit !== undefined &&
    (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 100)
  ) {
    refuse('limit: expected an integer from 1 to 100');
  }
  const after = args.after;
  if (
    after !== undefined &&
    (typeof after !== 'string' || !/^[A-Za-z0-9_=-]{1,512}$/.test(after))
  ) {
    refuse('after: expected the paging cursor Meta returned');
  }
  return { limit: limit, after: after };
}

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
  return found
    ? { resource: found }
    : {
        denied: `ad_account: '${value}' is not a known ad account; name one with ad_account. ${PICK_AD_ACCOUNT}`,
      };
}

/**
 * An amount checked against the account's ceiling and converted to minor units. A refusal
 * repeats the amount the agent gave and states no fact of the account: neither its ref, its
 * ceiling, its currency, nor whether a ceiling is set (`parts` receives every resource of the
 * account, the mission's and the others; handbook plugin-sdk-6-porting, "What a refusal of
 * parts() says"). One text answers an amount above the ceiling, a ceiling not set and a
 * currency not read, so none tells them apart.
 */
function withinCeiling(resource: Resource, value: unknown, name: string, ceiling: Ceiling): string {
  const amount =
    amountOf(value) ??
    refuse(`${name}: expected a positive amount in major units, at most two decimals`);
  const outside = (): never =>
    refuse(
      `${name}: ${amount} is not within the ${ceiling} ceiling of the ad account you named; its owner sets each ceiling on the account page, in major units of the account's currency, read once the account's resources are refreshed`,
    );
  const currency = currencyOf(resource) ?? outside();
  const offset = offsetOf(currency) ?? outside();
  const max = ceilingOf(resource, ceiling) ?? outside();
  if (amount > max) outside();
  return String(toMinor(amount, offset));
}

const name = (value: string): SliceSegment => ({ kind: 'name', value });
const ident = (value: string): SliceSegment => ({ kind: 'ident', value });

function slice(action: 'R' | 'W', account: string, path: readonly SliceSegment[]): Slice {
  return { service: SERVICE_ID, path: [name('account'), ident(account), ...path], action };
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
  // The business's ad accounts this mission holds, answered from the mission : a root leaf
  // naming no ad account, so the root decides it (SDK 5.0, ADR
  // a-plugin-declares-its-resource-tree-from-root).
  if (tool === TOOL.listAdAccounts) {
    return {
      account: null,
      slices: [{ service: SERVICE_ID, path: [name('ad-accounts-list')], action: 'R' }],
      request: null,
    };
  }
  const resolved = resolveAccount(args, resources);
  if ('denied' in resolved) return resolved;
  try {
    return readTool(tool, args, resolved.resource);
  } catch (error) {
    if (error instanceof Refused) return { denied: error.message };
    throw error;
  }
}

function readTool(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resource: Resource,
): MetaAdsCall {
  const a = resource.ref;
  const list = (
    level: Level,
    edge: string,
    filter?: { field: string; value: string },
  ): MetaAdsCall => {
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
  const get = (level: Level, idName: string): MetaAdsCall => {
    const id = idOf(args, idName);
    return {
      account: a,
      slices: [slice('R', a, [name(level), ident(id)])],
      owned: id,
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
        owned: id,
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
        owned: id,
        request: { method: 'POST', path: `/${id}`, form: { daily_budget: minor } },
      };
    }
    case TOOL.setBid: {
      const id = idOf(args, 'adset_id');
      const minor = withinCeiling(resource, args.bid_amount, 'bid_amount', CEILINGS.bid);
      return {
        account: a,
        slices: [slice('W', a, [name('adset'), ident(id), name('bid')])],
        owned: id,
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
    default:
      return refuse(`unknown tool '${tool}'`);
  }
}
