/**
 * Upstream calls of the `meta-ads` service.
 *
 * Spec     : docs/spec/meta-ads.md §7 ; docs/spec/vaubaan-gateway.md §2.4.
 * Handbook : docs/handbook/services/meta-ads.md.
 *
 * Every request goes to the Graph API with the System User token in the
 * `Authorization` header, never in a URL the plugin builds. An object named
 * by id is read first and the call declined unless it belongs to the named
 * ad account; a pixel, an image or a video is looked for in the ad account's
 * own list. A launch checks every budget again before it activates anything. Every answer loses its paging links (Meta writes the token into
 * them) and is scrubbed of the token's value before the agent reads it.
 */

import {
  UpstreamAuthError,
  UpstreamHttpError,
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
  type UnreadType,
} from '@vaubaan/plugin-sdk';

import { audienceAnswer, audienceError, isAudienceTool } from './audiences.ts';
import { readCall, type GraphRequest, type Listed, type RootAnswer } from './call.ts';
import { GRAPH_API_BASE, SERVICE_ID, TOKEN_FIELD, TOOL } from './identity.ts';
import { CEILINGS, ceilingOf, currencyOf, offsetOf, toMinor } from './money.ts';
import { AD_ACCOUNT_TYPE, BUSINESS_TYPE, INSTAGRAM_TYPE, PAGE_TYPE } from './parts.ts';

/** What replaces the token wherever an answer would carry it. */
export const TOKEN_WITHHELD = '[withheld]';

export async function executeMetaAds(
  ctx: ExecuteContext,
  tool: string,
  args: Readonly<Record<string, unknown>>,
): Promise<McpToolResult> {
  const call = readCall(tool, args, ctx.resources);
  if ('denied' in call) return refusalResult(call.denied);
  if (call.answer !== undefined) {
    return jsonResult(rootAnswer(call.answer, ctx.resources, ctx.root));
  }
  const account = call.account ?? '';
  for (const owned of call.owned) {
    const object = await request(ctx, 'GET', `/${owned}?fields=account_id`, isRecord);
    if (String(object.account_id ?? '') !== account) {
      return refusalResult(`${owned} does not belong to ad account ${account}: it is not acted on`);
    }
  }
  if (call.listed !== undefined) {
    const missing = await notListed(ctx, account, call.listed);
    if (missing !== null) {
      return refusalResult(`${missing} is not one of ad account ${account}'s: it is not used`);
    }
  }
  const token = tokenOf(ctx);
  if (call.special?.kind === 'video') {
    const video = await findVideo(ctx, account, call.special.video);
    if (video === null) {
      return refusalResult(
        `${call.special.video} is not a video of ad account ${account}: it is not read`,
      );
    }
    return jsonResult(withholdToken(video, token));
  }
  if (call.special?.kind === 'launch') {
    return launch(ctx, account, call.special.campaign, token);
  }
  if (call.request === null) return refusalResult(`${tool}: nothing to send`);
  if (isAudienceTool(tool)) {
    const sent = await send(ctx, call.request).catch((error: unknown) => {
      throw audienceError(tool, account, error);
    });
    return jsonResult(withholdToken(audienceAnswer(tool, sent), token));
  }
  const answer = await send(ctx, call.request);
  return jsonResult(withholdToken(answer ?? { done: true }, token));
}

/**
 * What the agent relays when no Page, or no Instagram account, is in the mission: what the owner
 * does, and that an id it was told cannot be used before (intent give-my-agent-my-product-services,
 * "Tell my agent what the owner does when no Page or Instagram account is in the mission").
 */
export const EMPTY_NOTES = {
  [PAGE_TYPE]:
    "No Facebook Page is in this mission. The owner gives the gateway's system user the Page with the task Advertise (Meta Business Settings › Users › System users › Assign assets › Pages), refreshes the Meta Ads account on the gateway, and picks the label that holds the Page in the mission. Until then no creative can name a Page, whatever its id.",
  [INSTAGRAM_TYPE]:
    'No Instagram account is in this mission. The owner adds the Instagram account to the ad account that advertises as it (Meta Business Settings › Accounts › Instagram accounts › Add assets › Ad accounts), refreshes the Meta Ads account on the gateway, and picks the label that holds the Instagram account in the mission. Until then no creative can name an Instagram account, whatever its id.',
} as const;

