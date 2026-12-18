/**
 * Host-agnostic HTTP handlers of the Missions surface (`Request → Response`,
 * never `next`). The Next route handlers under `src/app/api/missions/**` are
 * one-line adapters over these.
 *
 *   POST /api/missions/preview        what a draft would yield (writes nothing)
 *   POST /api/missions                issue; the token secret is in this response only
 *   POST /api/missions/:id/rotate     new token, same mission
 *   POST /api/missions/:id/revoke     the mission refuses everything from now on (the
 *                                     creator; or, while it is orphaned, an owner of one
 *                                     of its accounts)
 *   POST /api/missions/:id/edit       `{ draft, revision }`: the mission edited after
 *                                     issuance (creator only; ADR mission-editable-after-issuance)
 *   POST /api/missions/:id/edit/preview  the same body: what the edit would change, or why
 *                                     it would be refused (writes nothing)
 *   POST /api/missions/:id/versions/:number/restore  a past version of the configuration
 *                                     back, as a new version (creator only; spec §4.2 "History")
 *
 * Every one is a mutation or reveals a secret: valid user session, origin
 * check, `Cache-Control: no-store` (spec §6). A mission always has an
 * identified human behind it, so the bootstrap operator cannot issue one.
 */
import { guardMutation, refusalResponse, type Authenticator, type UserPrincipal } from '../auth';
import { parseMissionDraft } from './draft-schema';
import type { MissionService } from './mission-service';
import type { MissionDraft } from '../../lib/missions/model';

export interface MissionHandlerDeps {
  readonly publicUrl: URL;
  readonly authenticator: Authenticator;
  readonly service: MissionService;
}

export interface MissionHandlers {
  preview(request: Request): Promise<Response>;
  issue(request: Request): Promise<Response>;
  rotate(request: Request, missionId: string): Promise<Response>;
  revoke(request: Request, missionId: string): Promise<Response>;
  /** `POST /api/missions/:id/edit` — body `{ draft, revision }`. */
  edit(request: Request, missionId: string): Promise<Response>;
  /** `POST /api/missions/:id/edit/preview` — the same body; writes nothing. */
  previewEdit(request: Request, missionId: string): Promise<Response>;
  /**
   * `POST /api/missions/:id/versions/:number/restore` — no body: version `number` of the
   * configuration restored, under the creator's authority now.
   */
  restoreVersion(request: Request, missionId: string, number: string): Promise<Response>;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

const REFUSALS = {
  field: 'message',
  noSession: 'Sign in first.',
  forbidden: 'A mission is created by an identified person; sign in through the identity provider.',
} as const;

const NOT_FOUND = { error: 'not-found', message: 'No such mission among yours.' };

const CONFLICT = {
  error: 'conflict',
  message:
    'The mission changed since you opened it: nothing was saved. Open it again and redo your change.',
};

/** The body of a request as JSON, or `undefined` when it is not JSON. */
async function bodyOf(request: Request): Promise<unknown> {
  try {
    return (await request.json()) as unknown;
  } catch {
    // expected: a body that is not JSON is `undefined`, which the parsers refuse
    return undefined;
  }
}

export function createMissionHandlers(deps: MissionHandlerDeps): MissionHandlers {
  /** The signed-in user behind a mutation, or the response that refuses it. */
  async function userOf(request: Request): Promise<UserPrincipal | Response> {
    const guard = await guardMutation(request, deps, 'user');
    return guard.ok ? guard.principal : refusalResponse(guard, REFUSALS);
  }

  async function draftOf(request: Request): Promise<MissionDraft | Response> {
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      // expected: a draft that is not JSON: answered 400
      return json(400, { error: 'invalid-draft', problems: ['the body is not JSON'] });
    }
    const parsed = parseMissionDraft(raw);
    if (!parsed.ok) return json(400, { error: 'invalid-draft', problems: parsed.problems });
    return parsed.draft;
  }

