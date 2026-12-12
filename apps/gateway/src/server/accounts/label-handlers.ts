/**
 * Host-agnostic JSON handlers of an account's labels and rules (intent
 * scope-a-mission-with-my-own-labels, "Have the gateway hold the rules"). The Next route
 * handlers under `src/app/api/accounts/[id]/labels|rules` are one-line adapters.
 *
 *   GET    /api/accounts/<id>/labels               the labels and rules, what each touches
 *   POST   /api/accounts/<id>/labels               { name, level?, pattern?, items?, identifiers? }
 *   GET    /api/accounts/<id>/labels/<labelId>     what a label touches today
 *   PATCH  /api/accounts/<id>/labels/<labelId>     { name?, pattern?, items?, identifiers? }
 *   DELETE /api/accounts/<id>/labels/<labelId>
 *   POST   /api/accounts/<id>/rules                { labels, confirm? }: 409 `rule-breaks`
 *                                                  with the missions it breaks, unless confirm
 *   DELETE /api/accounts/<id>/rules/<ruleId>
 *
 * Reads need a web session; writes pass the origin check too (spec §6). Every check is
 * the service's (`AccountLabels`): a client cannot write what the screens would refuse.
 */
import type { Authenticator } from '../auth/authenticator';
import { guardMutation, guardSession, refusalResponse, type RefusalWording } from '../auth/guard';
import { errorFields, type Logger } from '../logging';
import type { LabelInput } from './account-labels';
import { CONNECT_ERROR_MESSAGES, ConnectError } from './errors';
import { actorOf } from './handlers';
import type { AccountService, Actor } from './service';

const REFUSALS: RefusalWording = {
  field: 'reason',
  noSession: 'no session',
  forbidden: 'accounts belong to users; sign in through the IdP',
};

export interface LabelHandlerDeps {
  readonly publicUrl: URL;
  readonly authenticator: Authenticator;
  readonly accounts: Pick<AccountService, 'labels'>;
  readonly logger: Logger;
}

export interface LabelHandlers {
  overview(request: Request, accountId: string): Promise<Response>;
  createLabel(request: Request, accountId: string): Promise<Response>;
  touches(request: Request, accountId: string, labelId: string): Promise<Response>;
  updateLabel(request: Request, accountId: string, labelId: string): Promise<Response>;
  deleteLabel(request: Request, accountId: string, labelId: string): Promise<Response>;
  createRule(request: Request, accountId: string): Promise<Response>;
  deleteRule(request: Request, accountId: string, ruleId: string): Promise<Response>;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

const INVALID_BODY = {
  error: 'invalid-input',
  message: 'The body is not the expected JSON object.',
};

async function objectBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const raw: unknown = await request.json();
    return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : null;
  } catch {
    // expected: a body that is not JSON is answered 400 by the caller
    return null;
  }
}

function stringList(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((v): v is string => typeof v === 'string')
    ? value
    : null;
}

/** A label body, or `null` when a field has the wrong type. */
function labelInputOf(body: Record<string, unknown>, partial: boolean): Partial<LabelInput> | null {
  const { name, level, pattern, items, identifiers } = body;
  if (name !== undefined && typeof name !== 'string') return null;
  if (!partial && typeof name !== 'string') return null;
  if (level !== undefined && typeof level !== 'string') return null;
  if (pattern !== undefined && pattern !== null && typeof pattern !== 'string') return null;
  const list = items === undefined ? undefined : stringList(items);
  if (list === null) return null;
  const given = identifiers === undefined ? undefined : stringList(identifiers);
  if (given === null) return null;
  return {
    ...(name !== undefined ? { name } : {}),
    ...(level !== undefined ? { level } : {}),
    ...(pattern !== undefined ? { pattern } : {}),
    ...(list !== undefined ? { items: list } : {}),
    ...(given !== undefined ? { identifiers: given } : {}),
  };
}