/**
 * What a tool on the business answers: the mission's resources of a type, nothing read at Meta.
 * An empty list carries a `note` for the owner, with the refusal the last discovery met on that
 * list when there was one (the root's `metadata.unread`, a sentence naming no resource).
 */
function rootAnswer(answer: RootAnswer, resources: readonly Resource[], root: Resource | null) {
  if (answer === 'ad-accounts') return { ad_accounts: missionAccounts(resources) };
  const type = answer === 'pages' ? PAGE_TYPE : INSTAGRAM_TYPE;
  const key = answer === 'pages' ? 'page_id' : 'instagram_user_id';
  const listed = resources
    .filter((r) => r.service === SERVICE_ID && r.type === type)
    .map((r) => ({ [key]: r.ref, name: r.displayName }));
  const answered = { [answer === 'pages' ? 'pages' : 'instagram_accounts']: listed };
  if (listed.length > 0) return answered;
  const unread = isRecord(root?.metadata?.unread) ? root.metadata.unread[type] : undefined;
  return {
    ...answered,
    note: `${EMPTY_NOTES[type]}${typeof unread === 'string' ? ` At the last refresh: ${unread}` : ''}`,
  };
}

/** Pages of an ad account's list read before a pixel or a video is taken for not its own. */
const LIST_PAGES = 10;

/** The ids (`field`) of a list of the ad account, page after page, at most `LIST_PAGES` of 100. */
async function* listed(
  ctx: AccountContext,
  path: string,
  fields: string,
): AsyncGenerator<Record<string, unknown>> {
  let after: string | undefined;
  for (let page = 0; page < LIST_PAGES; page++) {
    const query = `fields=${fields}&limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}`;
    const answer = await request(ctx, 'GET', `${path}?${query}`, isRecord);
    for (const item of isList(answer.data) ? answer.data : []) if (isRecord(item)) yield item;
    const paging = isRecord(answer.paging) ? answer.paging : {};
    const cursors = isRecord(paging.cursors) ? paging.cursors : {};
    if (typeof paging.next !== 'string' || typeof cursors.after !== 'string') return;
    after = cursors.after;
  }
}

/** The first pixel, image or video the call names that the ad account does not hold, or `null`. */
async function notListed(
  ctx: AccountContext,
  account: string,
  wanted: Listed,
): Promise<string | null> {
  for (const [edge, ids] of [
    ['adspixels', wanted.pixels],
    ['advideos', wanted.videos],
  ] as const) {
    if (ids === undefined || ids.length === 0) continue;
    const left = new Set(ids);
    for await (const item of listed(ctx, `/act_${account}/${edge}`, 'id')) {
      left.delete(String(item.id ?? ''));
      if (left.size === 0) break;
    }
    const [first] = left;
    if (first !== undefined) return first;
  }
  if (wanted.images !== undefined && wanted.images.length > 0) {
    const hashes = encodeURIComponent(JSON.stringify(wanted.images));
    const answer = await request(
      ctx,
      'GET',
      `/act_${account}/adimages?hashes=${hashes}&fields=hash`,
      isRecord,
    );
    const held = new Set(
      (isList(answer.data) ? answer.data : []).map((i) => (isRecord(i) ? String(i.hash) : '')),
    );
    const missing = wanted.images.find((hash) => !held.has(hash));
    if (missing !== undefined) return missing;
  }
  return null;
}

/** A video of the ad account with its processing status, or `null` when it holds none by that id. */
async function findVideo(
  ctx: AccountContext,
  account: string,
  video: string,
): Promise<Record<string, unknown> | null> {
  for await (const item of listed(ctx, `/act_${account}/advideos`, 'id,title,status,length')) {
    if (String(item.id ?? '') === video) return item;
  }
  return null;
}

