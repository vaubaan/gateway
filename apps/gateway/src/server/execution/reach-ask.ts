/**
 * The request of a call refused on a resource the mission does not reach (spec §3.3 bis, §3.4;
 * ADR a-refused-resource-raises-one-reach-request-telling-nothing-of-it; decision P852, option
 * B). The resource stage answers `label-not-in-mission` alike whether the resource sits in a label
 * the mission does not hold, in Unsorted, on an account the mission does not hold, or is listed by
 * no account; this raises one "reach this resource" for it, carrying only the type and the ref the
 * call gave and the account the agent named, if any. Nothing is read of where the resource is:
 * the person answering finds it on their own accounts when they open the request.
 *
 * Two exceptions, where the agent knows the resource exists, ask nothing and say so: a resource
 * a call of this same mission created, before the discovery that reads its facts has run; and a
 * ref a git push names that the service advertises, which the account does not list yet and
 * whose rules cannot place it without a fact discovery reads (`undiscovered`, P934: a branch
 * made elsewhere since the last discovery, maybe protected). The latter schedules that
 * discovery, so the retry the refusal advises is decided on the service's facts; asking now
 * would ask for a label the branch may not be in, main's maybe. A call naming no resource, on an account whose root the mission does not hold, is the
 * risk stage's (`grant-ask.ts`, "add this label" for the root), never this.
 *
 * Wraps the resource stage outside the plugin's ceiling (`ceiling.ts`), which never judges such a
 * refusal. An open request for the same type, ref and named account is reused; past the daily cap
 * none is raised and the refusal says so.
 */
import {
  fingerprintArguments,
  requestCappedSentence,
  requestRaisedSentence,
  REACHER_MAY_ADD,
  type CallRequest,
  type CitedResource,
  type LabelNotInMissionRefusal,
  type MissionContext,
  type Refusal,
  type ResourceResolution,
  type ResourceStage,
} from '@vaubaan/gateway-core';

import type { PluginRegistry } from '@vaubaan/plugin-sdk';

import type { InstanceConfig } from '../config';
import type { NotificationEvents } from '../notifications/events';
import { requestUrl } from '../requests/url';
import type { Store } from '../store';
import type { Clock } from '../store/clock';
import { DAILY_CAP } from '../store/repositories/request-raise';

export interface ReachAskDeps {
  /** The requests, and the accounts' resources a cited ref is looked up in (`givenValueOf`). */
  readonly store: Pick<Store, 'requests' | 'accounts'>;
  /** Which service the refused call's tool belongs to: whose accounts a creation is read on. */
  readonly registry: Pick<PluginRegistry, 'serviceForTool'>;
  /** Where a request's URL points, and how long a request stays open. */
  readonly config: Pick<InstanceConfig, 'publicUrl' | 'requests'>;
  readonly clock: Clock;
  /** Rings the bells of the request's answerers when one is opened. */
  readonly notifications: Pick<NotificationEvents, 'requestOpened'>;
  /**
   * Whether a creating call of the mission recorded the resource on the account and the
   * discovery that reads its facts has not run yet (`DiscoveryAfterCall.awaits`).
   */
  readonly awaitingDiscovery: (missionId: string, accountId: string, ref: string) => boolean;
  /**
   * Schedules the discovery of the accounts of the mission of the tool's service, after a git
   * push refused on a ref they do not list yet (`DiscoveryAfterCall.schedule`).
   */
  readonly discover: (ctx: MissionContext, accountId: string, tool: string) => void;
}

/** The last sentence of a refusal on a resource this mission just created, before discovery has read it. */
export const JUST_CREATED_SENTENCE =
  'This resource was just created and the account is reading its facts at the service (discovery in progress): it is held where they are known to put it only once that is done. Retry in a few seconds; nothing was asked.';

/** The last sentence of a refusal on a ref a git push names that the account has not discovered yet. */
export const NOT_DISCOVERED_SENTENCE =
  'The service holds this branch, but the account has not discovered it yet: it was made since the last discovery, and its facts (its protection) decide which label holds it. The account is reading them now (discovery in progress). Push again in a few seconds; nothing was asked.';

/** What a yes does, as the refusal tells the agent: nothing of where the resource is. */
const REACH_YES =
  'a person who reaches the mission answers it, and a yes lets this mission reach the resource';

type Refused = Extract<ResourceResolution, { refusal: Refusal }>;

export function withReachAsk(stage: ResourceStage, deps: ReachAskDeps): ResourceStage {
  return {
    async resolve(ctx, call) {
      const resolution = await stage.resolve(ctx, call);
      if (resolution.ok || !('refusal' in resolution)) return resolution;
      const { refusal, cited } = resolution;
      if (refusal.code !== 'label-not-in-mission' || cited === undefined) return resolution;
      if (resolution.undiscovered === true) return notDiscovered(deps, ctx, call, refusal, cited);
      // The record of the call keeps what it named; the refusal does not (P852).
      return { ...(await askToReach(deps, ctx, call, refusal, cited)), cited };
    },
  };
}

