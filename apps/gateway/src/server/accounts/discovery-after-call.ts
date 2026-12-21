/**
 * Discovery after a creating call (ADR created-resources-join-the-mission), or
 * after a revealing one (ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A call that succeeded through the execution door, of a tool its plugin lists
 * in `resourceCreatingTools` (`fly__create_app`), created a resource the
 * account does not know yet. The door hands the call to `afterCall` once it
 * has its answer; the account's discovery then runs again — a user's
 * "Refresh", same merge (`AccountService.discoverAfterCall`) — so the new
 * resource is listed with the labels the account's patterns give it, and a
 * mission holding one of them now and later reaches it from the next call on.
 *
 *   off the request path   `afterCall` returns at once; the discovery starts on
 *                          a later turn of the event loop (`defer`), so the
 *                          agent's answer never waits for it
 *   coalesced              per account, one discovery in flight and at most
 *                          one queued: a burst of creations is two discoveries,
 *                          not one per call
 *   bounded retry          a discovery that failed, or that found nothing new
 *                          (a service that lists a resource a moment after
 *                          creating it), is run again after each delay of
 *                          `retryDelaysMs`, then given up
 *   audited once           one `resources-discovered` entry per scheduled
 *                          discovery, `after.cause = 'after-a-call'`, with the
 *                          mission, the tool, the attempts and how many refs it
 *                          added; the actor is the human behind the call's key
 *   never fails a call     an error is logged with the account id, the tool
 *                          and the mission — never the call's arguments
 *   revealing calls        a tool of `resourceRevealingTools` (a listing of
 *                          preview branches) schedules the same discovery,
 *                          tried once: no retry when it adds nothing
 *
 * Single process: the in-flight map is local (`// single-process only`), like
 * the broker's refresh lock; a hosted deployment with several processes would
 * run at most one discovery per process and account.
 */
import type { MissionContext } from '@vaubaan/gateway-core';
import { creatingToolsOf, type PluginRegistry } from '@vaubaan/plugin-sdk';

import type { Logger } from '../logging';
import type { AfterCallDiscovery, AccountService, DiscoveryAfterCallCause } from './service';

/** Delays before looking again when a discovery failed or found nothing new. */
export const DISCOVERY_AFTER_CALL_RETRY_DELAYS_MS: readonly number[] = [2_000, 10_000];

/** What the door knows of a call it answered. */
export interface AnsweredCall {
  readonly tool: string;
  /** The account the call was resolved to (`CallAuditEntry.account_id`). */
  readonly accountId: string | null;
  /**
   * The holdings the call was judged against (`CallAuditEntry.holding_ids`,
   * risk model §4.7): what it created joins the first. Absent: the first set of the
   * account.
   */
  readonly holdingIds?: readonly string[];
  /** What the plugin returned: an `isError` result is a call the plugin declined. */
  readonly result: unknown;
  /**
   * The call's arguments, for the plugin's `createdResources` (ADR
   * created-resources-join-the-mission). Never logged, never audited.
   */
  readonly args?: Readonly<Record<string, unknown>>;
}

/** A scheduled discovery: why, and who is behind it. */
export interface ScheduledCause extends DiscoveryAfterCallCause {
  /** The audit's actor: the mission's creator, as information (`callerUserId`). */
  readonly userId: string;
  /**
   * The refs the call created, already recorded on the account (ADR
   * created-resources-join-the-mission): the discovery looks again while it does not
   * return them. Empty: it looks again while it adds nothing.
   */
  readonly createdRefs?: readonly string[];
  /**
   * A revealing call (`resourceRevealingTools`, a listing): one discovery, never
   * looked at again when it adds nothing — finding nothing new is the usual answer.
   */
  readonly once?: boolean;
}

export interface DiscoveryAfterCallDeps {
  readonly registry: Pick<PluginRegistry, 'serviceForTool'>;
  readonly service: Pick<AccountService, 'discoverAfterCall' | 'auditDiscoveryAfterCall'>;
  readonly logger: Logger;
  readonly retryDelaysMs?: readonly number[];
  /** Runs `fn` after the current request is answered; default `setTimeout(fn, 0)`. */
  readonly defer?: (fn: () => void) => void;
  /** Waits `ms` before looking again; default a timer that `stop()` cuts short. */
  readonly sleep?: (ms: number) => Promise<void>;
}

interface InFlight {
  readonly done: Promise<void>;
  queued: ScheduledCause | null;
}

