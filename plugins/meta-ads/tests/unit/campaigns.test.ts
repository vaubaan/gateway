/**
 * Meta Ads 3.0.0: preparing a whole campaign, paused, and launching it in one act (intent
 * "Prepare a whole Meta campaign, paused, ready for review"; spec meta-ads §3–§7). Each test
 * restates an acceptance criterion. No test calls Meta.
 */
import { describe, expect, it } from 'vitest';

import { discoveredList, type ExecuteContext, type Resource } from '@vaubaan/plugin-sdk';
import { executeContextOf, mockFetch, type MockRoute } from '@vaubaan/plugin-sdk/testing';

import metaAdsPlugin, {
  APP_IN_DEVELOPMENT_HINT,
  EMPTY_NOTES,
  EXAMPLE_ACCOUNT,
  EXAMPLE_BUSINESS,
  EXAMPLE_INSTAGRAM,
  EXAMPLE_JPEG,
  EXAMPLE_PAGE,
  IMAGE_MAX_BYTES,
  META_ADS_PERMISSIONS,
  metaAdsCredential,
} from '../../src/index.ts';
import { GRAPH_API_BASE, SERVICE_ID, TOKEN_FIELD, TOOL } from '../../src/identity.ts';

const A = EXAMPLE_ACCOUNT.ref;
const PAGE = EXAMPLE_PAGE.ref;
const INSTAGRAM = EXAMPLE_INSTAGRAM.ref;
const CAMPAIGN = '120200000000000001';
const ADSET = '120200000000000002';
const CREATIVE = '120200000000000004';
const HASH = '0123456789abcdef0123456789abcdef';
const VIDEO = '1060000000000001';
const PIXEL = '880000000000001';
const TOKEN = 'EAAtesttoken123';
const resources: readonly Resource[] = [
  EXAMPLE_BUSINESS,
  EXAMPLE_ACCOUNT,
  EXAMPLE_PAGE,
  EXAMPLE_INSTAGRAM,
];

const ctx = (fetch: typeof globalThis.fetch, on: readonly Resource[] = resources): ExecuteContext =>
  executeContextOf(metaAdsPlugin, {
    credential: { kind: 'api-key', fields: { [TOKEN_FIELD]: TOKEN }, metadata: {} },
    fetch,
    resources: on,
  });
const run = async (tool: string, args: Record<string, unknown>, routes: MockRoute[] = []) => {
  const fetch = mockFetch(routes);
  const result = await metaAdsPlugin.execute(ctx(fetch), tool, { ad_account: A, ...args });
  const text = (result.content[0] as { text: string }).text;
  return { result, text, fetch };
};
const parts = (
  tool: string,
  args: Record<string, unknown>,
  on: readonly Resource[] = resources,
) => {
  const outcome = metaAdsPlugin.parts(tool, args, on);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts.map((p) => `${p.action} on ${p.resource}`);
};
const declined = (
  tool: string,
  args: Record<string, unknown>,
  on: readonly Resource[] = resources,
) => {
  const outcome = metaAdsPlugin.parts(tool, { ad_account: A, ...args }, on);
  return 'declined' in outcome ? outcome.declined : null;
};
const owns = (id: string, account = A): MockRoute => ({
  method: 'GET',
  url: `${GRAPH_API_BASE}/${id}?fields=account_id`,
  body: { id, account_id: account },
});
const form = (body: unknown) => Object.fromEntries(new URLSearchParams(String(body)));

const adSet = {
  campaign_id: CAMPAIGN,
  name: 'Retargeting',
  optimization_goal: 'OFFSITE_CONVERSIONS',
  daily_budget: 30,
  countries: ['FR'],
};
const imageCreative = {
  name: 'Winter',
  page_id: PAGE,
  format: 'image',
  link: 'https://shop.example.com/winter',
  image_hash: HASH,
};