/** An answer that is an error but no refusal: something was done, and it says what. */
function stoppedResult(payload: unknown): McpToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }], isError: true };
}

/**
 * A launch (spec §4): the campaign's ad sets and ads are read, every daily budget and bid is
 * checked against the ceilings of the moment, and only then are the paused ads activated, then
 * the paused ad sets, then the campaign, last: while it is paused nothing spends, so a launch
 * stopped halfway has spent nothing, and says what it activated.
 */
async function launch(
  ctx: ExecuteContext,
  account: string,
  campaign: string,
  token: string,
): Promise<McpToolResult> {
  const resource = ctx.resources.find(
    (r) =>
      r.service === SERVICE_ID &&
      (r.type ?? AD_ACCOUNT_TYPE) === AD_ACCOUNT_TYPE &&
      r.ref === account,
  );
  const BUDGETS = 'id,name,status,daily_budget,lifetime_budget';
  const head = await request(ctx, 'GET', `/${campaign}?fields=${BUDGETS}`, isRecord);
  const sets = await request(
    ctx,
    'GET',
    `/${campaign}/adsets?fields=${BUDGETS},bid_amount&limit=100`,
    isRecord,
  );
  const ads = await request(
    ctx,
    'GET',
    `/${campaign}/ads?fields=id,name,status&limit=100`,
    isRecord,
  );
  const items = (answer: Record<string, unknown>) =>
    (isList(answer.data) ? answer.data : []).filter(isRecord);
  const more = (answer: Record<string, unknown>) =>
    isRecord(answer.paging) && typeof answer.paging.next === 'string';
  if (more(sets) || more(ads)) {
    return refusalResult(
      `${TOOL.launchCampaign}: campaign ${campaign} holds more than 100 ad sets or ads; nothing was activated: activate them one by one`,
    );
  }
  const currency = resource === undefined ? null : currencyOf(resource);
  const offset = currency === null ? null : offsetOf(currency);
  const limit = (key: (typeof CEILINGS)[keyof typeof CEILINGS]): number | null => {
    const max = resource === undefined ? null : ceilingOf(resource, key);
    return max === null || offset === null ? null : toMinor(max, offset);
  };
  const maxBudget = limit(CEILINGS.dailyBudget);
  const maxBid = limit(CEILINGS.bid);
  const minor = (value: unknown): number => {
    const n = typeof value === 'string' || typeof value === 'number' ? Number(value) : 0;
    return Number.isFinite(n) ? n : 0;
  };
  let total = 0;
  for (const object of [head, ...items(sets)]) {
    const id = String(object.id ?? campaign);
    if (minor(object.lifetime_budget) > 0) {
      return refusalResult(
        `${TOOL.launchCampaign}: ${id} carries a lifetime budget, which no ceiling bounds; nothing was activated`,
      );
    }
    const budget = minor(object.daily_budget);
    const bid = minor(object.bid_amount);
    if (
      (budget > 0 && (maxBudget === null || budget > maxBudget)) ||
      (bid > 0 && (maxBid === null || bid > maxBid))
    ) {
      return refusalResult(
        `${TOOL.launchCampaign}: ${id} carries a daily budget or a bid that is not within the ceilings of ad account ${account} as they are now; nothing was activated: lower it with set_daily_budget or set_bid, or ask the owner to raise the ceiling`,
      );
    }
    total += budget;
  }
  const activated: { ads: string[]; ad_sets: string[]; campaign: string | null } = {
    ads: [],
    ad_sets: [],
    campaign: null,
  };
  const paused = (answer: Record<string, unknown>) =>
    items(answer)
      .filter(
        (o) => o.status === 'PAUSED' && typeof o.id === 'string' && /^[0-9]{1,25}$/.test(o.id),
      )
      .map((o) => o.id as string);
  const activate = (id: string) =>
    request(ctx, 'POST', `/${id}`, anyJson, new URLSearchParams({ status: 'ACTIVE' }));
  try {
    for (const id of paused(ads)) {
      await activate(id);
      activated.ads.push(id);
    }
    for (const id of paused(sets)) {
      await activate(id);
      activated.ad_sets.push(id);
    }
    await activate(campaign);
    activated.campaign = campaign;
  } catch (error) {
    if (!(error instanceof UpstreamHttpError) || error instanceof UpstreamAuthError) throw error;
    return stoppedResult(
      withholdToken(
        {
          launched: false,
          spending: false,
          activated,
          stopped_by: error.message,
          note: 'The campaign is still paused, so nothing spends; what was activated stays active and shows once the campaign is launched.',
        },
        token,
      ),
    );
  }
  return jsonResult({
    launched: true,
    activated,
    daily_budget_total: offset === null ? null : total / offset,
    currency,
  });
}