  return {
    async preview(request) {
      const principal = await userOf(request);
      if (principal instanceof Response) return principal;
      const draft = await draftOf(request);
      if (draft instanceof Response) return draft;
      return json(200, { preview: await deps.service.preview(principal.user, draft) });
    },

    async issue(request) {
      const principal = await userOf(request);
      if (principal instanceof Response) return principal;
      const draft = await draftOf(request);
      if (draft instanceof Response) return draft;
      const result = await deps.service.issue(principal.user, draft);
      if (!result.ok) {
        if (result.reason === 'not-found') return json(404, NOT_FOUND);
        if (result.reason === 'limit-reached') {
          return json(409, { error: 'limit-reached', message: result.message });
        }
        return json(422, { error: 'refused', preview: result.preview });
      }
      return json(201, {
        mission: { id: result.mission.id, name: result.mission.name },
        token: result.token,
        kit: result.kit,
      });
    },

    async rotate(request, missionId) {
      const principal = await userOf(request);
      if (principal instanceof Response) return principal;
      const result = await deps.service.rotate(principal.user, missionId);
      if (result.ok) {
        return json(200, {
          mission: { id: result.mission.id, name: result.mission.name },
          token: result.token,
          kit: result.kit,
        });
      }
      // `not-issued-by-delegation` is the management door's refusal: no delegation asks
      // here, so the service never answers it; were it to, the mission is not the caller's.
      if (result.reason !== 'inactive') return json(404, NOT_FOUND);
      return json(409, {
        error: 'mission-inactive',
        message: `The mission is ${result.state}; its key cannot be replaced.`,
      });
    },

    async revoke(request, missionId) {
      const principal = await userOf(request);
      if (principal instanceof Response) return principal;
      // No body, or no `prepared`: the mission alone. `{ "prepared": true }`: and what it prepared.
      const raw = await bodyOf(request);
      const prepared =
        raw === undefined
          ? false
          : typeof raw === 'object' && raw !== null && !Array.isArray(raw)
            ? ((raw as { prepared?: unknown }).prepared ?? false)
            : null;
      if (typeof prepared !== 'boolean') {
        return json(400, {
          error: 'invalid-revoke',
          message: 'The body is empty, or { "prepared": true | false }.',
        });
      }
      const result = await deps.service.revoke(principal.user, missionId, { prepared });
      if (!result.ok) return json(404, NOT_FOUND);
      return json(200, {
        mission: { id: result.mission.id, status: result.mission.status },
        prepared_revoked: result.preparedRevoked,
      });
    },

    async edit(request, missionId) {
      const principal = await userOf(request);
      if (principal instanceof Response) return principal;
      const raw = await bodyOf(request);
      if (raw === undefined) {
        return json(400, { error: 'invalid-edit', problems: ['the body is not JSON'] });
      }
      const result = await deps.service.edit(principal.user, missionId, raw);
      if (result.ok) {
        return json(200, {
          mission: { id: result.mission.id, name: result.mission.name },
          changes: result.changes,
          requests_closed: result.requests_closed,
        });
      }
      switch (result.reason) {
        case 'not-found':
          return json(404, NOT_FOUND);
        case 'invalid-edit':
          return json(400, { error: 'invalid-edit', problems: result.problems });
        case 'inactive':
          return json(409, {
            error: 'mission-inactive',
            message: `The mission is ${result.state}; it is not edited.`,
          });
        case 'conflict':
          return json(409, CONFLICT);
        case 'limit-reached':
          return json(409, { error: 'limit-reached', message: result.message });
        case 'refused':
          return json(422, {
            error: 'refused',
            issues: result.issues,
            changes: result.changes,
            message: result.issues.map((issue) => issue.message).join(' '),
          });
      }
    },

    async previewEdit(request, missionId) {
      const principal = await userOf(request);
      if (principal instanceof Response) return principal;
      const raw = await bodyOf(request);
      if (raw === undefined) {
        return json(400, { error: 'invalid-edit', problems: ['the body is not JSON'] });
      }
      const result = await deps.service.previewEdit(principal.user, missionId, raw);
      if (result.reason === undefined) return json(200, { preview: result });
      switch (result.reason) {
        case 'not-found':
          return json(404, NOT_FOUND);
        case 'invalid-edit':
          return json(400, { error: 'invalid-edit', problems: result.problems });
        case 'inactive':
          return json(409, {
            error: 'mission-inactive',
            message: `The mission is ${result.state}; it is not edited.`,
          });
      }
    },

    async restoreVersion(request, missionId, number) {
      const principal = await userOf(request);
      if (principal instanceof Response) return principal;
      const version = /^[1-9][0-9]{0,8}$/.test(number) ? Number(number) : null;
      if (version === null) return json(404, NOT_FOUND);
      const result = await deps.service.restore(principal.user, missionId, version);
      if (result.ok) {
        return json(200, {
          mission: { id: result.mission.id, name: result.mission.name },
          version: result.version,
          restored_from: result.restored_from,
          dropped: result.dropped,
        });
      }
      switch (result.reason) {
        case 'not-found':
          return json(404, NOT_FOUND);
        case 'invalid-edit':
          return json(400, { error: 'invalid-edit', problems: result.problems });
        case 'inactive':
          return json(409, {
            error: 'mission-inactive',
            message: `The mission is ${result.state}; it is not edited.`,
          });
        case 'conflict':
          return json(409, CONFLICT);
        case 'limit-reached':
          return json(409, { error: 'limit-reached', message: result.message });
        case 'refused':
          return json(422, {
            error: 'refused',
            issues: result.issues,
            dropped: result.dropped,
            message: result.issues.map((issue) => issue.message).join(' '),
          });
      }
    },
  };
}
