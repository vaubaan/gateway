/**
 * The agent's side of a request (ADR bounded-wait-for-a-decision; spec §4.1 "One request
 * tool", §3.3 bis "One tool"): one host tool answered by the gateway, no plugin, no budget.
 *
 *   vaubaan__request  given a request of the calling mission: stores the agent's `reason`
 *                     when one is given (only while the request is open; the last replaces
 *                     the one before), then answers its state at once, or, given
 *                     `timeout_seconds` (capped by `requests.wait_max_seconds`), as soon as
 *                     it leaves `open` or at the end of the delay with the state then; a
 *                     progress heartbeat every `WAIT_HEARTBEAT_MS` to a caller that asked
 *
 * A request is named by its id or by the URL a refusal carried (`/r/<id>`). One of another
 * mission, or none, reads `unknown` and stores nothing: the tool tells nothing about other
 * missions. It never opens a request, never chooses a sort and counts nothing; each call
 * leaves one `allowed` audit entry (the door's), never a refused call, and a stored reason
 * its `request-reason-added` entry.
 */
import { z } from 'zod';
import type { CallToolResult, ListToolsResult } from '@modelcontextprotocol/server';
import {
  usualAnswerSentence,
  type MissionContext,
  type UsualAnswerView,
} from '@vaubaan/gateway-core';
import type { RequestStatus } from '@vaubaan/shared';

import type { Store } from '../store';
import { toIso, type Clock } from '../store/clock';
import type { ApprovalRecord, RequestRecord } from '../store/types';
import { effectiveState } from '../requests/state';
import { REQUEST_PATH_PREFIX, requestUrl } from '../requests/url';
import type { UsualAnswerReader } from '../requests/usual-answer';
import type { RequestWatch } from '../requests/watch';

export const REQUEST_TOOL_NAME = 'vaubaan__request';
/** How often a wait reads the store again and, to a caller that asked, sends a heartbeat. */
export const WAIT_HEARTBEAT_MS = 15_000;
const MS_PER_SECOND = 1000;
/** The longest reason the agent may give, after trimming. */
export const REASON_MAX_LENGTH = 1000;

export function requestTool(maxSeconds: number): ListToolsResult['tools'][number] {
  return {
    name: REQUEST_TOOL_NAME,
    description: `Follow a request of this mission: read whether it is open, granted, refused or expired (a request to reach a resource reads pending, granted or refused), and what to do next. Give a reason to tell the person why you need it (only while it is open; the last reason replaces the one before). Give timeout_seconds to wait: answers as soon as it is granted, refused or expires, or after timeout_seconds (at most ${maxSeconds}) with the state then; call again to keep waiting, or change course. Send a progressToken to receive a heartbeat every ${WAIT_HEARTBEAT_MS / MS_PER_SECOND} s while waiting. Opens no request.`,
    inputSchema: {
      type: 'object',
      properties: {
        request: {
          type: 'string',
          description: 'The request: its id, or the URL the refusal carried (request_url).',
        },
        reason: {
          type: 'string',
          minLength: 1,
          maxLength: REASON_MAX_LENGTH,
          description:
            'Why you need it, for the person who answers; shown as your text. Absent: the request keeps its reason.',
        },
        timeout_seconds: {
          type: 'integer',
          minimum: 1,
          description: `How long to wait for the answer at most, in seconds; above ${maxSeconds} waits ${maxSeconds}. Absent: answers at once.`,
        },
      },
      required: ['request'],
      additionalProperties: false,
    },
  };
}

const requestSchema = z
  .object({
    request: z.string().trim().min(1).max(2048),
    reason: z.string().trim().min(1).max(REASON_MAX_LENGTH).optional(),
    timeout_seconds: z.number().int().min(1).optional(),
  })
  .strict();