describe('advertise as the Pages and Instagram accounts the mission picks', () => {
  it('asks the token for the Page permissions beside ads_read and ads_management, and the Pages with the task Advertise', () => {
    expect(META_ADS_PERMISSIONS.map((p) => p.name)).toEqual([
      'ads_read',
      'ads_management',
      'pages_show_list',
      'pages_read_engagement',
      'pages_manage_ads',
    ]);
    const steps = metaAdsCredential.guide?.steps.map((s) => s.do).join('\n') ?? '';
    expect(steps).toMatch(/Pages your ads will show under, with the task Advertise/);
  });

  it('lists each Page it may advertise for, and the Instagram accounts of its ad accounts, under the business', async () => {
    const fetch = mockFetch([
      { url: `${GRAPH_API_BASE}/me?fields=id,name`, body: { id: '61550000000000', name: 'gw' } },
      {
        url: /\/assigned_ad_accounts\?/,
        body: {
          data: [
            { account_id: '120000000000001', name: 'EU', currency: 'EUR' },
            { account_id: '120000000000002', name: 'US', currency: 'USD' },
          ],
        },
      },
      {
        url: `${GRAPH_API_BASE}/me/accounts?fields=id,name,tasks&limit=100`,
        body: {
          data: [
            { id: PAGE, name: 'Acme', tasks: ['ADVERTISE', 'ANALYZE'] },
            // A Page the system user may only read: no ad may show under it.
            { id: '104000000000777', name: 'Other', tasks: ['ANALYZE'] },
          ],
        },
      },
      // The same Instagram account on both ad accounts is listed once.
      {
        url: `${GRAPH_API_BASE}/act_120000000000001/instagram_accounts?fields=id,username&limit=100`,
        body: { data: [{ id: INSTAGRAM, username: 'acme.eu' }] },
      },
      {
        url: `${GRAPH_API_BASE}/act_120000000000002/instagram_accounts?fields=id,username&limit=100`,
        body: { data: [{ id: INSTAGRAM, username: 'acme.eu' }] },
      },
    ]);
    const listed = await metaAdsPlugin.discoverResources(ctx(fetch));
    expect((listed as Resource[]).filter((r) => r.type !== 'account')).toEqual([
      { service: SERVICE_ID, ref: '61550000000000', type: 'business', displayName: 'gw' },
      {
        service: SERVICE_ID,
        ref: PAGE,
        type: 'page',
        parent: '61550000000000',
        displayName: 'Acme',
      },
      {
        service: SERVICE_ID,
        ref: INSTAGRAM,
        type: 'instagram-account',
        parent: '61550000000000',
        displayName: 'acme.eu',
      },
    ]);
  });

  it('names only the Pages and Instagram accounts of the mission, and reads nothing at Meta', async () => {
    const other: Resource = { ...EXAMPLE_PAGE, ref: '104000000000999', displayName: 'Elsewhere' };
    const fetch = mockFetch([]);
    const mission = [EXAMPLE_BUSINESS, EXAMPLE_ACCOUNT, EXAMPLE_PAGE, EXAMPLE_INSTAGRAM];
    const pages = await metaAdsPlugin.execute(ctx(fetch, mission), TOOL.listPages, {});
    expect(JSON.parse((pages.content[0] as { text: string }).text)).toEqual({
      pages: [{ page_id: PAGE, name: 'Acme' }],
    });
    const accounts = await metaAdsPlugin.execute(
      ctx(fetch, mission),
      TOOL.listInstagramAccounts,
      {},
    );
    expect(JSON.parse((accounts.content[0] as { text: string }).text)).toEqual({
      instagram_accounts: [{ instagram_user_id: INSTAGRAM, name: 'acme.eu' }],
    });
    expect(JSON.stringify(pages)).not.toContain(other.ref);
    expect(fetch.calls).toHaveLength(0);
    expect(parts(TOOL.listPages, {})).toEqual([`meta-ads.read-pages on ${EXAMPLE_BUSINESS.ref}`]);
  });

  it('names a list Meta refused at discovery, keeps the rest, and says it on the root', async () => {
    const refused = (code: number, message: string) => ({
      status: 400,
      body: { error: { message, type: 'OAuthException', code, fbtrace_id: 'Abc' } },
    });
    const fetch = mockFetch([
      { url: `${GRAPH_API_BASE}/me?fields=id,name`, body: { id: '61550000000000', name: 'gw' } },
      {
        url: /\/assigned_ad_accounts\?/,
        body: {
          data: [
            { account_id: '120000000000001', name: 'EU', currency: 'EUR' },
            { account_id: '120000000000002', name: 'US', currency: 'USD' },
          ],
        },
      },
      { url: /\/me\/accounts\?/, ...refused(10, '(#10) Requires pages_show_list permission') },
      {
        url: /\/act_120000000000001\/instagram_accounts\?/,
        ...refused(200, '(#200) Ad account 120000000000001 lacks access'),
      },
      {
        url: /\/act_120000000000002\/instagram_accounts\?/,
        ...refused(200, '(#200) Ad account 120000000000002 lacks access'),
      },
    ]);
    const listed = discoveredList(await metaAdsPlugin.discoverResources(ctx(fetch)));
    expect(listed.truncated).toBe(false);
    expect(listed.resources.map((r) => r.type)).toEqual(['business', 'account', 'account']);
    expect(listed.unread.map((u) => u.type)).toEqual(['page', 'instagram-account']);
    const [pages, instagram] = listed.unread;
    expect(pages!.reason).toContain(
      'Meta refused the list of Pages (code 10, “(#10) Requires pages_show_list permission”)',
    );
    expect(pages!.reason).toMatch(/generate a new System User token/);
    // Said once for both ad accounts, and naming neither.
    expect(instagram!.reason).toContain('code 200, “(#200) Ad account … lacks access”');
    expect(JSON.stringify(listed.unread)).not.toMatch(/12000000000000[12]/);
    expect(listed.resources[0]!.metadata).toEqual({
      unread: { page: pages!.reason, 'instagram-account': instagram!.reason },
    });
  });

  it('tells the agent what the owner does when no Page or Instagram account is in the mission', async () => {
    const fetch = mockFetch([]);
    const bare = [EXAMPLE_BUSINESS, EXAMPLE_ACCOUNT];
    const answer = async (tool: string, on: readonly Resource[]) =>
      JSON.parse(
        ((await metaAdsPlugin.execute(ctx(fetch, on), tool, {})).content[0] as { text: string })
          .text,
      ) as Record<string, unknown>;
    expect(await answer(TOOL.listPages, bare)).toEqual({ pages: [], note: EMPTY_NOTES.page });
    expect(EMPTY_NOTES.page).toMatch(/task Advertise.*refreshes.*picks the label/);
    expect(await answer(TOOL.listInstagramAccounts, bare)).toEqual({
      instagram_accounts: [],
      note: EMPTY_NOTES['instagram-account'],
    });
    // The refusal the last discovery met, from the root.
    const said = {
      ...EXAMPLE_BUSINESS,
      metadata: { unread: { page: 'Meta refused the list of Pages (code 10).' } },
    };
    expect((await answer(TOOL.listPages, [said, EXAMPLE_ACCOUNT])).note).toBe(
      `${EMPTY_NOTES.page} At the last refresh: Meta refused the list of Pages (code 10).`,
    );
    // A list with an item carries no note.
    expect(await answer(TOOL.listPages, resources)).not.toHaveProperty('note');
    expect(fetch.calls).toHaveLength(0);
  });
});

