import { z } from 'zod';
import type { CallToolResult, ListToolsResult } from '@modelcontextprotocol/server';
import type { MissionContext } from '@vaubaan/gateway-core';
import type { Store } from '../store';
import type { InstanceConfig } from '../config';
import type { Clock } from '../store/clock';
import { requestUrl } from '../requests/url';
import { effectiveState } from '../requests/state';
import { NO_NOTIFICATIONS, type NotificationEvents } from '../notifications/events';
import { callerUserId } from '../accounts/discovery-after-call';

export const permissionRequestTool: ListToolsResult['tools'][number] = {
  name: 'vaubaan__request_permission',
  description:
    "Deliberately ask the users of the account, only when the assigned task requires it, after a refusal that carries a refusal_id: a risk-not-accepted one (a yes lets that exact call run once, for you; the label's rights never change) or a resource-not-in-mission one (a yes adds to the mission the label the resource is in). Explain why, then give the returned URL to the human. A yes never runs the call itself: send it again after the answer. Reuse the same refusal_id to read the answer.",
  inputSchema: {
    type: 'object',
    properties: {
      refusal_id: { type: 'string' },
      reason: { type: 'string', minLength: 1, maxLength: 1000 },
    },
    required: ['refusal_id', 'reason'],
    additionalProperties: false,
  },
};
const schema = z
  .object({ refusal_id: z.string().min(1).max(300), reason: z.string().trim().min(1).max(1000) })
  .strict();
const result = (body: object, isError = false): CallToolResult => ({
  ...(isError ? { isError: true } : {}),
  content: [{ type: 'text', text: JSON.stringify(body) }],
});
export async function requestPermission(
  store: Store,
  config: Pick<InstanceConfig, 'publicUrl' | 'requests'>,
  ctx: MissionContext,
  raw: unknown,
  clock: Clock,
  notifications: Pick<NotificationEvents, 'requestOpened'> = NO_NOTIFICATIONS,
): Promise<CallToolResult> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    return result(
      {
        error: 'invalid-request',
        message: 'Provide refusal_id and a reason of 1–1000 characters.',
      },
      true,
    );
  const asked = await store.requests.askPermission({
    refusalId: parsed.data.refusal_id,
    missionId: ctx.mission.id,
    tokenId: ctx.token.id,
    reason: parsed.data.reason,
    expirySeconds: config.requests.expirySeconds,
  });
  if (!asked.ok) return result({ error: asked.reason }, true);
  const request = await store.requests.getById(asked.requestId);
  if (!request) return result({ error: 'invalid-refusal' }, true);
  // `user_id`: the mission's creator, the trail's "by" for an act no person made (information
  // only, never a right: `callerUserId`).
  if (asked.created)
    await store.auditWriter.write({
      kind: 'admin',
      ts: clock.now().toISOString(),
      user_id: callerUserId(ctx),
      act: 'permission-requested',
      object: { type: 'request', id: request.id },
      before: null,
      after: {
        mission_id: ctx.mission.id,
        token_id: ctx.token.id,
        requested_by_agent: true,
        risk_ids: request.riskIds,
        tool: request.tool,
      },
    });
  // After the request and its audit entry are written; the users its bells ring hear of a new one only.
  if (asked.created) {
    notifications.requestOpened({
      requestId: request.id,
      missionId: ctx.mission.id,
      request: 'permission',
      tool: request.tool,
    });
  }
  return result({
    request_id: request.id,
    state: effectiveState(request, clock.now()),
    request_url: requestUrl(config.publicUrl, request.id),
    expires_at: request.expiresAt,
    hint: 'Give this URL to the human, then call `vaubaan__wait_for_request` with it and a `timeout_seconds` to learn the answer. After a yes, send the refused call again with exactly the same arguments: it runs once. Any change to the arguments asks again.',
  });
}
