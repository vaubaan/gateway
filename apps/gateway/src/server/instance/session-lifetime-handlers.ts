/**
 * Host-agnostic HTTP handler of the web sessions' lifetime, on Administration → Setup
 * (`Request → Response`, never `next`).
 *
 *   POST /api/admin/session-lifetime   `hours=<1..720>` — set it
 *
 * Operator only, origin-checked (spec §6). A change writes one `config-changed` entry on
 * `instance-config:session-lifetime` (spec §8); a save that changes nothing writes none.
 * While the mounted configuration sets `sessions.lifetime_hours`, the change is refused:
 * the file wins.
 */
import type { AuditWriter } from '@vaubaan/gateway-core';

import { auditActorId, type Authenticator } from '../auth/authenticator';
import { guardMutation, OPERATOR_REFUSALS, refusalResponse } from '../auth/guard';
import {
  InvalidSessionLifetimeError,
  SESSION_LIFETIME_OBJECT_ID,
  SessionLifetimeLockedError,
  type SessionLifetimeService,
} from '../auth/session-lifetime';
import { notAFormResponse, readForm } from '../http/form';
import type { Logger } from '../logging';
import { toIso, type Clock } from '../store/clock';
import { INSTANCE_NAME_PAGE } from './handlers';

export const SESSION_LIFETIME_ANCHOR = 'session-lifetime';
export const SESSION_LIFETIME_ACTION = '/api/admin/session-lifetime';
/** Form field of the hours. */
export const HOURS_FIELD = 'hours';
/** Query parameter by which the page learns why a change was refused. */
export const LIFETIME_PROBLEM_PARAM = 'lifetime-problem';
export type SessionLifetimeProblem = 'locked' | 'invalid';

const SEE_OTHER = 303;

export interface SessionLifetimeHandlerDeps {
  readonly publicUrl: URL;
  readonly authenticator: Authenticator;
  readonly lifetime: SessionLifetimeService;
  readonly audit: AuditWriter;
  readonly logger: Logger;
  readonly clock: Clock;
}

export interface SessionLifetimeHandlers {
  setSessionLifetime(request: Request): Promise<Response>;
}

function redirect(location: string): Response {
  return new Response(null, {
    status: SEE_OTHER,
    headers: { Location: location, 'Cache-Control': 'no-store' },
  });
}

function back(): Response {
  return redirect(`${INSTANCE_NAME_PAGE}#${SESSION_LIFETIME_ANCHOR}`);
}

function problem(code: SessionLifetimeProblem): Response {
  return redirect(
    `${INSTANCE_NAME_PAGE}?${LIFETIME_PROBLEM_PARAM}=${code}#${SESSION_LIFETIME_ANCHOR}`,
  );
}

export function createSessionLifetimeHandlers(
  deps: SessionLifetimeHandlerDeps,
): SessionLifetimeHandlers {
  return {
    async setSessionLifetime(request) {
      const guard = await guardMutation(request, deps, 'operator');
      if (!guard.ok) return refusalResponse(guard, OPERATOR_REFUSALS);

      const form = await readForm(request);
      if (!form) return notAFormResponse();
      const raw = form.get(HOURS_FIELD);
      if (typeof raw !== 'string') return problem('invalid');

      let change: Awaited<ReturnType<SessionLifetimeService['setHours']>>;
      try {
        change = await deps.lifetime.setHours(raw);
      } catch (err) {
        if (err instanceof SessionLifetimeLockedError) return problem('locked');
        if (err instanceof InvalidSessionLifetimeError) return problem('invalid');
        throw err;
      }
      const { before, after } = change;
      if (before.hours === after.hours && before.source === after.source) return back();

      const actor = auditActorId(guard.principal);
      try {
        await deps.audit.write({
          kind: 'admin',
          ts: toIso(deps.clock.now()),
          user_id: actor,
          act: 'config-changed',
          object: { type: 'instance-config', id: SESSION_LIFETIME_OBJECT_ID },
          before,
          after,
        });
      } catch (err) {
        // The lifetime is saved; a missing entry must at least be loud.
        deps.logger.error('audit entry not written for a saved configuration change', {
          actor,
          object: SESSION_LIFETIME_OBJECT_ID,
          err,
        });
      }
      deps.logger.info('session lifetime changed by an administrator', {
        hours: after.hours,
        source: after.source,
      });
      return back();
    },
  };
}