async function askToReach(
  deps: ReachAskDeps,
  ctx: MissionContext,
  call: CallRequest,
  refusal: LabelNotInMissionRefusal,
  cited: CitedResource,
): Promise<Refused> {
  if (createdByThisMission(deps, ctx, call, cited.ref)) {
    return { ok: false, refusal: withLastSentence(refusal, JUST_CREATED_SENTENCE) };
  }
  const now = deps.clock.now();
  const raised = await deps.store.requests.raise({
    missionId: ctx.mission.id,
    sort: 'reach-resource',
    // Cited, and reused, on the value the agent gave (P852): a name and the ref it resolves to
    // never share a request, so the request id never tells the agent they name one resource.
    cited: { type: cited.type, ref: await givenValueOf(deps, ctx, call, cited) },
    // The account the agent named, never one read off the resource.
    ...(refusal.account ? { accountId: refusal.account.id } : {}),
    tool: call.tool,
    fingerprint: fingerprintArguments(call.args),
    arguments: call.args,
    expiresAt: new Date(now.getTime() + deps.config.requests.expirySeconds * 1000).toISOString(),
  });
  if (raised.status === 'capped') {
    return { ok: false, refusal: withLastSentence(refusal, requestCappedSentence(DAILY_CAP)) };
  }
  // After the request is written; its answerers hear of a new one only.
  if (raised.opened) {
    deps.notifications.requestOpened({
      requestId: raised.record.id,
      missionId: ctx.mission.id,
      request: 'reach-resource',
      tool: call.tool,
    });
  }
  const url = requestUrl(deps.config.publicUrl, raised.record.id);
  const sentence = requestRaisedSentence({ asked: 'A request to reach it', yes: REACH_YES, url });
  return {
    ok: false,
    refusal: {
      ...withLastSentence(refusal, sentence),
      request_id: raised.record.id,
      request_url: url,
    },
  };
}

/**
 * A git push's ref the account does not list yet (P934): refused with nothing asked, and the
 * discovery of the mission's accounts of the tool's service scheduled, so that the retry is
 * decided on what the service says of the ref.
 */
function notDiscovered(
  deps: Pick<ReachAskDeps, 'registry' | 'discover'>,
  ctx: MissionContext,
  call: CallRequest,
  refusal: LabelNotInMissionRefusal,
  cited: CitedResource,
): Refused {
  const service = deps.registry.serviceForTool(call.tool)?.plugin.id;
  for (const account of ctx.accounts) {
    if (account.service === service) deps.discover(ctx, account.id, call.tool);
  }
  return { ok: false, refusal: withLastSentence(refusal, NOT_DISCOVERED_SENTENCE), cited };
}

/**
 * The value the call named the cited resource by: its ref when the arguments carry it, else the
 * name of the one live resource of that ref on the mission's accounts of the tool's service,
 * when the arguments carry that name, no other live resource of its account bears it and the
 * ref is not spelled from it (a GitHub branch `owner/repo:main` named `main`, the repository
 * given beside it); else the ref, as the resource stage read it (a name the plugin matched
 * otherwise, case aside).
 */
async function givenValueOf(
  deps: Pick<ReachAskDeps, 'registry' | 'store'>,
  ctx: MissionContext,
  call: CallRequest,
  cited: CitedResource,
): Promise<string> {
  const given = new Set(stringsOf(call.args));
  if (given.has(cited.ref)) return cited.ref;
  const service = deps.registry.serviceForTool(call.tool)?.plugin.id;
  for (const account of ctx.accounts.filter((a) => a.service === service)) {
    const live = (await deps.store.accounts.listResources(account.id)).filter(
      (r) => r.staleSince === null,
    );
    const name = live.find((r) => r.ref === cited.ref)?.displayName;
    if (name === undefined || name === null || !given.has(name) || cited.ref.includes(name)) {
      continue;
    }
    // A name two resources of the account bear names neither: the ref stays.
    if (live.filter((r) => r.displayName === name).length === 1) return name;
  }
  return cited.ref;
}

/** Every string the arguments hold, however deep. */
function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf);
  return [];
}

/** Whether a call of this mission created the cited resource on one of its accounts of the tool's service, and discovery has not read it yet. */
function createdByThisMission(
  deps: Pick<ReachAskDeps, 'registry' | 'awaitingDiscovery'>,
  ctx: MissionContext,
  call: CallRequest,
  ref: string,
): boolean {
  const service = deps.registry.serviceForTool(call.tool)?.plugin.id;
  return ctx.accounts.some(
    (account) =>
      account.service === service && deps.awaitingDiscovery(ctx.mission.id, account.id, ref),
  );
}

/** The stage's hint, its context kept, its last sentence (`REACHER_MAY_ADD`) replaced. */
function withLastSentence(
  refusal: LabelNotInMissionRefusal,
  sentence: string,
): LabelNotInMissionRefusal {
  const hint = refusal.hint.includes(REACHER_MAY_ADD)
    ? refusal.hint.replace(REACHER_MAY_ADD, sentence)
    : `${refusal.hint} ${sentence}`;
  return { ...refusal, hint };
}
