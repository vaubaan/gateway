/**
 * A request nobody answered before its expiry (spec §2.3): its line in the audit,
 * `request-expired`, written by the instance on its schedule — whether the sweeper
 * closed it or a late answer found it overdue. The Record lists it under the
 * request's mission, as it lists a refused request. Its creator's generic addresses hear
 * of it (`requestAnswered`), once: only the act that flipped it reaches here.
 */
import { SCHEDULE_ACTOR_ID } from '@vaubaan/gateway-core';
import type { RequestStatus } from '@vaubaan/shared';

import type { NotificationEvents } from '../notifications/events';
import type { Store } from '../store';
import { toIso, type Clock } from '../store/clock';
import type { RequestRecord } from '../store/types';
import { effectiveState } from './state';

export interface ExpiryDeps {
  readonly store: Pick<Store, 'auditWriter'>;
  readonly clock: Clock;
  readonly notifications?: Pick<NotificationEvents, 'requestAnswered'>;
}

/** One `request-expired` entry per request the store just expired. */
export async function auditExpired(
  deps: ExpiryDeps,
  requests: readonly RequestRecord[],
): Promise<void> {
  for (const request of requests) {
    await deps.store.auditWriter.write({
      kind: 'admin',
      ts: toIso(deps.clock.now()),
      user_id: SCHEDULE_ACTOR_ID,
      act: 'request-expired',
      object: { type: 'request', id: request.id },
      before: null,
      after: { mission_id: request.missionId, risk_ids: request.riskIds },
    });
    deps.notifications?.requestAnswered({
      requestId: request.id,
      missionId: request.missionId,
      request: request.kind,
      state: 'expired',
    });
  }
}

/** The answer to a decision on a request no longer open; audits it when the decision expired it. */
export async function notOpen(
  deps: ExpiryDeps,
  result: { readonly request: RequestRecord; readonly expired?: true },
): Promise<{ readonly ok: false; readonly reason: 'not-open'; readonly state: RequestStatus }> {
  if (result.expired) await auditExpired(deps, [result.request]);
  return { ok: false, reason: 'not-open', state: effectiveState(result.request, deps.clock.now()) };
}