describe('find the audiences and pixels a new ad set uses', () => {
  it('lists the audiences under their own action, and the pixels under read-ads', async () => {
    expect(parts(TOOL.listCustomAudiences, { ad_account: A })).toEqual([
      `meta-ads.read-audiences on ${A}`,
    ]);
    expect(parts(TOOL.listPixels, { ad_account: A })).toEqual([`meta-ads.read-ads on ${A}`]);
    const { fetch } = await run(TOOL.listCustomAudiences, {}, [
      { url: /\/act_1234567890\/customaudiences\?/, body: { data: [] } },
    ]);
    expect(fetch.calls[0]!.url).toContain('approximate_count_lower_bound');
  });
});

describe('create a paused ad set within the budget ceiling', () => {
  it('always creates it paused: status is no argument, and the request says PAUSED', async () => {
    expect(declined(TOOL.createAdSet, { ...adSet, status: 'ACTIVE' })).toMatch(/status/);
    const { result, fetch } = await run(TOOL.createAdSet, adSet, [
      owns(CAMPAIGN),
      { method: 'POST', url: `${GRAPH_API_BASE}/act_${A}/adsets`, body: { id: '9' } },
    ]);
    expect(result.isError).toBeUndefined();
    const sent = form(fetch.calls[1]!.body);
    expect(sent).toMatchObject({ status: 'PAUSED', daily_budget: '3000', campaign_id: CAMPAIGN });
    expect(JSON.parse(sent.targeting!)).toEqual({
      geo_locations: { countries: ['FR'] },
      targeting_automation: { advantage_audience: 0 },
    });
  });

  it("refuses a budget or a bid above the ceiling, or on an empty one, with set_daily_budget's sentence", () => {
    const same = declined(TOOL.setDailyBudget, { level: 'adset', id: ADSET, daily_budget: 80 });
    expect(declined(TOOL.createAdSet, { ...adSet, daily_budget: 80 })).toBe(same);
    const bare = { ...EXAMPLE_ACCOUNT, metadata: { currency: 'EUR' } };
    const on = [EXAMPLE_BUSINESS, bare, EXAMPLE_PAGE];
    expect(declined(TOOL.createAdSet, { ...adSet, daily_budget: 1 }, on)).toBe(
      declined(TOOL.setDailyBudget, { level: 'adset', id: ADSET, daily_budget: 1 }, on),
    );
    expect(declined(TOOL.createAdSet, { ...adSet, bid_amount: 5 })).toBe(
      declined(TOOL.setBid, { adset_id: ADSET, bid_amount: 5 }),
    );
    for (const text of [same, declined(TOOL.createAdSet, { ...adSet, bid_amount: 5 })]) {
      for (const fact of ['50', 'EUR', A, 'Acme']) expect(text).not.toContain(` ${fact} `);
    }
  });

  it('refuses a lifetime budget at classification', () => {
    expect(declined(TOOL.createAdSet, { ...adSet, lifetime_budget: 300 })).toMatch(
      /lifetime_budget/,
    );
  });

  it('declines a campaign, an audience or a pixel of another ad account before anything is created', async () => {
    const other = await run(TOOL.createAdSet, adSet, [owns(CAMPAIGN, '777')]);
    expect(other.result.isError).toBe(true);
    expect(other.fetch.calls.every((c) => c.method === 'GET')).toBe(true);
    const audience = await run(TOOL.createAdSet, { ...adSet, custom_audiences: ['2385'] }, [
      owns(CAMPAIGN),
      owns('2385', '777'),
    ]);
    expect(audience.result.isError).toBe(true);
    expect(audience.fetch.calls.every((c) => c.method === 'GET')).toBe(true);
    const pixel = await run(
      TOOL.createAdSet,
      { ...adSet, pixel_id: PIXEL, conversion_event: 'PURCHASE' },
      [owns(CAMPAIGN), { url: /\/act_1234567890\/adspixels\?/, body: { data: [{ id: '42' }] } }],
    );
    expect(pixel.result.isError).toBe(true);
    expect(pixel.text).toBe(`${PIXEL} is not one of ad account ${A}'s: it is not used`);
    expect(pixel.fetch.calls.every((c) => c.method === 'GET')).toBe(true);
  });
});

