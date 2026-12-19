/**
 * The plugin's rate ceiling (risk model §4bis, §8): a speed a plugin declares to protect its
 * service's API, applied to every call on an account whatever the mission. No user sets or
 * raises it. It is judged right after the call is split into parts and before the five
 * refusals: a call over it is answered `rate-limited` with `retry_after_seconds`, raises no
 * request, counts nothing against any label's limit, and leaves its audit record.
 *
 * Where it sits: `withCeiling` wraps the bare resource stage, inside `withLabelAsk` (whose
 * requests a call over the ceiling never raises); `withCeilingRecord` wraps the upstream stage,
 * so only a call that reaches the service is recorded against the ceiling. The windows live in
 * memory, like the surface rate limits (ADR atomic-budget-accounting: a restart forgives a few
 * seconds of rate, never a count).
 *
 * The key is explicit — the service, the account, the grain the plugin declares the ceiling
 * on — and the limit is passed in (`judgeCeiling`). SDK 5.x declares it per catalog risk entry
 * (`infra_limits.calls_per_minute_max`, a window of sixty seconds): the grain is that entry's
 * id. SDK 6 declares it per action (`ActionDeclaration.rateCeiling`): the grain is the
 * action id, the limit its `{ calls, windowSeconds }`.
 */
import type {
  CallRequest,
  MissionAccount,
  MissionContext,
  ResourceStage,
  UpstreamStage,
} from '@vaubaan/gateway-core';
import { refuse, splitCall, splitsIntoParts, type PartsSplitter } from '@vaubaan/gateway-core';
import { findRiskEntry, risksTouchedByAll } from '@vaubaan/policy-engine';
import type { PluginRegistry, ServicePlugin } from '@vaubaan/plugin-sdk';
import { SECONDS_PER_MINUTE } from '@vaubaan/shared/time';

import type { SlidingWindows } from '../rate-limit';
import type { AccountsRepo } from '../store';
import { missionResourceOf } from './mission-context';
import { classifySafely, partsAccountOf, withRoot } from './resource-stage';

/** What one ceiling is kept per. */
export interface CeilingKey {
  readonly service: string;
  readonly accountId: string;
  /** What the plugin declares the ceiling on: a catalog risk entry (SDK 5.x), an action (SDK 6). */
  readonly grain: string;
}

/** At most `calls` calls per `windowSeconds`. */
export interface CeilingLimit {
  readonly calls: number;
  readonly windowSeconds: number;
}

/** One ceiling a call is under: its key and its limit. */
export interface CallCeiling {
  readonly key: CeilingKey;
  readonly limit: CeilingLimit;
}

const MS_PER_SECOND = 1000;

function windowKeyOf(key: CeilingKey): string {
  return `ceiling:${key.service}:account:${key.accountId}:${key.grain}`;
}

/**
 * Is the call over this ceiling? `null` under it; else how long to wait before one more call
 * fits (at least one second). Reads the window, records nothing.
 */
export function judgeCeiling(
  windows: Pick<SlidingWindows, 'peek'>,
  key: CeilingKey,
  limit: CeilingLimit,
  nowMs: number,
): { readonly retryAfterSeconds: number } | null {
  const probe = windows.peek(windowKeyOf(key), limit.windowSeconds * MS_PER_SECOND, nowMs);
  if (probe.count < limit.calls) return null;
  return { retryAfterSeconds: Math.max(1, Math.ceil(probe.retryAfterMs / MS_PER_SECOND)) };
}

/** Records one call that reached the service under this ceiling. */
export function recordCeiling(
  windows: Pick<SlidingWindows, 'push'>,
  key: CeilingKey,
  limit: CeilingLimit,
  nowMs: number,
): void {
  windows.push(windowKeyOf(key), limit.windowSeconds * MS_PER_SECOND, nowMs);
}

export interface CeilingDeps {
  readonly registry: Pick<PluginRegistry, 'get'>;
  readonly accounts: Pick<AccountsRepo, 'listResources'>;
  readonly windows: SlidingWindows;
  readonly nowMs?: () => number;
}

/**
 * The ceilings of one call on one account, SDK 5.x: the call split into parts by the plugin
 * over every resource the account lists, each part's catalog entries, those that declare
 * `calls_per_minute_max`. None when the plugin declines the call (it is `call-declined` then)
 * or its catalog declares no ceiling.
 */
