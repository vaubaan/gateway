/**
 * The JSON handlers of an account's labels, rules and rights (risk model §4.7; spec §4.2).
 * The Next route handlers under `src/app/api/accounts/[id]/sorting` are one-line adapters.
 *
 *   GET  /api/accounts/<id>/sorting           the sorting now, with its revision
 *   POST /api/accounts/<id>/sorting/preview   { revision, labels, rules, rights? }
 *                                             → what would move, the missions it reaches,
 *                                               the labels it deletes and who picks them
 *   PUT  /api/accounts/<id>/sorting           { revision, labels, rules, rights?, confirm? }
 *                                             → 200 the sorting saved; 409 `preview-again`
 *                                               when another owner saved since the revision;
 *                                               409 `label-held` with the missions, unless
 *                                               confirm; nothing written on any refusal
 *   POST /api/accounts/<id>/sorting/open      { label, level }
 *                                             → 200 the sorting with that label opened at the
 *                                               trust level on every macro-action, the rest
 *                                               as it is (the platform mission's offer)
 *
 * Reads need a web session; writes pass the origin check too (spec §6). A label leaves the
 * account by a PUT that leaves it out. Every check is the service's (`AccountSortingService`).
 */
import type { PlacementAsks } from './placement-asks';
import { RULE_FUTURES, RULE_OPERATORS } from '../../lib/labels/sorting';
import { TRUST_LEVELS } from '../../lib/missions/macro-actions';
import { RIGHT_GATES } from '../store/repositories/account-sorting';
import type { Authenticator } from '../auth/authenticator';
import { guardMutation, guardSession, refusalResponse, type RefusalWording } from '../auth/guard';
import { errorFields, type Logger } from '../logging';
import { actorOf } from './handlers';
import type { Actor } from './service';
import type {
  AccountSortingService,
  SortingDraft,
  SortingDraftLabel,
  SortingDraftRight,
  SortingDraftRule,
  SortingResult,
} from './sorting-service';

const REFUSALS: RefusalWording = {
  field: 'reason',
  noSession: 'no session',
  forbidden: 'accounts belong to users; sign in through the IdP',
};

export interface SortingHandlerDeps {
  readonly publicUrl: URL;
  readonly authenticator: Authenticator;
  readonly sorting: AccountSortingService;
  /** A validator's answer for a held resource (`placement-asks.ts`). */
  readonly placements: Pick<PlacementAsks, 'answer'>;
  readonly logger: Logger;
}