describe('import an image or a video into an ad account', () => {
  it('takes an image in base64 up to the cap and answers its hash; a larger one is refused', async () => {
    const { result, fetch } = await run(TOOL.uploadImage, { image_base64: EXAMPLE_JPEG }, [
      {
        method: 'POST',
        url: `${GRAPH_API_BASE}/act_${A}/adimages`,
        body: { images: { bytes: { hash: HASH } } },
      },
    ]);
    expect(result.isError).toBeUndefined();
    expect(form(fetch.calls[0]!.body).bytes).toBe(EXAMPLE_JPEG);
    const tooLarge = `${EXAMPLE_JPEG}${'A'.repeat(Math.ceil((IMAGE_MAX_BYTES * 4) / 3))}`;
    for (const image of [tooLarge, 'R0lGODlhX19fX19fX19fXw==', 'not base64 at all!']) {
      expect(
        declined(TOOL.uploadImage, {
          image_base64: image.slice(0, image.length - (image.length % 4)),
        }),
      ).toMatch(
        /^image_base64: expected a JPEG or PNG image in base64, at most 8 MB once decoded$/,
      );
    }
  });

  it('takes a video by an https address Meta fetches, never the gateway, and get_video says whether it is ready', async () => {
    for (const url of [
      'http://cdn.example.com/a.mp4',
      'file:///etc/passwd',
      'https://u:p@x.com/a',
    ]) {
      expect(declined(TOOL.uploadVideo, { file_url: url })).toBe(
        'file_url: expected an https address',
      );
    }
    const upload = await run(TOOL.uploadVideo, { file_url: 'https://cdn.example.com/a.mp4' }, [
      { method: 'POST', url: `${GRAPH_API_BASE}/act_${A}/advideos`, body: { id: VIDEO } },
    ]);
    expect(upload.fetch.calls.map((c) => c.url)).toEqual([`${GRAPH_API_BASE}/act_${A}/advideos`]);
    expect(form(upload.fetch.calls[0]!.body).file_url).toBe('https://cdn.example.com/a.mp4');
    const status = { video_status: 'ready', processing_progress: 100 };
    const ready = await run(TOOL.getVideo, { video_id: VIDEO }, [
      { url: /\/act_1234567890\/advideos\?/, body: { data: [{ id: VIDEO, status }] } },
    ]);
    expect(JSON.parse(ready.text)).toEqual({ id: VIDEO, status });
    const missing = await run(TOOL.getVideo, { video_id: '1060000000000999' }, [
      { url: /\/act_1234567890\/advideos\?/, body: { data: [{ id: VIDEO }] } },
    ]);
    expect(missing.result.isError).toBe(true);
  });

  it('counts both under their own action, upload-media', () => {
    expect(parts(TOOL.uploadImage, { ad_account: A, image_base64: EXAMPLE_JPEG })).toEqual([
      `meta-ads.upload-media on ${A}`,
    ]);
    expect(parts(TOOL.uploadVideo, { ad_account: A, file_url: 'https://x.example/v.mp4' })).toEqual(
      [`meta-ads.upload-media on ${A}`],
    );
  });
});

