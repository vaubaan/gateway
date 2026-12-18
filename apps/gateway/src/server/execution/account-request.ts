/**
 * `vaubaan__request_account` (spec §3.3 bis, §4.1 bis): an agent that needs an account its
 * mission does not hold asks by the service's id and a reason, never by account. The answer
 * is always the same, whatever accounts exist, whether one is held already, and whether
 * anyone will receive the request: the request is written in every case (so its reuse and
 * the daily cap do the same work), and the accounts it reaches are read only when it is
 * listed or answered (`requests/account-asks.ts`). Only the users the reached accounts ring hear
 * of it; with none, nobody does.
 */
import { z } from 'zod';
import type { CallToolResult, ListToolsResult } from '@modelcontextprotocol/server';
import {
  fingerprintArguments,
  tokenAttributionOf,
  type MissionContext,
} from '@vaubaan/gateway-core';

import type { InstanceConfig } from '../config';
import { NO_NOTIFICATIONS, type NotificationEvents } from '../notifications/events';
import type { Store } from '../store';
import type { Clock } from '../store/clock';
import { holderKeyOf } from '../store/repositories/approvals';
import { callerUserId } from '../accounts/discovery-after-call';

export const accountRequestTool: ListToolsResult['tools'][number] = {
  name: 'vaubaan__request_account',
  description:
    "Ask for one more account of a service the mission does not reach, only when the assigned task requires it: give the service's id (as `tools/list` prefixes its tools, e.g. `github`) and why. The users of that service's accounts the mission's creator can use receive it; you are never told which accounts exist. The answer is always \"request sent\": once a user of the account says yes, the account's tools appear in `tools/list`. Do not ask again for the same service while you wait.",
  inputSchema: {
    type: 'object',
    properties: {
      service: { type: 'string', minLength: 1, maxLength: 64 },
      reason: { type: 'string', minLength: 1, maxLength: 1000 },
    },
    required: ['service', 'reason'],
    additionalProperties: false,
  },
};

const schema = z
  .object({
    service: z
      .string()
      .trim()
      .regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();

/** The one answer, whatever exists: no id, no account, no count. */
export const ACCOUNT_REQUEST_SENT = {
  status: 'request sent',
  hint: "The users of the service's accounts your mission's creator can use were asked, if there are any. Go on with what you can do meanwhile; once one says yes, the account's tools appear in `tools/list`. Do not ask again for the same service while you wait.",
} as const;

const result = (body: object, isError = false): CallToolResult => ({
  ...(isError ? { isError: true } : {}),
  content: [{ type: 'text', text: JSON.stringify(body) }],
});

export async function requestAccount(
  store: Store,
  config: Pick<InstanceConfig, 'requests'>,
  ctx: MissionContext,
  raw: unknown,
  clock: Clock,
  notifications: Pick<NotificationEvents, 'requestOpened'> = NO_NOTIFICATIONS,
): Promise<CallToolResult> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return result(
      {
        error: 'invalid-request',
        message:
          "Provide `service`, a service's id such as `github`, and a reason of 1–1000 characters.",
      },
      true,
    );
  }
  const { service, reason } = parsed.data;
  const asked = await store.requests.askAccount({
    missionId: ctx.mission.id,
    tokenId: ctx.token.id,
    holder: holderKeyOf(tokenAttributionOf(ctx.token)),
    service,
    reason,
    tool: accountRequestTool.name,
    fingerprint: fingerprintArguments({ service }),
    expirySeconds: config.requests.expirySeconds,
  });
  // Ten new requests per mission per 24 hours, counted whether or not anyone receives them.
  if (!asked.ok) return result({ error: asked.reason }, true);
  if (asked.created) {
    await store.auditWriter.write({
      kind: 'admin',
      ts: clock.now().toISOString(),
      // The trail's "by" for an act no person made: information only (`callerUserId`).
      user_id: callerUserId(ctx),
      act: 'permission-requested',
      object: { type: 'request', id: asked.requestId },
      before: null,
      after: {
        mission_id: ctx.mission.id,
        token_id: ctx.token.id,
        requested_by_agent: true,
        service,
      },
    });
    // The dispatch reads who the request reaches: with no account, nobody hears of it.
    notifications.requestOpened({
      requestId: asked.requestId,
      missionId: ctx.mission.id,
      request: 'account',
      tool: null,
    });
  }
  return result(ACCOUNT_REQUEST_SENT);
}