export class DiscoveryAfterCall {
  private readonly inFlight = new Map<string, InFlight>(); // single-process only
  private readonly retryDelaysMs: readonly number[];
  private readonly defer: (fn: () => void) => void;
  private readonly sleep: (ms: number) => Promise<void>;
  private stopped = false;
  /** The refs a creating call recorded, per account, until their discovery has run. */
  private readonly awaiting = new Map<string, Map<string, number>>(); // single-process only
  /** The missions whose call created each awaited ref, per account (P852: their own only). */
  private readonly createdBy = new Map<string, Map<string, Set<string>>>(); // single-process only
  /** Wakes the retries waiting on the default timer, so `stop()` does not wait for them. */
  private readonly sleepers = new Set<() => void>();

  constructor(private readonly deps: DiscoveryAfterCallDeps) {
    this.retryDelaysMs = deps.retryDelaysMs ?? DISCOVERY_AFTER_CALL_RETRY_DELAYS_MS;
    this.defer = deps.defer ?? ((fn) => void setTimeout(fn, 0));
    this.sleep = deps.sleep ?? ((ms) => this.timer(ms));
  }

  /**
   * The door's hook, called with every allowed call it answered. Schedules a
   * discovery of the call's account when the call succeeded (not an
   * `isError` result) and its tool is one the plugin declares as creating a
   * resource, or as revealing some (tried once). Returns whether it scheduled one. Never throws, never waits.
   * `createdRefs`: what the call created, as `CreatedResources` recorded it.
   */
  afterCall(ctx: MissionContext, call: AnsweredCall, createdRefs: readonly string[] = []): boolean {
    if (this.stopped || call.accountId === null || isErrorResult(call.result)) return false;
    const registered = this.deps.registry.serviceForTool(call.tool);
    const plugin = registered?.plugin;
    const creating = plugin !== undefined && creatingToolsOf(plugin).includes(call.tool);
    const revealing = plugin?.resourceRevealingTools?.includes(call.tool) === true;
    if (!plugin || (!creating && !revealing)) return false;
    const account = ctx.accounts.find((c) => c.id === call.accountId);
    if (!account || account.service !== plugin.id) return false;
    this.schedule(call.accountId, {
      missionId: ctx.mission.id,
      tool: call.tool,
      userId: callerUserId(ctx),
      ...(createdRefs.length > 0 ? { createdRefs } : {}),
      ...(creating ? {} : { once: true }),
    });
    return true;
  }

  /** One discovery of the account, coalesced with the one in flight. */
  schedule(accountId: string, cause: ScheduledCause): void {
    if (this.stopped) return;
    this.track(accountId, cause.createdRefs ?? [], 1);
    this.recordCreator(accountId, cause.createdRefs ?? [], cause.missionId);
    const current = this.inFlight.get(accountId);
    if (current) {
      // The latest call names the cause: one queued discovery covers them all. A
      // revealing call never takes the place of a creating one, whose retries it would drop.
      const creatingQueued = current.queued !== null && current.queued.once !== true;
      if (creatingQueued && cause.once === true) {
        this.track(accountId, cause.createdRefs ?? [], -1);
        return;
      }
      // The cause it replaces is covered by the same discovery: its refs are read too.
      if (current.queued) this.track(accountId, current.queued.createdRefs ?? [], -1);
      if (cause.createdRefs?.length) {
        const kept = current.queued?.createdRefs ?? [];
        this.track(accountId, kept, 1);
        current.queued = { ...cause, createdRefs: [...new Set([...kept, ...cause.createdRefs])] };
        this.track(
          accountId,
          cause.createdRefs.filter((r) => kept.includes(r)),
          -1,
        );
      } else current.queued = cause;
      return;
    }
    let started!: () => void;
    const go = new Promise<void>((resolve) => (started = resolve));
    const entry: InFlight = {
      queued: null,
      done: go
        .then(() => this.drainAccount(accountId, cause, entry))
        .finally(() => this.inFlight.delete(accountId)),
    };
    this.inFlight.set(accountId, entry);
    this.defer(started);
  }

  /**
   * Whether a creating call of `missionId` recorded `ref` and the discovery that reads its facts
   * has not run yet: a refusal on it then says so (risk model §6, a resource just created). A
   * resource another mission created reads as any other (ADR
   * a-refused-resource-raises-one-reach-request-telling-nothing-of-it).
   */
  awaits(missionId: string, accountId: string, ref: string): boolean {
    return (
      (this.awaiting.get(accountId)?.get(ref) ?? 0) > 0 &&
      this.createdBy.get(accountId)?.get(ref)?.has(missionId) === true
    );
  }