async function ceilingsOf(
  deps: CeilingDeps,
  call: CallRequest,
  account: MissionAccount,
): Promise<CallCeiling[]> {
  const registered = deps.registry.get(account.service);
  if (!registered) return [];
  const { catalog, plugin } = registered;
  if (splitsIntoParts(plugin)) return actionCeilingsOf(deps, plugin, call, account);
  if (
    !catalog.entries.some(({ entry }) => entry.infra_limits?.calls_per_minute_max !== undefined)
  ) {
    return [];
  }
  const known = (await deps.accounts.listResources(account.id)).map((record) =>
    missionResourceOf(account, record),
  );
  const outcome = classifySafely(plugin, call, known, account);
  if (!('slices' in outcome)) return [];
  return risksTouchedByAll(outcome.slices, catalog).flatMap((riskId) => {
    const calls = findRiskEntry(catalog, riskId)?.infra_limits?.calls_per_minute_max;
    return calls === undefined
      ? []
      : [
          {
            key: { service: account.service, accountId: account.id, grain: riskId },
            limit: { calls, windowSeconds: SECONDS_PER_MINUTE },
          },
        ];
  });
}

/**
 * The ceilings of one call on one account, SDK 6: the call split into parts over every
 * resource the account lists, each part's action, those that declare `rateCeiling`, each
 * once. None when the plugin declines the call (it is `call-declined` then).
 */
async function actionCeilingsOf(
  deps: CeilingDeps,
  plugin: PartsSplitter & Pick<ServicePlugin, 'actions'>,
  call: CallRequest,
  account: MissionAccount,
): Promise<CallCeiling[]> {
  const declared = (plugin.actions ?? []).filter((action) => action.rateCeiling !== undefined);
  if (declared.length === 0) return [];
  const known = (await deps.accounts.listResources(account.id)).map((record) =>
    missionResourceOf(account, record),
  );
  const outcome = splitCall(
    plugin,
    call.tool,
    call.args,
    withRoot(known, plugin, account),
    partsAccountOf(account),
  );
  if ('declined' in outcome) return [];
  const touched = new Set(outcome.parts.map((part) => part.action));
  return declared.flatMap((action) =>
    touched.has(action.id) && action.rateCeiling
      ? [
          {
            key: { service: account.service, accountId: account.id, grain: action.id },
            limit: action.rateCeiling,
          },
        ]
      : [],
  );
}

/** The ceilings of a call, read once per call and account (the stage and the record share them). */
function ceilingReader(deps: CeilingDeps) {
  const read = new WeakMap<CallRequest, Map<string, Promise<CallCeiling[]>>>();
  return (call: CallRequest, account: MissionAccount): Promise<CallCeiling[]> => {
    const byAccount = read.get(call) ?? new Map<string, Promise<CallCeiling[]>>();
    read.set(call, byAccount);
    const known = byAccount.get(account.id);
    if (known) return known;
    const ceilings = ceilingsOf(deps, call, account);
    byAccount.set(account.id, ceilings);
    return ceilings;
  };
}

/** The account of the mission a resolution names: its target, or the one a refusal names. */
function accountOf(
  ctx: MissionContext,
  resolution: Awaited<ReturnType<ResourceStage['resolve']>>,
): MissionAccount | null {
  if (resolution.ok) return resolution.target.account;
  if (!('refusal' in resolution)) return null;
  const { refusal } = resolution;
  if (refusal.code !== 'label-not-in-mission' && refusal.code !== 'resource-unsorted') return null;
  const id = refusal.account?.id;
  return id === undefined ? null : (ctx.accounts.find((a) => a.id === id) ?? null);
}

/** The two halves of the ceiling: the judgement on the resource stage, the record on upstream. */
export function pluginCeiling(deps: CeilingDeps): {
  readonly withCeiling: (stage: ResourceStage) => ResourceStage;
  readonly withCeilingRecord: (stage: UpstreamStage) => UpstreamStage;
} {
  const nowMs = deps.nowMs ?? (() => Date.now());
  const ceilingsFor = ceilingReader(deps);
  return {
    withCeiling: (stage) => ({
      async resolve(ctx, call) {
        const resolution = await stage.resolve(ctx, call);
        const account = accountOf(ctx, resolution);
        if (account === null) return resolution;
        const now = nowMs();
        for (const { key, limit } of await ceilingsFor(call, account)) {
          const over = judgeCeiling(deps.windows, key, limit, now);
          if (over === null) continue;
          return {
            ok: false,
            refusal: refuse.rateLimited({
              risk_id: key.grain,
              limit: { max: limit.calls, window_seconds: limit.windowSeconds },
              retry_after_seconds: over.retryAfterSeconds,
            }),
          };
        }
        return resolution;
      },
    }),
    withCeilingRecord: (stage) => ({
      async execute(ctx, call, target) {
        const now = nowMs();
        for (const { key, limit } of await ceilingsFor(call, target.account)) {
          recordCeiling(deps.windows, key, limit, now);
        }
        return stage.execute(ctx, call, target);
      },
    }),
  };
}
