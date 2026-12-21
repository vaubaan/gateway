/**
 * The JSON handlers of an account's correspondent labels (`correspondents.ts`: one part per
 * correspondent type of the plugin). The Next route handlers under `src/app/api/accounts/[id]/correspondents`
 * are one-line adapters. Every answer of a write is the view after it.
 *
 *   GET    /api/accounts/<id>/correspondents              the parts, their labels, who names each
 *   POST   /api/accounts/<id>/correspondents              { type, name, pattern?, identifiers? }
 *   PATCH  /api/accounts/<id>/correspondents/<labelId>    { name?, pattern?, identifiers? }
 *   DELETE /api/accounts/<id>/correspondents/<labelId>
 *
 * Reads need a web session; writes pass the origin check too (spec §6). An account whose
 * plugin declares no correspondents, or that the caller does not own, reads 404.
 */
import type { Authenticator } from '../auth/authenticator';
import { guardMutation, guardSession, refusalResponse, type RefusalWording } from '../auth/guard';
import { errorFields, type Logger } from '../logging';
import type { AccountCorrespondents, CorrespondentInput } from './correspondents';
import { CONNECT_ERROR_MESSAGES, ConnectError } from './errors';
import { actorOf } from './handlers';
import type { Actor } from './service';

const REFUSALS: RefusalWording = {
  field: 'reason',
  noSession: 'no session',
  forbidden: 'accounts belong to users; sign in through the IdP',
};

export interface CorrespondentHandlerDeps {
  readonly publicUrl: URL;
  readonly authenticator: Authenticator;
  readonly correspondents: AccountCorrespondents;
  readonly logger: Logger;
}

export interface CorrespondentHandlers {
  correspondents(request: Request, accountId: string): Promise<Response>;
  createCorrespondent(request: Request, accountId: string): Promise<Response>;
  updateCorrespondent(request: Request, accountId: string, labelId: string): Promise<Response>;
  deleteCorrespondent(request: Request, accountId: string, labelId: string): Promise<Response>;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

const INVALID_BODY = {
  error: 'invalid-input',
  message: 'The body is `{ "type", "name", "pattern"?, "identifiers"? }` (no `type` on an update).',
};

/** The body as a label input, or `null` when it is not one. */
async function inputOf(request: Request): Promise<CorrespondentInput | null> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    // expected: a body that is not JSON is answered 400 by the caller
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const { type, name, pattern, identifiers } = raw as Record<string, unknown>;
  if (type !== undefined && typeof type !== 'string') return null;
  if (name !== undefined && typeof name !== 'string') return null;
  if (pattern !== undefined && pattern !== null && typeof pattern !== 'string') return null;
  if (
    identifiers !== undefined &&
    !(Array.isArray(identifiers) && identifiers.every((v) => typeof v === 'string'))
  ) {
    return null;
  }
  return {
    ...(type !== undefined ? { type } : {}),
    ...(name !== undefined ? { name } : {}),
    ...(pattern !== undefined ? { pattern } : {}),
    ...(identifiers !== undefined ? { identifiers } : {}),
  };
}

export function createCorrespondentHandlers(deps: CorrespondentHandlerDeps): CorrespondentHandlers {
  const service = deps.correspondents;

  /** Runs the act, then answers the view after it. */
  async function answer(
    actor: Actor,
    accountId: string,
    status: number,
    act: () => Promise<void>,
  ): Promise<Response> {
    try {
      await act();
      const view = await service.view(actor, accountId);
      if (!view) throw new ConnectError('not-found');
      return json(status, view);
    } catch (err) {
      if (!(err instanceof ConnectError)) {
        deps.logger.error('correspondents: unexpected failure', errorFields(err));
        return json(500, { error: 'internal', message: 'The log of the gateway has the detail.' });
      }
      return json(err.status, {
        error: err.code,
        message: err.detail ?? CONNECT_ERROR_MESSAGES[err.code],
      });
    }
  }

  async function writer(request: Request): Promise<Actor | Response> {
    const guard = await guardMutation(request, deps, 'user');
    return guard.ok ? actorOf(guard.principal) : refusalResponse(guard, REFUSALS);
  }

  return {
    async correspondents(request, accountId) {
      const guard = await guardSession(request, deps, 'user');
      if (!guard.ok) return refusalResponse(guard, REFUSALS);
      return answer(actorOf(guard.principal), accountId, 200, async () => undefined);
    },

    async createCorrespondent(request, accountId) {
      const actor = await writer(request);
      if (actor instanceof Response) return actor;
      const input = await inputOf(request);
      if (!input || input.name === undefined || input.type === undefined) {
        return json(400, INVALID_BODY);
      }
      return answer(actor, accountId, 201, () => service.create(actor, accountId, input));
    },

    async updateCorrespondent(request, accountId, labelId) {
      const actor = await writer(request);
      if (actor instanceof Response) return actor;
      const input = await inputOf(request);
      if (!input || input.type !== undefined) return json(400, INVALID_BODY);
      return answer(actor, accountId, 200, () => service.update(actor, accountId, labelId, input));
    },

    async deleteCorrespondent(request, accountId, labelId) {
      const actor = await writer(request);
      if (actor instanceof Response) return actor;
      return answer(actor, accountId, 200, () => service.remove(actor, accountId, labelId));
    },
  };
}