  private recordCreator(accountId: string, refs: readonly string[], missionId: string): void {
    if (refs.length === 0) return;
    const byRef = this.createdBy.get(accountId) ?? new Map<string, Set<string>>();
    for (const ref of refs) byRef.set(ref, (byRef.get(ref) ?? new Set()).add(missionId));
    this.createdBy.set(accountId, byRef);
  }

  private track(accountId: string, refs: readonly string[], by: 1 | -1): void {
    if (refs.length === 0) return;
    const counts = this.awaiting.get(accountId) ?? new Map<string, number>();
    for (const ref of refs) {
      const left = (counts.get(ref) ?? 0) + by;
      if (left > 0) counts.set(ref, left);
      else {
        counts.delete(ref);
        this.createdBy.get(accountId)?.delete(ref);
      }
    }
    if (counts.size > 0) this.awaiting.set(accountId, counts);
    else {
      this.awaiting.delete(accountId);
      this.createdBy.delete(accountId);
    }
  }

  /** Resolves when no discovery is in flight or queued (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.inFlight.size > 0) {
      await Promise.all([...this.inFlight.values()].map((e) => e.done));
    }
  }

  /** Schedules nothing more; waits for the discoveries in flight (`root.close()`). */
  async stop(): Promise<void> {
    this.stopped = true;
    this.awaiting.clear();
    this.createdBy.clear();
    for (const entry of this.inFlight.values()) entry.queued = null;
    for (const wake of [...this.sleepers]) wake();
    await this.idle();
  }

  private timer(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const wake = (): void => {
        clearTimeout(handle);
        this.sleepers.delete(wake);
        resolve();
      };
      const handle = setTimeout(wake, ms);
      this.sleepers.add(wake);
    });
  }

  private async drainAccount(
    accountId: string,
    first: ScheduledCause,
    entry: InFlight,
  ): Promise<void> {
    let cause: ScheduledCause | null = first;
    while (cause !== null) {
      try {
        await this.runOnce(accountId, cause);
      } finally {
        this.track(accountId, cause.createdRefs ?? [], -1);
      }
      cause = this.stopped ? null : entry.queued;
      entry.queued = null;
    }
  }

  /** One scheduled discovery: its attempts, then its audit entry. Never throws. */
  private async runOnce(accountId: string, cause: ScheduledCause): Promise<void> {
    const context = { account_id: accountId, tool: cause.tool, mission_id: cause.missionId };
    try {
      let outcome: AfterCallDiscovery | null = null;
      let attempts = 0;
      for (;;) {
        outcome = await this.deps.service.discoverAfterCall(
          accountId,
          { missionId: cause.missionId, tool: cause.tool },
          cause.createdRefs ?? [],
        );
        attempts += 1;
        if (outcome === null) return; // the account no longer serves: nothing to look for
        // Created refs named: look again until discovery returns them (they are reached
        // already, recorded from the call's answer). None: until it adds something.
        const lookAgain =
          cause.once !== true &&
          (!outcome.record.ok ||
            (cause.createdRefs?.length ? outcome.missing > 0 : outcome.added === 0));
        const delay = this.retryDelaysMs[attempts - 1];
        if (!lookAgain || delay === undefined || this.stopped) break;
        await this.sleep(delay);
        if (this.stopped) break;
      }
      await this.deps.service.auditDiscoveryAfterCall(
        accountId,
        { missionId: cause.missionId, tool: cause.tool, userId: cause.userId },
        { ...outcome, attempts },
      );
      this.deps.logger.info('resource discovery after a creating call', {
        ...context,
        ok: outcome.record.ok,
        added: outcome.added,
        attempts,
      });
    } catch (error) {
      this.deps.logger.warn('resource discovery after a creating call failed', {
        ...context,
        error_class: error instanceof Error ? error.name : typeof error,
      });
    }
  }
}

function isErrorResult(result: unknown): boolean {
  return (
    typeof result === 'object' &&
    result !== null &&
    (result as { isError?: unknown }).isError === true
  );
}

/**
 * The human an entry a call leads to is written in the name of: the mission's creator (a token
 * is a name, held by no person). Pure information, for the trail's "by": never a right, never
 * read to refuse anything — a call keeps working when the creator lost access or was
 * deactivated (A3).
 */
export function callerUserId(ctx: MissionContext): string {
  return ctx.mission.creator_id;
}