describe('build a creative under a Page of the mission', () => {
  it('builds an image creative from a hash of the ad account, a part on its Page and its Instagram account', async () => {
    expect(
      parts(TOOL.createAdCreative, {
        ad_account: A,
        ...imageCreative,
        instagram_user_id: INSTAGRAM,
      }),
    ).toEqual([
      `meta-ads.create-paused on ${A}`,
      `meta-ads.advertise-as-page on ${PAGE}`,
      `meta-ads.advertise-as-instagram on ${INSTAGRAM}`,
    ]);
    const { result, fetch } = await run(
      TOOL.createAdCreative,
      { ...imageCreative, instagram_user_id: INSTAGRAM },
      [
        { url: /\/act_1234567890\/adimages\?/, body: { data: [{ hash: HASH }] } },
        { method: 'POST', url: `${GRAPH_API_BASE}/act_${A}/adcreatives`, body: { id: CREATIVE } },
      ],
    );
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(form(fetch.calls[1]!.body).object_story_spec!)).toEqual({
      page_id: PAGE,
      instagram_user_id: INSTAGRAM,
      link_data: {
        link: imageCreative.link,
        image_hash: HASH,
        call_to_action: { type: 'LEARN_MORE', value: { link: imageCreative.link } },
      },
    });
  });

  it('refuses a Page or an Instagram account outside the mission with the text of one that does not exist', async () => {
    const outside: Resource = { ...EXAMPLE_PAGE, ref: '104000000000999', displayName: 'Decoy' };
    const missing = declined(TOOL.createAdCreative, {
      ...imageCreative,
      page_id: '104000000000999',
    });
    expect(missing).toBe("'104000000000999' is not a known page");
    // The account lists a Page the mission does not hold: execute receives the mission's alone.
    await expect(
      metaAdsPlugin.execute(ctx(mockFetch([]), resources), TOOL.createAdCreative, {
        ad_account: A,
        ...imageCreative,
        page_id: outside.ref,
      }),
    ).resolves.toMatchObject({ isError: true, content: [{ text: missing }] });
    expect(
      declined(TOOL.createAdCreative, { ...imageCreative, instagram_user_id: '17841400000000999' }),
    ).toBe("'17841400000000999' is not a known instagram-account");
  });

  it('refuses a carousel of fewer than 2 or more than 10 cards at classification', () => {
    const card = { image_hash: HASH, link: 'https://shop.example.com/a' };
    const carousel = { ...imageCreative, format: 'carousel', image_hash: undefined };
    delete (carousel as Record<string, unknown>).image_hash;
    for (const count of [0, 1, 11]) {
      expect(declined(TOOL.createAdCreative, { ...carousel, cards: Array(count).fill(card) })).toBe(
        'cards: expected 2 to 10 cards',
      );
    }
    expect(
      declined(TOOL.createAdCreative, { ...carousel, cards: Array(10).fill(card) }),
    ).toBeNull();
  });

  it('declines an image of another ad account before anything is created', async () => {
    const { result, fetch, text } = await run(TOOL.createAdCreative, imageCreative, [
      { url: /\/act_1234567890\/adimages\?/, body: { data: [] } },
    ]);
    expect(result.isError).toBe(true);
    expect(text).toBe(`${HASH} is not one of ad account ${A}'s: it is not used`);
    expect(fetch.calls.every((c) => c.method === 'GET')).toBe(true);
  });
});

