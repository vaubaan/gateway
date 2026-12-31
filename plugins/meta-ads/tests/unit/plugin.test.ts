/**
 * The Meta Ads plugin : the SDK kit, the money axis, the split and
 * `execute` against `mockFetch`. No test calls Meta.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import {
  catalogPathNextTo,
  discoveredList,
  type ExecuteContext,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  assertIdentifiersRefused,
  assertNoWildcard,
  assertPluginWellFormed,
  mockFetch,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import { GRAPH_API_BASE, SERVICE_ID, TOKEN_FIELD, TOOL } from '../../src/identity.ts';
import defaultExport, {
  EXAMPLE_ACCOUNT,
  EXAMPLE_BUSINESS,
  TOKEN_WITHHELD,
  amountOf,
  offsetOf,
  withholdToken,
  metaAdsPlugin as definedPlugin,
} from '../../src/index.ts';
import { metaAdsPlugin, namingAdAccount } from './naming-ad-account.ts';
import underTest from '../../src/index.ts';

const account = EXAMPLE_ACCOUNT;
const A = '1234567890';
const ADSET = '120200000000000002';
const TOKEN = 'EAAtesttoken123';

const ctx = (
  fetch: typeof globalThis.fetch,
  resources: readonly Resource[] = [account],
): ExecuteContext =>
  executeContextOf(underTest, {
    credential: { kind: 'api-key', fields: { [TOKEN_FIELD]: TOKEN }, metadata: {} },
    fetch,
    resources,
  });

/** The split of a call naming its ad account, with the business (the root) among the resources. */
const split = (tool: string, args: Record<string, unknown>, resources: readonly Resource[]) =>
  metaAdsPlugin.parts(tool, args, [EXAMPLE_BUSINESS, ...resources]);
/** Each part as `<action> on <resource>`. */
const slices = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [account],
) => {
  const out = split(tool, args, resources);
  if ('declined' in out) throw new Error(out.declined);
  return out.parts.map((p) => `${p.action} on ${p.resource}`);
};
/** The actions of a call's parts, each once, sorted. */
const touched = (tool: string, args: Record<string, unknown>) => {
  const out = split(tool, args, [account]);
  if ('declined' in out) throw new Error(out.declined);
  return [...new Set(out.parts.map((p) => p.action))].sort();
};
const denied = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [account],
) => {
  const out = split(tool, args, resources);
  return 'declined' in out ? out.declined : null;
};
/** The split's refusal (SDK 6), for the hostile identifiers; the call names its ad account. */
const declinedBy = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [account],
) => {
  const out = definedPlugin.parts(tool, namingAdAccount(args, resources), resources);
  return 'declined' in out ? out.declined : null;
};

describe('meta-ads plugin — structural kit', () => {
  test('well-formed, no wildcard', () => {
    assertPluginWellFormed(metaAdsPlugin);
    assertNoWildcard(metaAdsPlugin.actions.map((a) => a.id));
  });

  test('the root is the business ; its ad accounts, Pages and Instagram accounts are under it', () => {
    expect(metaAdsPlugin.resourceTypes.map((t) => [t.id, t.word.one, t.parent])).toEqual([
      ['business', 'business', undefined],
      ['account', 'ad account', 'business'],
      ['page', 'page', 'business'],
      ['instagram-account', 'instagram account', 'business'],
    ]);
  });

  test('hostile identifiers are refused by the split and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(metaAdsPlugin, metaAdsPlugin.examples, {
      resources: [account],
      context: (fetch, resources) => ctx(fetch, resources),
    });
    expect(report.toolsChecked).toBe(metaAdsPlugin.tools.length);
  });

  test('the actions are read from a filesystem path next to the plugin module', () => {
    const path = catalogPathNextTo(new URL('../../src/index.ts', import.meta.url), 'actions.yaml');
    expect(path).toBe(fileURLToPath(new URL('../../src/actions.yaml', import.meta.url)));
    expect(existsSync(path)).toBe(true);
  });

  test('the plugin is the default export, and its version is the package version', () => {
    expect(defaultExport).toBe(definedPlugin);
    const manifest: unknown = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    );
    expect(manifest).toMatchObject({ version: metaAdsPlugin.version });
    expect(metaAdsPlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
  });

  test('the facts : a pause is undone, a budget costs, an activation spends and cannot be undone', () => {
    const facts = (id: string) => metaAdsPlugin.actions.find((a) => a.id === id)?.facts;
    expect(facts('meta-ads.pause')?.reversibility).toBe('reversible');
    expect(facts('meta-ads.budget-write')).toMatchObject({
      reversibility: 'costly',
      cost: 'moderate',
    });
    expect(facts('meta-ads.activate')?.reversibility).toBe('irreversible');
    expect(metaAdsPlugin.actions.map((a) => a.id)).not.toContain(
      `${SERVICE_ID}.uncategorized-write`,
    );
  });
});

