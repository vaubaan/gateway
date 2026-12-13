/**
 * The agent's side of a request (ADR bounded-wait-for-a-decision; spec §4.1 "Request
 * state"): two host tools answered by the gateway, no plugin, no budget.
 *
 *   vaubaan__request_status    the state of a request of the calling mission, at once
 *   vaubaan__wait_for_request  the same, as soon as the request leaves `open`, or at the end
 *                              of `timeout_seconds` (capped by `requests.wait_max_seconds`)
 *                              with the state then; a progress heartbeat every
 *                              `WAIT_HEARTBEAT_MS` to a caller that asked for progress
 *
 * A request is named by its id or by the URL a refusal carried (`/r/<id>`). One of another
 * mission, or none, reads `unknown`: the tool tells nothing about other missions. Neither
 * tool opens a request nor changes one; each call leaves one `allowed` audit entry (the
 * door's), never a refused call.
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
import type { Clock } from '../store/clock';
import type { ApprovalRecord, RequestRecord } from '../store/types';
import { effectiveState } from '../requests/state';
import { REQUEST_PATH_PREFIX, requestUrl } from '../requests/url';
import type { UsualAnswerReader } from '../requests/usual-answer';
import type { RequestWatch } from '../requests/watch';

export const REQUEST_STATUS_TOOL_NAME = 'vaubaan__request_status';
export const WAIT_FOR_REQUEST_TOOL_NAME = 'vaubaan__wait_for_request';
/** How often a wait reads the store again and, to a caller that asked, sends a heartbeat. */
export const WAIT_HEARTBEAT_MS = 15_000;
const MS_PER_SECOND = 1000;

const REQUEST_PROPERTY = {
  type: 'string',
  description:
    'The request: its id, or the URL the refusal carried (approval_url, claim_url or request_url).',
} as const;

export const requestStatusTool: ListToolsResult['tools'][number] = {
  name: REQUEST_STATUS_TOOL_NAME,
  description:
    'Read, at once, whether a request of this mission to its creator is open, granted, refused or expired, and what to do next. Opens nothing, changes nothing.',
  inputSchema: {
    type: 'object',
    properties: { request: REQUEST_PROPERTY },
    required: ['request'],
    additionalProperties: false,
  },
};

export function waitForRequestTool(maxSeconds: number): ListToolsResult['tools'][number] {
  return {
    name: WAIT_FOR_REQUEST_TOOL_NAME,
    description: `Wait for the mission creator to answer a request of this mission. Answers as soon as it is granted, refused or expires, or after timeout_seconds (at most ${maxSeconds}) with the state then: call again to keep waiting, or change course. Send a progressToken to receive a heartbeat every ${WAIT_HEARTBEAT_MS / MS_PER_SECOND} s.`,
    inputSchema: {
      type: 'object',
      properties: {
        request: REQUEST_PROPERTY,
        timeout_seconds: {
          type: 'integer',
          minimum: 1,
          description: `How long to wait at most, in seconds; above ${maxSeconds} waits ${maxSeconds}.`,
        },
      },
      required: ['request', 'timeout_seconds'],
      additionalProperties: false,
    },
  };
}

const requestRef = z.string().trim().min(1).max(2048);
const statusSchema = z.object({ request: requestRef }).strict();
const waitSchema = z
  .object({ request: requestRef, timeout_seconds: z.number().int().min(1) })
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

export interface RequestWaitDeps {
  readonly store: Pick<Store, 'requests' | 'approvals'>;
  readonly publicUrl: URL;
  readonly clock: Clock;
  readonly watch: RequestWatch;
  /** `requests.wait_max_seconds`. */
  readonly waitMaxSeconds: number;
  /** How long the mission's creator usually takes to answer now; absent: not told. */
  readonly usualAnswer?: UsualAnswerReader;
}

/** What the agent reads of a request. */
export interface RequestStateView {
  readonly request_id: string;
  readonly kind: RequestRecord['kind'];
  readonly state: RequestStatus;
  readonly request_url: string;
  /** While open: when it expires unanswered. */
  readonly expires_at: string | null;
  readonly decided_at: string | null;
  /** A granted approval or permission request: until when the same call can be replayed. */
  readonly approval_expires_at?: string;
  /** While open: how long the mission creator usually takes to answer now (spec §4.1). */
  readonly usual_answer?: UsualAnswerView;
  readonly hint: string;
}