/** The mission's ad accounts with the ceilings their owner set, from the resources. */
export function missionAccounts(resources: readonly Resource[]) {
  return resources
    .filter((r) => r.service === SERVICE_ID && (r.type ?? AD_ACCOUNT_TYPE) === AD_ACCOUNT_TYPE)
    .map((r) => ({
      ad_account: r.ref,
      name: r.displayName,
      currency: currencyOf(r),
      max_daily_budget: ceilingOf(r, CEILINGS.dailyBudget),
      max_bid: ceilingOf(r, CEILINGS.bid),
    }));
}

/**
 * An answer without its `paging.next` / `paging.previous` links, and with
 * every occurrence of the token replaced, at any depth.
 */
export function withholdToken(value: unknown, token: string): unknown {
  if (typeof value === 'string')
    return token.length > 0 ? value.split(token).join(TOKEN_WITHHELD) : value;
  if (Array.isArray(value)) return value.map((v) => withholdToken(v, token));
  if (!isRecord(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    if (key === 'paging' && isRecord(inner)) {
      out.paging = withholdToken(
        Object.fromEntries(Object.entries(inner).filter(([k]) => k !== 'next' && k !== 'previous')),
        token,
      );
    } else {
      out[key] = withholdToken(inner, token);
    }
  }
  return out;
}

/**
 * One resource per ad account the system user was assigned, with its
 * currency and empty ceilings the owner fills (`["50"]`, major units). One page
 * of 100 is read: when Meta names a next page, the list is flagged as cut
 * (`truncated`), so no ad account past it is taken for gone.
 */
export async function discoverMetaAdsResources(
  ctx: AccountContext,
): Promise<readonly Resource[] | DiscoveredResources> {
  const me = await request(ctx, 'GET', '/me?fields=id,name', isRecord);
  const id = typeof me.id === 'string' && /^[0-9]{1,25}$/.test(me.id) ? me.id : null;
  if (id === null) throw new UpstreamProtocolError(`${SERVICE_ID}: /me names no system user id`);
  const answer = await request(
    ctx,
    'GET',
    `/${id}/assigned_ad_accounts?fields=account_id,name,currency&limit=100`,
    isRecord,
  );
  // SDK 6: the root first, the business of the system user, known by the system user's id.
  const root: Resource = {
    service: SERVICE_ID,
    ref: id,
    type: BUSINESS_TYPE,
    displayName: typeof me.name === 'string' && me.name !== '' ? me.name : id,
  };
  const accounts = (isList(answer.data) ? answer.data : []).flatMap((account): Resource[] => {
    if (
      !isRecord(account) ||
      typeof account.account_id !== 'string' ||
      !/^[1-9][0-9]{0,24}$/.test(account.account_id)
    ) {
      return [];
    }
    return [
      {
        service: SERVICE_ID,
        ref: account.account_id,
        type: AD_ACCOUNT_TYPE,
        parent: id,
        displayName:
          typeof account.name === 'string' && account.name !== ''
            ? account.name
            : account.account_id,
        metadata: {
          currency: typeof account.currency === 'string' ? account.currency : null,
          [CEILINGS.dailyBudget]: [],
          [CEILINGS.bid]: [],
        },
      },
    ];
  });
  const identities = await discoverIdentities(
    ctx,
    id,
    accounts.map((account) => account.ref),
  );
  // A refused list stays on the root too: an empty list_pages reads it to tell the agent why.
  const unread = identities.unread;
  const rooted: Resource =
    unread.length > 0
      ? {
          ...root,
          metadata: { unread: Object.fromEntries(unread.map((u) => [u.type, u.reason])) },
        }
      : root;
  const resources = [rooted, ...accounts, ...identities.resources];
  const cut =
    (isRecord(answer.paging) && typeof answer.paging.next === 'string') || identities.truncated;
  if (!cut && unread.length === 0) return resources;
  return {
    resources,
    ...(cut ? { truncated: true } : {}),
    ...(unread.length > 0 ? { unread } : {}),
  };
}

/** Meta's error code and message out of a refusal, every long run of digits (an id) left out. */
export function metaRefusalOf(error: UpstreamHttpError): string {
  const code = /"code"\s*:\s*(\d{1,6})\b/.exec(error.message)?.[1];
  const said = /"message"\s*:\s*"((?:[^"\\]|\\.){1,300})"/.exec(error.message)?.[1];
  const message = (said ?? `HTTP ${error.status}`).replace(/\\(.)/g, '$1').replace(/\d{6,}/g, '…');
  return `${code !== undefined ? `code ${code}, ` : ''}“${message.trim()}”`;
}