describe('the money axis', () => {
  test('currency offsets follow Meta’s table', () => {
    expect(offsetOf('EUR')).toBe(100);
    expect(offsetOf('JPY')).toBe(1);
    expect(offsetOf('XXX')).toBeNull();
    expect(amountOf('25.50')).toBe(25.5);
    for (const bad of [0, -1, '1e3', '1.234', 'NaN', ''])
      expect(amountOf(bad), String(bad)).toBeNull();
  });

  // One text for an amount above the ceiling, a ceiling not set and a currency not read: it
  // repeats the amount given and states no fact of the account (handbook plugin-sdk-6-porting).
  const outside = (name: string, amount: number, ceiling: string) =>
    `${name}: ${amount} is not within the ${ceiling} ceiling of the ad account you named; its owner sets each ceiling on the gateway's Meta Ads account page, with Settings on the ad account's line in its label's card (under "What an agent may do on each label"), in major units of the account's currency; the next call reads it`;

  test('a budget within the ceiling is budget-write ; above it is refused naming no fact of the account', () => {
    expect(touched(TOOL.setDailyBudget, { level: 'adset', id: ADSET, daily_budget: 50 })).toEqual([
      'meta-ads.budget-write',
    ]);
    expect(denied(TOOL.setDailyBudget, { level: 'adset', id: ADSET, daily_budget: 50.01 })).toBe(
      outside('daily_budget', 50.01, 'max_daily_budget'),
    );
    expect(denied(TOOL.setBid, { adset_id: ADSET, bid_amount: 3 })).toBe(
      outside('bid_amount', 3, 'max_bid'),
    );
  });

  test('an empty or malformed ceiling refuses every change of that kind, in the same words', () => {
    for (const ceiling of [[], ['fifty'], ['10', '20'], undefined]) {
      const bare: Resource = {
        ...account,
        metadata: { currency: 'EUR', max_daily_budget: ceiling },
      };
      expect(
        denied(TOOL.setDailyBudget, { level: 'campaign', id: '1', daily_budget: 1 }, [bare]),
      ).toBe(outside('daily_budget', 1, 'max_daily_budget'));
    }
  });

  test('an unknown or missing currency is refused in the same words', () => {
    for (const metadata of [
      { currency: 'XXX', max_daily_budget: ['50'] },
      { max_daily_budget: ['50'] },
    ]) {
      const odd: Resource = { ...account, metadata };
      expect(
        denied(TOOL.setDailyBudget, { level: 'adset', id: ADSET, daily_budget: 1 }, [odd]),
      ).toBe(outside('daily_budget', 1, 'max_daily_budget'));
    }
  });

  test('a refusal reads the same whatever the ad account named holds: no ceiling, currency or ref', () => {
    // The decoy: an ad account outside the mission, named by the call, with a ceiling of its own.
    // parts() receives every ad account of the business, so its refusal must give none of it.
    const decoy: Resource = {
      ...account,
      ref: '9876543210',
      displayName: 'Decoy',
      metadata: { currency: 'JPY', max_daily_budget: ['7777'], max_bid: ['333'] },
    };
    const args = { ad_account: decoy.ref, level: 'adset', id: ADSET, daily_budget: 8000 };
    const text = denied(TOOL.setDailyBudget, args, [account, decoy]);
    expect(text).toBe(outside('daily_budget', 8000, 'max_daily_budget'));
    for (const fact of ['9876543210', 'Decoy', 'JPY', '7777', '333'])
      expect(text).not.toContain(fact);
  });
});