/** The request id a reference names: the last segment of a `/r/<id>` URL, else itself. */
export function requestIdOf(ref: string): string {
  const marker = `${REQUEST_PATH_PREFIX}/`;
  const at = ref.lastIndexOf(marker);
  if (at === -1) return ref;
  const tail = ref.slice(at + marker.length).split(/[?#/]/)[0] ?? '';
  try {
    return decodeURIComponent(tail);
  } catch {
    // expected: a malformed escape names no request
    return tail;
  }
}

export interface RequestToolDeps {
  readonly store: Pick<Store, 'requests' | 'approvals'>;
  readonly publicUrl: URL;
  readonly clock: Clock;
  readonly watch: RequestWatch;
  /** `requests.wait_max_seconds`. */
  readonly waitMaxSeconds: number;
  /** How long the account's users usually take to answer now; absent: not told. */
  readonly usualAnswer?: UsualAnswerReader;
}

/** What the agent reads of a request. */
export interface RequestStateView {
  readonly request_id: string;
  readonly sort: RequestRecord['sort'];
  readonly state: RequestStatus;
  readonly request_url: string;
  /** While open: when it expires unanswered. */
  readonly expires_at: string | null;
  readonly decided_at: string | null;
  /** A granted approval: until when the same call can be replayed. */
  readonly approval_expires_at?: string;
  /** While open: how long the account's users usually take to answer now (spec §4.1). */
  readonly usual_answer?: UsualAnswerView;
  readonly hint: string;
}

/**
 * What the agent reads of a "reach this resource" (ADR
 * a-refused-resource-raises-one-reach-request-telling-nothing-of-it): pending, granted or
 * refused, an expired one read as refused, and its expiry. No sort, ref, label, reason or usual
 * answering time: nothing tells where the resource is, or whether it exists.
 */
export interface ReachStateView {
  readonly request_id: string;
  readonly state: 'pending' | 'granted' | 'refused';
  readonly request_url: string;
  /** While pending: when it expires unanswered. */
  readonly expires_at: string | null;
  readonly hint: string;
}

const REACH_HINTS: Readonly<Record<ReachStateView['state'], string>> = {
  pending: `Not answered yet. Call ${REQUEST_TOOL_NAME} with timeout_seconds to wait for the answer, or with a reason to tell the person why you need it; or go on with work that does not need it.`,
  granted: 'Granted: replay the call.',
  refused:
    'Refused, or not answered in time. Do not replay the call: stop this action, or ask the person what to do instead.',
};

function reachViewOf(request: RequestRecord, state: RequestStatus, url: string): ReachStateView {
  const reach = state === 'open' ? 'pending' : state === 'granted' ? 'granted' : 'refused';
  return {
    request_id: request.id,
    state: reach,
    request_url: url,
    expires_at: state === 'open' ? request.expiresAt : null,
    hint: REACH_HINTS[reach],
  };
}

const result = (body: object, isError = false): CallToolResult => ({
  ...(isError ? { isError: true } : {}),
  content: [{ type: 'text', text: JSON.stringify(body) }],
});

function hintOf(request: RequestRecord, state: RequestStatus, approval: ApprovalRecord | null) {
  switch (state) {
    case 'open':
      return `No user of the account has answered yet. Call ${REQUEST_TOOL_NAME} with timeout_seconds to wait for the answer, or with a reason to tell the person why you need it; or go on with work that does not need it.`;
    case 'refused':
      if (request.decision?.resolution === 'moot') {
        return 'No longer needed: the mission already holds this label. Replay the call.';
      }
      return 'A user of the account refused. Do not replay the call: stop this action, or ask the person what to do instead.';
    case 'expired':
      return 'The request expired unanswered. Replaying the call opens a new request; ask the person first if they may be away.';
    case 'granted':
      if (request.sort === 'approve-call' && approval !== null) {
        return 'Approved. Replay the same call with exactly the same arguments before approval_expires_at; any change asks again.';
      }
      if (request.sort === 'reset-counter')
        return 'The limit was reset or raised: replay the call.';
      if (request.sort === 'add-label')
        return 'The label was added to the mission: replay the call.';
      return 'Granted: replay the same call with exactly the same arguments.';
  }
}

/** The sentence that says a reason given on a closed request was not stored. */
function reasonRefusedSentence(state: RequestStatus): string {
  return state === 'expired'
    ? 'The reason was not added: the request already expired.'
    : 'The reason was not added: the request is already answered.';
}

export class RequestTool {
  constructor(private readonly deps: RequestToolDeps) {}

  /** The request of this mission a reference names, `null` when none. */
  private async find(ctx: MissionContext, ref: string): Promise<RequestRecord | null> {
    const request = await this.deps.store.requests.getById(requestIdOf(ref));
    return request && request.missionId === ctx.mission.id ? request : null;
  }

  private async viewOf(request: RequestRecord): Promise<RequestStateView | ReachStateView> {
    const state = effectiveState(request, this.deps.clock.now());
    if (request.sort === 'reach-resource') {
      return reachViewOf(request, state, requestUrl(this.deps.publicUrl, request.id));
    }
    const approval =
      state === 'granted' && request.sort === 'approve-call'
        ? await this.deps.store.approvals.getByRequest(request.id)
        : null;
    const usual =
      state === 'open' && this.deps.usualAnswer ? await this.deps.usualAnswer(request) : null;
    const hint = hintOf(request, state, approval);
    return {
      request_id: request.id,
      sort: request.sort,
      state,
      request_url: requestUrl(this.deps.publicUrl, request.id),
      expires_at: state === 'open' ? request.expiresAt : null,
      decided_at: request.decidedAt,
      ...(approval ? { approval_expires_at: approval.expiresAt } : {}),
      ...(usual ? { usual_answer: usual } : {}),
      hint: usual ? `${hint} ${usualAnswerSentence(usual)}` : hint,
    };
  }

  /**
   * The answer: the request's view, with `reason_added` when the call gave a reason (and,
   * when it was not stored, the sentence that says why before the hint).
   */
  private async answer(
    request: RequestRecord,
    reasonAdded: boolean | undefined,
    extra: object = {},
  ): Promise<CallToolResult> {
    const view = await this.viewOf(request);
    const closed = effectiveState(request, this.deps.clock.now());
    return result({
      ...view,
      ...(reasonAdded === undefined ? {} : { reason_added: reasonAdded }),
      ...extra,
      ...(reasonAdded === false
        ? {
            hint: `${reasonRefusedSentence(request.sort === 'reach-resource' ? 'refused' : closed)} ${view.hint}`,
          }
        : {}),
    });
  }

  /**
   * Stores the reason while the request is open. Returns the request as it is now and
   * whether the reason was stored.
   */
  private async addReason(
    ctx: MissionContext,
    request: RequestRecord,
    reason: string,
  ): Promise<{ readonly request: RequestRecord; readonly added: boolean }> {
    const now = this.deps.clock.now();
    if (effectiveState(request, now) !== 'open') return { request, added: false };
    const stored = await this.deps.store.requests.setReason(
      ctx.mission.id,
      request.id,
      reason,
      toIso(now),
    );
    return stored ? { request: stored, added: true } : { request, added: false };
  }

  /**
   * One call of `vaubaan__request`: the reason first when given, then the state at once, or
   * after the wait when `timeout_seconds` is given. `heartbeat` is called at each beat while
   * it still waits.
   */
  async run(
    ctx: MissionContext,
    raw: unknown,
    options: {
      readonly signal?: AbortSignal;
      readonly heartbeat?: (waitedSeconds: number) => Promise<void>;
    } = {},
  ): Promise<CallToolResult> {
    const parsed = requestSchema.safeParse(raw);
    if (!parsed.success) {
      return result(
        {
          error: 'invalid-request',
          message: `Give \`request\` (an id or a URL); optionally \`reason\` (1 to ${REASON_MAX_LENGTH} characters) and \`timeout_seconds\` (a whole number from 1).`,
        },
        true,
      );
    }
    const found = await this.find(ctx, parsed.data.request);
    if (!found) return unknown();
    let request = found;
    let reasonAdded: boolean | undefined;
    if (parsed.data.reason !== undefined) {
      const added = await this.addReason(ctx, request, parsed.data.reason);
      request = added.request;
      reasonAdded = added.added;
    }
    if (parsed.data.timeout_seconds === undefined) return this.answer(request, reasonAdded);
    return this.wait(request, parsed.data.timeout_seconds, reasonAdded, options);
  }

  /**
   * Waits until the request leaves `open` or `asked` seconds (capped) pass, reading the store
   * on each wake and each heartbeat.
   */
  private async wait(
    first: RequestRecord,
    asked: number,
    reasonAdded: boolean | undefined,
    options: {
      readonly signal?: AbortSignal;
      readonly heartbeat?: (waitedSeconds: number) => Promise<void>;
    },
  ): Promise<CallToolResult> {
    const timeout = Math.min(asked, this.deps.waitMaxSeconds);
    const started = this.deps.clock.now().getTime();
    const deadline = started + timeout * MS_PER_SECOND;
    let request: RequestRecord = first;
    for (;;) {
      const now = this.deps.clock.now();
      const state = effectiveState(request, now);
      const left = deadline - now.getTime();
      if (state !== 'open' || left <= 0 || options.signal?.aborted) {
        const waited = Math.round((now.getTime() - started) / MS_PER_SECOND);
        return this.answer(request, reasonAdded, {
          waited_seconds: waited,
          ...(timeout < asked ? { timeout_capped_to: timeout } : {}),
        });
      }
      // Never past the deadline, nor past the moment the request expires on its own.
      const untilExpiry = Date.parse(request.expiresAt) - now.getTime();
      const woken = await this.deps.watch.sleep(
        request.id,
        Math.max(0, Math.min(left, WAIT_HEARTBEAT_MS, untilExpiry)),
        options.signal,
      );
      const again = await this.deps.store.requests.getById(request.id);
      if (again) request = again;
      if (
        !woken &&
        options.heartbeat &&
        // Not at the deadline: the answer itself follows at once.
        this.deps.clock.now().getTime() < deadline &&
        effectiveState(request, this.deps.clock.now()) === 'open'
      ) {
        const waited = (this.deps.clock.now().getTime() - started) / MS_PER_SECOND;
        await options.heartbeat(Math.round(waited));
      }
    }
  }
}

function unknown(): CallToolResult {
  return result(
    {
      error: 'unknown-request',
      message: 'No request of this mission has this id or URL.',
    },
    true,
  );
}