export interface SortingHandlers {
  getSorting(request: Request, accountId: string): Promise<Response>;
  previewSorting(request: Request, accountId: string): Promise<Response>;
  putSorting(request: Request, accountId: string): Promise<Response>;
  openLabel(request: Request, accountId: string): Promise<Response>;
  answerHeld(request: Request, accountId: string): Promise<Response>;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

const OPEN_BODY = {
  error: 'invalid-input',
  message: 'The body is `{ "label": "*root", "level": "careful" | "trusting" | "autonomous" }`.',
};

const INVALID_BODY = {
  error: 'invalid-input',
  message:
    'The body is `{ "revision", "labels": [{ "id"?, "name" }], "rules": [...], "rights"?, "confirm"? }`.',
};
const NOT_FOUND = { error: 'not-found', message: 'No such account.' };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const oneOf = <T extends string>(values: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (values as readonly string[]).includes(v);

function labelOf(raw: unknown): SortingDraftLabel | null {
  if (!isObject(raw) || typeof raw.name !== 'string') return null;
  if (raw.id !== undefined && typeof raw.id !== 'string') return null;
  // The resource type it holds, on an account with two (`null` or absent: none given).
  if (raw.level !== undefined && raw.level !== null && typeof raw.level !== 'string') return null;
  return {
    ...(raw.id === undefined ? {} : { id: raw.id }),
    name: raw.name,
    ...(typeof raw.level === 'string' ? { level: raw.level } : {}),
  };
}

function ruleOf(raw: unknown): SortingDraftRule | null {
  if (!isObject(raw) || !Array.isArray(raw.conditions)) return null;
  if (raw.label !== null && typeof raw.label !== 'string') return null;
  if (!oneOf(RULE_OPERATORS, raw.operator)) return null;
  const future = raw.future ?? 'auto';
  if (!oneOf(RULE_FUTURES, future)) return null;
  const conditions = raw.conditions.map((c) =>
    isObject(c) &&
    typeof c.field === 'string' &&
    typeof c.glob === 'string' &&
    typeof (c.negated ?? false) === 'boolean'
      ? { field: c.field, glob: c.glob, negated: c.negated === true }
      : null,
  );
  if (conditions.some((c) => c === null)) return null;
  return {
    label: raw.label,
    operator: raw.operator,
    future,
    conditions: conditions as SortingDraftRule['conditions'],
  };
}

function rightOf(raw: unknown): SortingDraftRight | null {
  if (!isObject(raw) || typeof raw.label !== 'string' || typeof raw.riskId !== 'string') {
    return null;
  }
  if (!oneOf(RIGHT_GATES, raw.gate)) return null;
  const { quota, periodSeconds, rateLimit, rateWindowSeconds } = raw;
  if (![quota, periodSeconds, rateLimit, rateWindowSeconds].every(isInt)) return null;
  return {
    label: raw.label,
    riskId: raw.riskId,
    gate: raw.gate,
    quota: quota as number,
    periodSeconds: periodSeconds as number,
    rateLimit: rateLimit as number,
    rateWindowSeconds: rateWindowSeconds as number,
  };
}

/** The edit a body carries, or `null` when it is malformed. */
export function draftOf(raw: unknown): SortingDraft | null {
  if (!isObject(raw) || typeof raw.revision !== 'string') return null;
  if (!Array.isArray(raw.labels) || !Array.isArray(raw.rules)) return null;
  if (raw.rights !== undefined && !Array.isArray(raw.rights)) return null;
  if (raw.confirm !== undefined && typeof raw.confirm !== 'boolean') return null;
  const labels = raw.labels.map(labelOf);
  const rules = raw.rules.map(ruleOf);
  const rights = raw.rights?.map(rightOf);
  if (labels.some((l) => l === null) || rules.some((r) => r === null)) return null;
  if (rights?.some((r) => r === null)) return null;
  return {
    revision: raw.revision,
    labels: labels as SortingDraftLabel[],
    rules: rules as SortingDraftRule[],
    ...(rights !== undefined ? { rights: rights as SortingDraftRight[] } : {}),
    ...(raw.confirm === true ? { confirm: true } : {}),
  };
}

function resultResponse<T>(result: SortingResult<T>): Response {
  if (result.ok) return json(200, result.value);
  switch (result.reason) {
    case 'not-found':
      return json(404, NOT_FOUND);
    case 'stale':
      return json(409, { error: 'preview-again', message: result.message });
    case 'held':
      return json(409, {
        error: 'label-held',
        message: result.message,
        labels: result.labels,
        missions: result.missions,
      });
    case 'invalid':
      return json(400, { error: 'invalid-input', message: result.message });
    case 'already-open':
      return json(409, { error: 'label-already-open', message: result.message });
  }
}

export function createSortingHandlers(deps: SortingHandlerDeps): SortingHandlers {
  async function answer(run: () => Promise<Response>): Promise<Response> {
    try {
      return await run();
    } catch (err) {
      deps.logger.error('sorting: unexpected failure', errorFields(err));
      return json(500, { error: 'internal', message: 'The log of the gateway has the detail.' });
    }
  }

  async function writer(
    request: Request,
  ): Promise<{ actor: Actor; draft: SortingDraft } | Response> {
    const guard = await guardMutation(request, deps, 'user');
    if (!guard.ok) return refusalResponse(guard, REFUSALS);
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      // expected: a body that is not JSON is a 400
      return json(400, INVALID_BODY);
    }
    const draft = draftOf(raw);
    return draft === null ? json(400, INVALID_BODY) : { actor: actorOf(guard.principal), draft };
  }

  return {
    async getSorting(request, accountId) {
      const guard = await guardSession(request, deps, 'user');
      if (!guard.ok) return refusalResponse(guard, REFUSALS);
      return answer(async () =>
        resultResponse(await deps.sorting.view(actorOf(guard.principal), accountId)),
      );
    },

    async previewSorting(request, accountId) {
      const given = await writer(request);
      if (given instanceof Response) return given;
      return answer(async () =>
        resultResponse(await deps.sorting.preview(given.actor, accountId, given.draft)),
      );
    },

    async putSorting(request, accountId) {
      const given = await writer(request);
      if (given instanceof Response) return given;
      return answer(async () =>
        resultResponse(await deps.sorting.save(given.actor, accountId, given.draft)),
      );
    },

    async openLabel(request, accountId) {
      const guard = await guardMutation(request, deps, 'user');
      if (!guard.ok) return refusalResponse(guard, REFUSALS);
      let raw: unknown;
      try {
        raw = await request.json();
      } catch {
        // expected: a body that is not JSON is a 400
        return json(400, OPEN_BODY);
      }
      const level = isObject(raw) ? TRUST_LEVELS.find((l) => l === raw.level) : undefined;
      if (!isObject(raw) || typeof raw.label !== 'string' || level === undefined) {
        return json(400, OPEN_BODY);
      }
      const label = raw.label;
      return answer(async () =>
        resultResponse(
          await deps.sorting.openLabel(actorOf(guard.principal), accountId, label, level),
        ),
      );
    },

    async answerHeld(request, accountId) {
      const guard = await guardMutation(request, deps, 'user');
      if (!guard.ok) return refusalResponse(guard, REFUSALS);
      let raw: unknown;
      try {
        raw = await request.json();
      } catch {
        // expected: a body that is not JSON is a 400
        return json(400, HELD_BODY);
      }
      if (!isObject(raw) || typeof raw.resource !== 'string' || typeof raw.yes !== 'boolean') {
        return json(400, HELD_BODY);
      }
      const { resource, yes } = raw;
      return answer(async () => {
        const user = actorOf(guard.principal).user;
        const result = await deps.placements.answer(user, accountId, resource, yes);
        if (result.ok) return json(200, { placed: result.placed });
        return json(HELD_STATUS[result.reason], {
          error: result.reason,
          message: HELD_WORDS[result.reason],
        });
      });
    },
  };
}

const HELD_BODY = {
  error: 'invalid',
  message: 'Expected { "resource": "<identifier>", "yes": true | false }.',
};

const HELD_STATUS = { 'not-found': 404, 'not-validator': 403, 'already-answered': 409 } as const;

const HELD_WORDS = {
  'not-found': 'No new resource of this account waits for an answer under that identifier.',
  'not-validator': "Only a validator of the account answers what waits for the account's yes.",
  'already-answered': 'This resource was answered already; the page shows where it is now.',
} as const;