describe('the split, parts()', () => {
  test('pause, activate and create are each their own action', () => {
    expect(slices(TOOL.pause, { level: 'campaign', id: '42' })).toEqual([`meta-ads.pause on ${A}`]);
    expect(touched(TOOL.pause, { level: 'ad', id: '42' })).toEqual(['meta-ads.pause']);
    expect(touched(TOOL.activate, { level: 'adset', id: '42' })).toEqual(['meta-ads.activate']);
    expect(touched(TOOL.createCampaign, { name: 'n', objective: 'OUTCOME_TRAFFIC' })).toEqual([
      'meta-ads.create-paused',
    ]);
    expect(touched(TOOL.getInsights, {})).toEqual(['meta-ads.read-ads']);
  });

  test('list_ad_accounts is a part on the root, read-ad-accounts alone', () => {
    expect(slices(TOOL.listAdAccounts, {})).toEqual([
      `meta-ads.read-ad-accounts on ${EXAMPLE_BUSINESS.ref}`,
    ]);
    expect(touched(TOOL.listAdAccounts, {})).toEqual(['meta-ads.read-ad-accounts']);
  });

  test('a campaign is created paused : status is not an argument', () => {
    expect(
      denied(TOOL.createCampaign, { name: 'n', objective: 'OUTCOME_TRAFFIC', status: 'ACTIVE' }),
    ).toMatch(/status/);
    expect(denied(TOOL.createCampaign, { name: 'n', objective: 'CONVERSIONS' })).toMatch(
      /objective: expected one of/,
    );
  });

  test('budget sharing is true or false, nothing else', () => {
    for (const bad of ['false', 0, 1, null]) {
      expect(
        denied(TOOL.createCampaign, {
          name: 'n',
          objective: 'OUTCOME_TRAFFIC',
          is_adset_budget_sharing_enabled: bad,
        }),
      ).toMatch(/is_adset_budget_sharing_enabled: expected true or false/);
    }
    expect(
      touched(TOOL.createCampaign, {
        name: 'n',
        objective: 'OUTCOME_TRAFFIC',
        is_adset_budget_sharing_enabled: true,
      }),
    ).toEqual(['meta-ads.create-paused']);
  });

  test('the ad account : named with or without act_, never deduced ; never one outside the mission', () => {
    expect(slices(TOOL.listCampaigns, { ad_account: `act_${A}` })).toEqual([
      `meta-ads.read-ads on ${A}`,
    ]);
    expect(denied(TOOL.listCampaigns, { ad_account: '999' })).toBe("'999' is not a known account");
    // Never the one ad account of the case: the call names it.
    expect(definedPlugin.parts(TOOL.listCampaigns, {}, [EXAMPLE_BUSINESS, account])).toEqual({
      declined:
        'ad_account: argument missing; name one with ad_account. meta_ads__list_ad_accounts lists the ones you can name.',
    });
  });

  test('an identifier outside its grammar is refused, never escaped', () => {
    for (const hostile of ['..', '%2e%2e', '../', '%2f', '1/../2', 'me', '']) {
      expect(declinedBy(TOOL.getAdSet, { adset_id: hostile }), String(hostile)).toBe(
        'adset_id: expected a numeric Meta id',
      );
      expect(declinedBy(TOOL.pause, { level: 'ad', id: hostile })).toBe(
        'id: expected a numeric Meta id',
      );
    }
  });
});