/** What the owner reads when Meta refused the list of Pages (`DiscoveredResources.unread`). */
function pagesUnread(refusal: string): string {
  return `Meta refused the list of Pages (${refusal}). The token likely lacks pages_show_list or pages_read_engagement: generate a new System User token with the five permissions of the connect guide, reconnect, then refresh.`;
}

/** What the owner reads when Meta refused an ad account's Instagram accounts. */
function instagramUnread(refusal: string): string {
  return `Meta refused the list of Instagram accounts of an ad account (${refusal}). Check that the token holds ads_read and that the Instagram account is added to the ad account (Business Settings › Instagram accounts › Add assets), then refresh.`;
}

const PAGE_FIELDS = 'id,name,tasks';

/**
 * The Pages the system user may advertise for (task ADVERTISE), and the Instagram accounts its ad
 * accounts may advertise as. A token without the Page permissions (made before 3.0.0) lists no
 * Page: its ad accounts still are, and the connect guide says to generate a new token.
 *
 * The Instagram accounts come from each ad account's `instagram_accounts` edge, the one Meta's
 * Instagram ads guide reads for the id a creative names, never from the Page's
 * `instagram_business_account`: that one is an Instagram user node, which needs
 * `instagram_basic`, and the Marketing API use case does not offer that permission.
 */
async function discoverIdentities(
  ctx: AccountContext,
  business: string,
  adAccounts: readonly string[],
): Promise<{ resources: Resource[]; truncated: boolean; unread: UnreadType[] }> {
  const digits = (value: unknown): value is string =>
    typeof value === 'string' && /^[1-9][0-9]{0,24}$/.test(value);
  const named = (value: unknown, fallback: string) =>
    typeof value === 'string' && value !== '' ? value : fallback;
  const resources: Resource[] = [];
  const unread: UnreadType[] = [];
  let truncated = false;
  const pages = await readOrRefusal(ctx, `/me/accounts?fields=${PAGE_FIELDS}&limit=100`);
  const listedPages = pages instanceof UpstreamHttpError ? null : pages;
  if (pages instanceof UpstreamHttpError) {
    unread.push({ type: PAGE_TYPE, reason: pagesUnread(metaRefusalOf(pages)) });
  }
  for (const page of isList(listedPages?.data) ? listedPages.data : []) {
    if (!isRecord(page) || !digits(page.id)) continue;
    if (isList(page.tasks) && !page.tasks.includes('ADVERTISE')) continue;
    resources.push({
      service: SERVICE_ID,
      ref: page.id,
      type: PAGE_TYPE,
      parent: business,
      displayName: named(page.name, page.id),
    });
  }
  truncated ||= isRecord(listedPages?.paging) && typeof listedPages.paging.next === 'string';
  const seen = new Set<string>();
  for (const account of adAccounts) {
    const answer = await readOrRefusal(
      ctx,
      `/act_${account}/instagram_accounts?fields=id,username&limit=100`,
    );
    if (answer instanceof UpstreamHttpError) {
      // Said once, whichever ad account met it: the sentence names none.
      if (!unread.some((u) => u.type === INSTAGRAM_TYPE)) {
        unread.push({
          type: INSTAGRAM_TYPE,
          reason: instagramUnread(metaRefusalOf(answer)),
        });
      }
      continue;
    }
    for (const instagram of isList(answer.data) ? answer.data : []) {
      if (!isRecord(instagram) || !digits(instagram.id) || seen.has(instagram.id)) continue;
      seen.add(instagram.id);
      resources.push({
        service: SERVICE_ID,
        ref: instagram.id,
        type: INSTAGRAM_TYPE,
        parent: business,
        displayName: named(instagram.username, instagram.id),
      });
    }
    truncated ||= isRecord(answer.paging) && typeof answer.paging.next === 'string';
  }
  return { resources, truncated, unread };
}

