/**
 * Host-agnostic HTTP handlers of a mission's members and tokens (`Request →
 * Response`, never `next`). The Next route handlers under
 * `src/app/api/missions/[id]/{members,tokens}/**` are one-line adapters.
 *
 *   POST /api/missions/:id/members                  `{ email }` — the creator adds a member
 *   POST /api/missions/:id/members/:userId/remove   the creator removes one (their token is revoked)
 *   POST /api/missions/:id/tokens/mine              `{ expires_at? }` — the caller generates or rotates
 *                                                   their OWN token
 *   POST /api/missions/:id/tokens                   `{ name, expires_at? }` — the creator creates a
 *                                                   named token
 *   POST /api/missions/:id/tokens/:tokenId/revoke   the holder, or the creator, revokes one token
 *   POST /api/missions/:id/tokens/:tokenId/replace  `{ expires_at? }` — the creator replaces a machine
 *                                                   key, in one act
 *
 * `expires_at` is the new key's own expiry (an ISO instant after now; absent or `null`:
 * never). A body may be absent where only `expires_at` is optional.
 *   POST /api/missions/:id/leave                    a teammate leaves (their token is revoked)
 *   POST /api/missions/:id/first-call               `{ called_at, first }` — when the reader's own key
 *                                                   was last used (`null`: never) and the first call made
 *                                                   with it, allowed or refused with its code (`null`: the
 *                                                   key only listed its tools so far) (spec §7.4). A read,
 *                                                   asked like the others: the page that shows the key
 *                                                   polls it.
 *
 * Every other one is a mutation, and two reveal a secret: valid user session, origin
 * check, `Cache-Control: no-store` (spec §6). The secret of a token is in the
 * answer of the request that generated it and nowhere else: `tokens/mine`
 * answers the member who asked, never the creator.
 */
import {
  guardMutation,
  guardSession,
  refusalResponse,
  type Authenticator,
  type UserPrincipal,
} from '../auth';
import { EXECUTION_DOOR_PATH } from './bootstrap-kit';
import { buildClaudeDesktopBundle, bundleNameOf } from './claude-desktop-bundle';
import type { IssuedTokenResult, KeyChoices, MissionTeamService } from './team-service';

/** The first call of a mission as the page that waits for it says it (spec §7.4). */
export interface FirstCall {
  readonly at: string;
  readonly outcome: 'allowed' | 'refused';
  readonly tool: string | null;
  /** The protocol's refusal code of a refused call. */
  readonly refusal_code: string | null;
}

export interface TeamHandlerDeps {
  readonly publicUrl: URL;
  readonly authenticator: Authenticator;
  readonly team: MissionTeamService;
  /** The gateway's version: the version of the extension Claude Desktop installs. */
  readonly version: string;
  /** The oldest call the audit keeps for one token of a mission; `null`: none yet. */
  readonly firstCallOf: (missionId: string, tokenId: string) => Promise<FirstCall | null>;
}

export interface TeamHandlers {
  addMember(request: Request, missionId: string): Promise<Response>;
  removeMember(request: Request, missionId: string, userId: string): Promise<Response>;
  generateToken(request: Request, missionId: string): Promise<Response>;
  createNamedToken(request: Request, missionId: string): Promise<Response>;
  revokeToken(request: Request, missionId: string, tokenId: string): Promise<Response>;
  replaceNamedToken(request: Request, missionId: string, tokenId: string): Promise<Response>;
  leave(request: Request, missionId: string): Promise<Response>;
  firstCall(request: Request, missionId: string): Promise<Response>;
  /**
   * `GET /missions/:id/claude-desktop.mcpb` — the file Claude Desktop installs to reach
   * the mission (`claude-desktop-bundle.ts`): no key inside, for anyone of the mission.
   */
  claudeDesktopBundle(request: Request, missionId: string): Promise<Response>;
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
  forbidden: 'A mission is worked on by identified people; sign in through the identity provider.',
} as const;