describe('executeMetaAds with mockFetch', () => {
  test('a write reads the object’s ad account first, sends a form, and the bearer only in the header', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${GRAPH_API_BASE}/${ADSET}?fields=account_id`,
        body: { account_id: A, id: ADSET },
      },
      { method: 'POST', url: `${GRAPH_API_BASE}/${ADSET}`, body: { success: true } },
    ]);
    const result = await metaAdsPlugin.execute(ctx(fetch), TOOL.setDailyBudget, {
      level: 'adset',
      id: ADSET,
      daily_budget: 25.5,
    });
    expect(result.isError).toBeUndefined();
    expect(fetch.calls[1]!.body).toBe('daily_budget=2550');
    expect(
      fetch.calls.every(
        (c) => c.headers.authorization === `Bearer ${TOKEN}` && !c.url.includes(TOKEN),
      ),
    ).toBe(true);
  });

  test('a created campaign is paused and always says whether its ad sets share their budget', async () => {
    const sent = async (args: Record<string, unknown>) => {
      const fetch = mockFetch([
        { method: 'POST', url: `${GRAPH_API_BASE}/act_${A}/campaigns`, body: { id: '42' } },
      ]);
      const result = await metaAdsPlugin.execute(ctx(fetch), TOOL.createCampaign, {
        name: 'Winter sale',
        objective: 'OUTCOME_SALES',
        ...args,
      });
      expect(result.isError).toBeUndefined();
      expect(fetch.calls).toHaveLength(1);
      return Object.fromEntries(new URLSearchParams(String(fetch.calls[0]!.body)));
    };
    const omitted = {
      name: 'Winter sale',
      objective: 'OUTCOME_SALES',
      status: 'PAUSED',
      special_ad_categories: '[]',
      is_adset_budget_sharing_enabled: '0',
    };
    expect(await sent({})).toEqual(omitted);
    expect(await sent({ is_adset_budget_sharing_enabled: false })).toEqual(omitted);
    expect(await sent({ is_adset_budget_sharing_enabled: true })).toEqual({
      ...omitted,
      is_adset_budget_sharing_enabled: '1',
    });
  });

  test('an object of another ad account is not acted on', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${GRAPH_API_BASE}/42?fields=account_id`, body: { account_id: '777' } },
    ]);
    const result = await metaAdsPlugin.execute(ctx(fetch), TOOL.activate, {
      level: 'campaign',
      id: '42',
    });
    expect(result.isError).toBe(true);
    expect(fetch.calls).toHaveLength(1);
  });

  test('the token never reaches the agent : paging links dropped, its value scrubbed', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: /\/act_1234567890\/campaigns\?/,
        body: {
          data: [{ id: '1', name: `leak ${TOKEN}` }],
          paging: {
            cursors: { after: 'QVFI' },
            next: `https://graph.facebook.com/v27.0/act_1/campaigns?access_token=${TOKEN}&after=QVFI`,
          },
        },
      },
    ]);
    const result = await metaAdsPlugin.execute(ctx(fetch), TOOL.listCampaigns, {});
    const text = (result.content[0] as { text: string }).text;
    expect(text).not.toContain(TOKEN);
    expect(JSON.parse(text)).toEqual({
      data: [{ id: '1', name: `leak ${TOKEN_WITHHELD}` }],
      paging: { cursors: { after: 'QVFI' } },
    });
    expect(withholdToken([{ paging: { previous: 'x' } }], TOKEN)).toEqual([{ paging: {} }]);
  });

  test('an invalid token answered 400 code 190 is thrown as a 401', async () => {
    const fetch = mockFetch([
      {
        url: /\/me/,
        status: 400,
        body: {
          error: { message: 'Invalid OAuth access token', type: 'OAuthException', code: 190 },
        },
      },
    ]);
    await expect(metaAdsPlugin.discoverResources(ctx(fetch))).rejects.toMatchObject({
      name: 'UpstreamAuthError',
      upstreamStatus: 401,
    });
  });

  test('discovery : the business, then one resource per assigned ad account, with its currency and empty ceilings', async () => {
    const fetch = mockFetch([
      {
        url: `${GRAPH_API_BASE}/me?fields=id,name`,
        body: { id: '61550000000000', name: 'gateway' },
      },
      {
        url: `${GRAPH_API_BASE}/61550000000000/assigned_ad_accounts?fields=account_id,name,currency&limit=100`,
        body: { data: [{ id: `act_${A}`, account_id: A, name: 'Acme EU', currency: 'EUR' }] },
      },
      // A token made before 3.0.0 has no Page permission: Meta refuses the Pages (and here the
      // Instagram accounts too), the ad accounts are listed all the same.
      {
        url: /\/me\/accounts\?/,
        status: 400,
        body: {
          error: { message: '(#200) Missing permissions', type: 'OAuthException', code: 200 },
        },
      },
      {
        url: `${GRAPH_API_BASE}/act_${A}/instagram_accounts?fields=id,username&limit=100`,
        status: 400,
        body: {
          error: { message: '(#200) Missing permissions', type: 'OAuthException', code: 200 },
        },
      },
    ]);
    const listed = discoveredList(await metaAdsPlugin.discoverResources(ctx(fetch)));
    // The refused lists are named (campaigns.test.ts reads their sentences); the rest is listed.
    expect(listed.unread.map((u) => u.type)).toEqual(['page', 'instagram-account']);
    const said: unknown = expect.stringContaining('Meta refused the list of');
    expect(listed.resources).toEqual([
      {
        service: SERVICE_ID,
        ref: '61550000000000',
        type: 'business',
        displayName: 'gateway',
        metadata: { unread: { page: said, 'instagram-account': said } },
      },
      {
        service: SERVICE_ID,
        ref: A,
        type: 'account',
        parent: '61550000000000',
        displayName: 'Acme EU',
        metadata: { currency: 'EUR', max_daily_budget: [], max_bid: [] },
      },
    ]);
  });

  test('discovery : a next page Meta names cuts the list ; none makes it whole', async () => {
    const answer = (paging: Record<string, unknown>) =>
      mockFetch([
        {
          url: `${GRAPH_API_BASE}/me?fields=id,name`,
          body: { id: '61550000000000', name: 'gateway' },
        },
        {
          url: `${GRAPH_API_BASE}/61550000000000/assigned_ad_accounts?fields=account_id,name,currency&limit=100`,
          body: { data: [{ account_id: A, name: 'Acme EU', currency: 'EUR' }], paging },
        },
        { url: /\/me\/accounts\?/, body: { data: [] } },
        { url: /\/instagram_accounts\?/, body: { data: [] } },
      ]);
    const cut = await metaAdsPlugin.discoverResources(
      ctx(answer({ cursors: { after: 'x' }, next: 'https://graph.facebook.com/next' })),
    );
    expect(cut).toMatchObject({ truncated: true });
    expect(discoveredList(cut).resources.map((r) => r.ref)).toEqual(['61550000000000', A]);
    const whole = await metaAdsPlugin.discoverResources(ctx(answer({ cursors: { after: 'x' } })));
    expect(Array.isArray(whole)).toBe(true);
    expect(discoveredList(whole)).toEqual({
      resources: discoveredList(cut).resources,
      truncated: false,
      unread: [],
    });
  });

  test('list_ad_accounts answers the mission’s ad accounts with their currency and ceilings, nothing else', async () => {
    const fetch = mockFetch([]);
    const result = await metaAdsPlugin.execute(ctx(fetch), TOOL.listAdAccounts, {});
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual({
      ad_accounts: [
        { ad_account: A, name: 'Acme EU', currency: 'EUR', max_daily_budget: 50, max_bid: 2 },
      ],
    });
    expect(fetch.calls).toHaveLength(0);
  });

  test('outside the mission, or with an unsafe id, nothing is sent', async () => {
    const fetch = mockFetch([]);
    for (const hostile of ['..', '%2e%2e', '../', '%2f']) {
      expect(
        (await metaAdsPlugin.execute(ctx(fetch), TOOL.getCampaign, { campaign_id: hostile }))
          .isError,
      ).toBe(true);
    }
    expect(
      (await metaAdsPlugin.execute(ctx(fetch), TOOL.listAds, { ad_account: '999' })).isError,
    ).toBe(true);
    expect(fetch.calls).toHaveLength(0);
  });
});