const result = (body: object, isError = false): CallToolResult => ({
  ...(isError ? { isError: true } : {}),
  content: [{ type: 'text', text: JSON.stringify(body) }],
});

function hintOf(request: RequestRecord, state: RequestStatus, approval: ApprovalRecord | null) {
  switch (state) {
    case 'open':
      return `The mission creator has not answered yet. Call ${WAIT_FOR_REQUEST_TOOL_NAME} to wait for the answer, or go on with work that does not need it.`;
    case 'refused':
      return 'The mission creator refused. Do not replay the call: stop this action, or ask the person what to do instead.';
    case 'expired':
      return 'The request expired unanswered. Replaying the call opens a new request; ask the person first if they may be away.';
    case 'granted':
      if (request.kind !== 'claim' && approval !== null) {
        return 'Approved. Replay the same call with exactly the same arguments before approval_expires_at; any change asks again.';
      }
      if (request.kind === 'approval') {
        return 'The mission creator let this action pass for the rest of the period: replay the call.';
      }
      if (request.kind === 'claim') return 'The limit was reset or raised: replay the call.';
      return 'Granted: replay the same call with exactly the same arguments.';
  }
}

export class RequestWait {
  constructor(private readonly deps: RequestWaitDeps) {}

  /** The request of this mission a reference names, `null` when none. */
  private async find(ctx: MissionContext, ref: string): Promise<RequestRecord | null> {
    const request = await this.deps.store.requests.getById(requestIdOf(ref));
    return request && request.missionId === ctx.mission.id ? request : null;
  }

  private async viewOf(request: RequestRecord): Promise<RequestStateView> {
    const state = effectiveState(request, this.deps.clock.now());
    const approval =
      state === 'granted' && request.kind !== 'claim'
        ? await this.deps.store.approvals.getByRequest(request.id)
        : null;
    const usual =
      state === 'open' && this.deps.usualAnswer
        ? await this.deps.usualAnswer(request.missionId)
        : null;
    const hint = hintOf(request, state, approval);
    return {
      request_id: request.id,
      kind: request.kind,
      state,
      request_url: requestUrl(this.deps.publicUrl, request.id),
      expires_at: state === 'open' ? request.expiresAt : null,
      decided_at: request.decidedAt,
      ...(approval ? { approval_expires_at: approval.expiresAt } : {}),
      ...(usual ? { usual_answer: usual } : {}),
      hint: usual ? `${hint} ${usualAnswerSentence(usual)}` : hint,
    };
  }

  async status(ctx: MissionContext, raw: unknown): Promise<CallToolResult> {
    const parsed = statusSchema.safeParse(raw);
    if (!parsed.success) {
      return result({ error: 'invalid-request', message: 'Give `request`: an id or a URL.' }, true);
    }
    const request = await this.find(ctx, parsed.data.request);
    if (!request) return unknown();
    return result(await this.viewOf(request));
  }

  /**
   * Waits until the request leaves `open` or the deadline passes, reading the store on each
   * wake and each heartbeat. `heartbeat` is called at each beat while it still waits.
   */
  async wait(
    ctx: MissionContext,
    raw: unknown,
    options: {
      readonly signal?: AbortSignal;
      readonly heartbeat?: (waitedSeconds: number) => Promise<void>;
    } = {},
  ): Promise<CallToolResult> {
    const parsed = waitSchema.safeParse(raw);
    if (!parsed.success) {
      return result(
        {
          error: 'invalid-request',
          message: 'Give `request` (an id or a URL) and `timeout_seconds`, a whole number from 1.',
        },
        true,
      );
    }
    const first = await this.find(ctx, parsed.data.request);
    if (!first) return unknown();
    const timeout = Math.min(parsed.data.timeout_seconds, this.deps.waitMaxSeconds);
    const started = this.deps.clock.now().getTime();
    const deadline = started + timeout * MS_PER_SECOND;
    let request: RequestRecord = first;
    for (;;) {
      const now = this.deps.clock.now();
      const state = effectiveState(request, now);
      const left = deadline - now.getTime();
      if (state !== 'open' || left <= 0 || options.signal?.aborted) {
        const waited = Math.round((now.getTime() - started) / MS_PER_SECOND);
        return result({
          ...(await this.viewOf(request)),
          waited_seconds: waited,
          ...(timeout < parsed.data.timeout_seconds ? { timeout_capped_to: timeout } : {}),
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