const NOT_FOUND = { error: 'not-found', message: 'No such mission, teammate or key among yours.' };

/** A JSON body, parsed; `undefined` when absent, `null` when it is not JSON. */
async function jsonOf(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.trim() === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    // expected: a body that is not JSON: the caller answers 400
    return null;
  }
}

/** The body as an object of these fields only; `null` when it is not that. */
function objectOf(raw: unknown, fields: readonly string[]): Record<string, unknown> | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  return Object.keys(body).every((key) => fields.includes(key)) ? body : null;
}

/** One string field of a JSON body and nothing else; `null` when the body is not that. */
async function fieldOf(request: Request, name: string): Promise<string | null> {
  const value = objectOf(await jsonOf(request), [name])?.[name];
  return typeof value === 'string' ? value : null;
}

/**
 * The choices sent with a key generated or replaced: `{ expires_at? }`, or no body at all.
 * `null` when the body is not that.
 */
async function keyChoicesOf(request: Request): Promise<KeyChoices | null> {
  const raw = await jsonOf(request);
  if (raw === undefined) return {};
  const body = objectOf(raw, ['expires_at']);
  return body ? { expiresAt: body.expires_at } : null;
}

const KEY_BODY = {
  error: 'invalid-body',
  message: 'The body is { "expires_at"?: string | null }, or nothing.',
};

function invalidExpiry(problem: string): Response {
  return json(422, { error: 'invalid-expiry', message: problem });
}

function inactive(state: string): Response {
  return json(409, {
    error: 'mission-inactive',
    message: `The mission is ${state}; no key can be generated for it and nobody can be added to it.`,
  });
}

/** The answer that carries a secret, once. */
function revealed(status: number, result: Extract<IssuedTokenResult, { ok: true }>): Response {
  return json(status, {
    mission: result.mission,
    token: result.token,
    kit: result.kit,
    rotated: result.rotated,
  });
}