describe('create a paused ad from a creative', () => {
  const ad = { adset_id: ADSET, creative_id: CREATIVE, name: 'Winter' };

  it('always creates the ad paused: status is no argument', async () => {
    expect(declined(TOOL.createAd, { ...ad, status: 'ACTIVE' })).toMatch(/status/);
    const { fetch } = await run(TOOL.createAd, ad, [
      owns(ADSET),
      owns(CREATIVE),
      { method: 'POST', url: `${GRAPH_API_BASE}/act_${A}/ads`, body: { id: '7' } },
    ]);
    expect(form(fetch.calls[2]!.body)).toEqual({
      name: 'Winter',
      adset_id: ADSET,
      creative: JSON.stringify({ creative_id: CREATIVE }),
      status: 'PAUSED',
    });
  });

  it('declines an ad set or a creative of another ad account before anything is created', async () => {
    for (const routes of [[owns(ADSET, '777')], [owns(ADSET), owns(CREATIVE, '777')]]) {
      const { result, fetch } = await run(TOOL.createAd, ad, routes);
      expect(result.isError).toBe(true);
      expect(fetch.calls.every((c) => c.method === 'GET')).toBe(true);
    }
  });
});

describe('launch a reviewed campaign in one act', () => {
  const routes = (adsets: unknown[], failOn?: string): MockRoute[] => [
    owns(CAMPAIGN),
    {
      method: 'GET',
      url: `${GRAPH_API_BASE}/${CAMPAIGN}?fields=id,name,status,daily_budget,lifetime_budget`,
      body: { id: CAMPAIGN, status: 'PAUSED' },
    },
    { method: 'GET', url: new RegExp(`/${CAMPAIGN}/adsets\\?`), body: { data: adsets } },
    {
      method: 'GET',
      url: new RegExp(`/${CAMPAIGN}/ads\\?`),
      body: {
        data: [
          { id: '301', status: 'PAUSED' },
          { id: '302', status: 'PAUSED' },
          { id: '303', status: 'ACTIVE' },
        ],
      },
    },
    ...(failOn !== undefined
      ? [
          {
            method: 'POST',
            url: `${GRAPH_API_BASE}/${failOn}`,
            status: 400,
            body: { error: { message: 'Ad set is in review', code: 100 } },
          },
        ]
      : []),
    { method: 'POST', url: /./, body: { success: true } },
  ];
  const sets = [
    { id: '201', status: 'PAUSED', daily_budget: '3000', bid_amount: '150' },
    { id: '202', status: 'PAUSED', daily_budget: '2000' },
  ];

  it('activates the paused ads, then the ad sets, then the campaign, under activate', async () => {
    expect(parts(TOOL.launchCampaign, { ad_account: A, campaign_id: CAMPAIGN })).toEqual([
      `meta-ads.activate on ${A}`,
    ]);
    const { result, fetch, text } = await run(
      TOOL.launchCampaign,
      { campaign_id: CAMPAIGN },
      routes(sets),
    );
    expect(result.isError).toBeUndefined();
    const posts = fetch.calls.filter((c) => c.method === 'POST');
    expect(posts.map((c) => c.url.replace(`${GRAPH_API_BASE}/`, ''))).toEqual([
      '301',
      '302',
      '201',
      '202',
      CAMPAIGN,
    ]);
    expect(posts.every((c) => c.body === 'status=ACTIVE')).toBe(true);
    expect(JSON.parse(text)).toEqual({
      launched: true,
      activated: { ads: ['301', '302'], ad_sets: ['201', '202'], campaign: CAMPAIGN },
      daily_budget_total: 50,
      currency: 'EUR',
    });
  });

  it('activates nothing when a budget or a bid is above the ceilings of the moment', async () => {
    for (const above of [
      [{ id: '201', status: 'PAUSED', daily_budget: '6000' }],
      [{ id: '201', status: 'PAUSED', daily_budget: '1000', bid_amount: '250' }],
      [{ id: '201', status: 'PAUSED', lifetime_budget: '10000' }],
    ]) {
      const { result, fetch } = await run(
        TOOL.launchCampaign,
        { campaign_id: CAMPAIGN },
        routes(above),
      );
      expect(result.isError, JSON.stringify(above)).toBe(true);
      expect(fetch.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    }
  });

  it('when a step fails before the campaign is activated, nothing spends and the answer lists what was activated', async () => {
    const { result, text, fetch } = await run(
      TOOL.launchCampaign,
      { campaign_id: CAMPAIGN },
      routes(sets, '202'),
    );
    expect(result.isError).toBe(true);
    expect(fetch.calls.some((c) => c.method === 'POST' && c.url.endsWith(`/${CAMPAIGN}`))).toBe(
      false,
    );
    expect(JSON.parse(text)).toMatchObject({
      launched: false,
      spending: false,
      activated: { ads: ['301', '302'], ad_sets: ['201'], campaign: null },
    });
  });

  it('keeps activate for one campaign, ad set or ad', () => {
    expect(parts(TOOL.activate, { ad_account: A, level: 'ad', id: '301' })).toEqual([
      `meta-ads.activate on ${A}`,
    ]);
  });
});

describe('a creative refused for an app in development mode', () => {
  it("passes Meta's refusal 1885183 on with what the owner does", async () => {
    const fetch = mockFetch([
      {
        url: /\/act_1234567890\/campaigns\?/,
        status: 400,
        body: {
          error: {
            message: 'Invalid parameter',
            type: 'OAuthException',
            code: 100,
            error_subcode: 1885183,
            error_user_msg:
              'Ads creative post was created by an app that is in development mode. It must be in public to create this ad.',
          },
        },
      },
    ]);
    const call = metaAdsPlugin.execute(ctx(fetch), TOOL.listCampaigns, { ad_account: A });
    await expect(call).rejects.toMatchObject({ name: 'UpstreamHttpError', status: 400 });
    await expect(
      metaAdsPlugin.execute(ctx(fetch), TOOL.listCampaigns, { ad_account: A }),
    ).rejects.toThrow(APP_IN_DEVELOPMENT_HINT);
    expect(APP_IN_DEVELOPMENT_HINT).toMatch(/switches the Meta app behind the token to Live/);
  });
});