export function createLabelHandlers(deps: LabelHandlerDeps): LabelHandlers {
  const labels = () => deps.accounts.labels;

  async function answer(run: () => Promise<Response>): Promise<Response> {
    try {
      return await run();
    } catch (err) {
      if (!(err instanceof ConnectError)) {
        deps.logger.error('labels: unexpected failure', errorFields(err));
        return json(500, { error: 'internal', message: 'The log of the gateway has the detail.' });
      }
      return json(err.status === 404 ? 404 : err.status, {
        error: err.code,
        message: err.detail ?? CONNECT_ERROR_MESSAGES[err.code],
      });
    }
  }

  async function reader(request: Request): Promise<Actor | Response> {
    const guard = await guardSession(request, deps, 'user');
    return guard.ok ? actorOf(guard.principal) : refusalResponse(guard, REFUSALS);
  }

  async function writer(request: Request): Promise<Actor | Response> {
    const guard = await guardMutation(request, deps, 'user');
    return guard.ok ? actorOf(guard.principal) : refusalResponse(guard, REFUSALS);
  }

  return {
    async overview(request, accountId) {
      const actor = await reader(request);
      if (actor instanceof Response) return actor;
      return answer(async () => json(200, await labels().overview(actor, accountId)));
    },

    async touches(request, accountId, labelId) {
      const actor = await reader(request);
      if (actor instanceof Response) return actor;
      return answer(async () => json(200, await labels().touches(actor, accountId, labelId)));
    },

    async createLabel(request, accountId) {
      const actor = await writer(request);
      if (actor instanceof Response) return actor;
      const body = await objectBody(request);
      const input = body ? labelInputOf(body, false) : null;
      if (!input || input.name === undefined) return json(400, INVALID_BODY);
      const { name } = input;
      return answer(async () =>
        json(201, await labels().createLabel(actor, accountId, { ...input, name })),
      );
    },

    async updateLabel(request, accountId, labelId) {
      const actor = await writer(request);
      if (actor instanceof Response) return actor;
      const body = await objectBody(request);
      const input = body ? labelInputOf(body, true) : null;
      if (!input) return json(400, INVALID_BODY);
      return answer(async () =>
        json(200, await labels().updateLabel(actor, accountId, labelId, input)),
      );
    },

    async deleteLabel(request, accountId, labelId) {
      const actor = await writer(request);
      if (actor instanceof Response) return actor;
      const confirm = new URL(request.url).searchParams.get('confirm') === 'true';
      return answer(async () => {
        const outcome = await labels().deleteLabel(actor, accountId, labelId, confirm);
        if (outcome.kind === 'deleted') {
          return json(200, { deleted: labelId, missions: outcome.missions });
        }
        return json(409, {
          error: 'label-held',
          message:
            'Missions hold this label: deleting it takes it out of them, and those holding nothing else then reach nothing on this account. Send again with ?confirm=true to delete it.',
          missions: outcome.missions,
        });
      });
    },

    async createRule(request, accountId) {
      const actor = await writer(request);
      if (actor instanceof Response) return actor;
      const body = await objectBody(request);
      const names = body ? stringList(body.labels) : null;
      if (!body || !names || (body.confirm !== undefined && typeof body.confirm !== 'boolean')) {
        return json(400, INVALID_BODY);
      }
      const confirm = body.confirm === true;
      return answer(async () => {
        const outcome = await labels().createRule(actor, accountId, { labels: names, confirm });
        if (outcome.kind === 'created') return json(201, outcome.rule);
        return json(409, {
          error: 'rule-breaks',
          message: `Running missions hold labels this rule keeps apart (${outcome.sentence}): they will be refused at each call until changed. Send again with "confirm": true to write it.`,
          missions: outcome.missions,
        });
      });
    },

    async deleteRule(request, accountId, ruleId) {
      const actor = await writer(request);
      if (actor instanceof Response) return actor;
      return answer(async () => {
        await labels().deleteRule(actor, accountId, ruleId);
        return json(200, { deleted: ruleId });
      });
    },
  };
}