export function createTeamHandlers(deps: TeamHandlerDeps): TeamHandlers {
  /** The signed-in user behind a mutation, or the response that refuses it. */
  async function userOf(request: Request): Promise<UserPrincipal | Response> {
    const guard = await guardMutation(request, deps, 'user');
    return guard.ok ? guard.principal : refusalResponse(guard, REFUSALS);
  }

  return {
    async claudeDesktopBundle(request, missionId) {
      const guard = await guardSession(request, deps, 'user');
      if (!guard.ok) return refusalResponse(guard, REFUSALS);
      const team = await deps.team.team(guard.principal.user, missionId);
      if (!team) return json(404, NOT_FOUND);
      const endpoint = `${deps.publicUrl.href.replace(/\/+$/, '')}${EXECUTION_DOOR_PATH}`;
      const bundle = buildClaudeDesktopBundle({
        missionName: team.mission.name,
        endpoint,
        version: deps.version,
      });
      return new Response(new Uint8Array(bundle), {
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${bundleNameOf(team.mission.name)}.mcpb"`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    },

    async firstCall(request, missionId) {
      const principal = await userOf(request);
      if (principal instanceof Response) return principal;
      const team = await deps.team.team(principal.user, missionId);
      if (!team) return json(404, NOT_FOUND);
      const mine = team.my_token;
      const calledAt = mine?.last_used_at ?? null;
      const first = mine && calledAt ? await deps.firstCallOf(missionId, mine.id) : null;
      return json(200, { called_at: calledAt, first });
    },

    async addMember(request, missionId) {
      const principal = await userOf(request);
      if (principal instanceof Response) return principal;
      const email = await fieldOf(request, 'email');
      if (email === null) {
        return json(400, { error: 'invalid-member', message: 'The body is { "email": string }.' });
      }
      const result = await deps.team.addMember(principal.user, missionId, { email });
      if (result.ok) return json(201, { member: result.member });
      switch (result.reason) {
        case 'not-found':
          return json(404, NOT_FOUND);
        case 'inactive':
          return inactive(result.state);
        case 'user-not-found':
          return json(422, {
            error: 'user-not-found',
            message:
              'Nobody active on this gateway has this email. A person exists here once they have signed in.',
          });
        case 'already-member':
          return json(409, {
            error: 'already-member',
            message: 'This person is already on the mission.',
          });
      }
    },

    async removeMember(request, missionId, userId) {
      const principal = await userOf(request);
      if (principal instanceof Response) return principal;
      const result = await deps.team.removeMember(principal.user, missionId, userId);
      if (!result.ok) return json(404, NOT_FOUND);
      return json(200, { user_id: result.user_id, token_revoked: result.token_revoked });
    },

    async generateToken(request, missionId) {
      const principal = await userOf(request);
      if (principal instanceof Response) return principal;
      const choices = await keyChoicesOf(request);
      if (choices === null) return json(400, KEY_BODY);
      const result = await deps.team.generateToken(principal.user, missionId, choices);
      if (result.ok) return revealed(200, result);
      switch (result.reason) {
        case 'not-found':
          return json(404, NOT_FOUND);
        case 'inactive':
          return inactive(result.state);
        case 'invalid-expiry':
          return invalidExpiry(result.problem);
      }
    },

    async createNamedToken(request, missionId) {
      const principal = await userOf(request);
      if (principal instanceof Response) return principal;
      const body = objectOf(await jsonOf(request), ['name', 'expires_at']);
      const name = body?.name;
      if (typeof name !== 'string') {
        return json(400, {
          error: 'invalid-name',
          message: 'The body is { "name": string, "expires_at"?: string | null }.',
        });
      }
      const result = await deps.team.createNamedToken(principal.user, missionId, name, {
        expiresAt: body?.expires_at,
      });
      if (result.ok) return revealed(201, result);
      switch (result.reason) {
        case 'not-found':
          return json(404, NOT_FOUND);
        case 'inactive':
          return inactive(result.state);
        case 'invalid-name':
          return json(400, { error: 'invalid-name', message: result.problem });
        case 'invalid-expiry':
          return invalidExpiry(result.problem);
        case 'name-taken':
          return json(409, {
            error: 'name-taken',
            message:
              'A working machine key of this mission already has this name. Revoke it first, or choose another name.',
          });
      }
    },

    async revokeToken(request, missionId, tokenId) {
      const principal = await userOf(request);
      if (principal instanceof Response) return principal;
      const result = await deps.team.revokeToken(principal.user, missionId, tokenId);
      if (!result.ok) return json(404, NOT_FOUND);
      return json(200, { token_id: result.token_id, already: result.already });
    },

    async replaceNamedToken(request, missionId, tokenId) {
      const principal = await userOf(request);
      if (principal instanceof Response) return principal;
      const choices = await keyChoicesOf(request);
      if (choices === null) return json(400, KEY_BODY);
      const result = await deps.team.replaceNamedToken(principal.user, missionId, tokenId, choices);
      if (result.ok) return revealed(200, result);
      switch (result.reason) {
        case 'not-found':
          return json(404, NOT_FOUND);
        case 'inactive':
          return inactive(result.state);
        case 'invalid-expiry':
          return invalidExpiry(result.problem);
        case 'not-replaceable':
          return json(409, {
            error: 'not-replaceable',
            message:
              'This is not a working machine key of the mission: it was revoked or replaced already, or it belongs to a person, who replaces it themselves.',
          });
      }
    },

    async leave(request, missionId) {
      const principal = await userOf(request);
      if (principal instanceof Response) return principal;
      const result = await deps.team.leave(principal.user, missionId);
      if (result.ok) return json(200, { left: true, token_revoked: result.token_revoked });
      if (result.reason === 'creator-cannot-leave') {
        return json(409, {
          error: 'creator-cannot-leave',
          message:
            'You created this mission: you cannot leave it. Stop it, if nobody should work on it any more.',
        });
      }
      return json(404, NOT_FOUND);
    },
  };
}
