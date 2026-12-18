/**
 * Host-agnostic HTTP handlers of a mission's named tokens (`Request → Response`, never
 * `next`). The Next route handlers under `src/app/api/missions/[id]/tokens/**` are one-line
 * adapters.
 *
 *   POST /api/missions/:id/tokens                   `{ name, expires_at? }` — a token under a
 *                                                   new name
 *   POST /api/missions/:id/tokens/:tokenId/revoke   one token revoked
 *   POST /api/missions/:id/tokens/:tokenId/replace  `{ expires_at? }` — a token replaced under its
 *                                                   name, in one act
 *   POST /api/missions/:id/first-call               `{ called_at, first }` — when the mission's
 *                                                   newest key was last used (`null`: never) and the
 *                                                   first call made with it, allowed or refused with
 *                                                   its code (`null`: the key only listed its tools so
 *                                                   far) (spec §7.4). A read, asked like the others:
 *                                                   the page that shows the key polls it.
 *
 * Each is for a user who reaches the mission (`reaches`). `expires_at` is the new key's own
 * expiry (an ISO instant after now; absent or `null`: never). A body may be absent where only
 * `expires_at` is optional.
 *
 * Every one but `first-call` is a mutation, and two reveal a secret: valid user session,
 * origin check, `Cache-Control: no-store` (spec §6). The secret of a token is in the answer
 * of the request that made it and nowhere else.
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
import type { IssuedTokenResult, KeyChoices, MissionTokenService } from './token-service';

/** The first call of a mission as the page that waits for it says it (spec §7.4). */
export interface FirstCall {
  readonly at: string;
  readonly outcome: 'allowed' | 'refused';
  readonly tool: string | null;
  /** The protocol's refusal code of a refused call. */
  readonly refusal_code: string | null;
}

export interface TokenHandlerDeps {
  readonly publicUrl: URL;
  readonly authenticator: Authenticator;
  readonly tokens: MissionTokenService;
  /** The gateway's version: the version of the extension Claude Desktop installs. */
  readonly version: string;
  /** The oldest call the audit keeps for one token of a mission; `null`: none yet. */
  readonly firstCallOf: (missionId: string, tokenId: string) => Promise<FirstCall | null>;
}

export interface TokenHandlers {
  createToken(request: Request, missionId: string): Promise<Response>;
  revokeToken(request: Request, missionId: string, tokenId: string): Promise<Response>;
  replaceToken(request: Request, missionId: string, tokenId: string): Promise<Response>;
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

const NOT_FOUND = {
  error: 'not-found',
  message: 'No such mission or key among the ones you reach.',
};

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
    message: `The mission is ${state}; no key can be made for it.`,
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

export function createTokenHandlers(deps: TokenHandlerDeps): TokenHandlers {
  /** The signed-in user behind a mutation, or the response that refuses it. */
  async function userOf(request: Request): Promise<UserPrincipal | Response> {
    const guard = await guardMutation(request, deps, 'user');
    return guard.ok ? guard.principal : refusalResponse(guard, REFUSALS);
  }

  return {
    async claudeDesktopBundle(request, missionId) {
      const guard = await guardSession(request, deps, 'user');
      if (!guard.ok) return refusalResponse(guard, REFUSALS);
      const team = await deps.tokens.tokens(guard.principal.user, missionId);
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
      const team = await deps.tokens.tokens(principal.user, missionId);
      if (!team) return json(404, NOT_FOUND);
      // The newest working key: the one the page has just shown.
      const newest = team.tokens.at(-1) ?? null;
      const calledAt = newest?.last_used_at ?? null;
      const first = newest && calledAt ? await deps.firstCallOf(missionId, newest.id) : null;
      return json(200, { called_at: calledAt, first });
    },

    async createToken(request, missionId) {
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
      const result = await deps.tokens.createToken(principal.user, missionId, name, {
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
              'A working key of this mission already has this name. Revoke it first, or choose another name.',
          });
      }
    },

    async revokeToken(request, missionId, tokenId) {
      const principal = await userOf(request);
      if (principal instanceof Response) return principal;
      const result = await deps.tokens.revokeToken(principal.user, missionId, tokenId);
      if (!result.ok) return json(404, NOT_FOUND);
      return json(200, { token_id: result.token_id, already: result.already });
    },

    async replaceToken(request, missionId, tokenId) {
      const principal = await userOf(request);
      if (principal instanceof Response) return principal;
      const choices = await keyChoicesOf(request);
      if (choices === null) return json(400, KEY_BODY);
      const result = await deps.tokens.replaceToken(principal.user, missionId, tokenId, choices);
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
              'This is not a working key of the mission: it was revoked or replaced already.',
          });
      }
    },
  };
}