/**
 * A list Meta may refuse to this token (a permission it lacks): the refusal is returned, for the
 * discovery to name it (`unread`); a bad token throws.
 */
async function readOrRefusal(
  ctx: AccountContext,
  path: string,
): Promise<Record<string, unknown> | UpstreamHttpError> {
  try {
    return await request(ctx, 'GET', path, isRecord);
  } catch (error) {
    if (error instanceof UpstreamHttpError && !(error instanceof UpstreamAuthError)) return error;
    throw error;
  }
}

function send(ctx: AccountContext, req: GraphRequest): Promise<unknown> {
  const query = req.query
    ? Object.entries(req.query)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&')
    : '';
  const path = `${req.path}${query ? `?${query}` : ''}`;
  return request(
    ctx,
    req.method,
    path,
    anyJson,
    req.form ? new URLSearchParams(req.form) : undefined,
  );
}

function tokenOf(ctx: AccountContext): string {
  const secret = expectCredentialKind(SERVICE_ID, ctx.credential, 'api-key');
  const token = secret.fields[TOKEN_FIELD];
  if (!token) throw new Error(`${SERVICE_ID}: the credential has no '${TOKEN_FIELD}' field`);
  return token;
}

/** Meta's code of an invalid or expired token (OAuthException), answered with a 400. */
const INVALID_TOKEN = /"code"\s*:\s*190\b/;

/** Meta's error 1885183: a creative refused because the app behind the token is in development. */
const APP_IN_DEVELOPMENT = /\b1885183\b/;

/** What follows Meta's own refusal 1885183, for the agent to relay to the owner. */
export const APP_IN_DEVELOPMENT_HINT =
  'Meta refuses a creative made through an app in development mode, even a paused one: the owner switches the Meta app behind the token to Live (App Dashboard, app mode toggle), then the same call can be sent again. Nothing was created.';

/**
 * One call to the Graph API with the account's token ; a failure is thrown,
 * typed. Meta answers an invalid token 400 with code 190 : it is thrown as a
 * 401, so the host marks the account expired.
 */
export async function request<T>(
  ctx: AccountContext,
  method: string,
  path: string,
  guard: Guard<T>,
  body?: URLSearchParams,
): Promise<T> {
  const token = tokenOf(ctx);
  try {
    return await httpJson(
      ctx,
      {
        url: `${GRAPH_API_BASE}${path}`,
        method,
        headers: { authorization: `Bearer ${token}` },
        ...(body !== undefined ? { rawBody: body } : {}),
        what: `Meta ${method} ${path.split('?')[0]}`,
      },
      guard,
    );
  } catch (error) {
    if (error instanceof UpstreamHttpError && INVALID_TOKEN.test(error.message)) {
      throw new UpstreamAuthError(error.message, 401);
    }
    if (
      error instanceof UpstreamHttpError &&
      !(error instanceof UpstreamAuthError) &&
      APP_IN_DEVELOPMENT.test(error.message)
    ) {
      throw new UpstreamHttpError(`${error.message} — ${APP_IN_DEVELOPMENT_HINT}`, error.status);
    }
    throw error;
  }
}
