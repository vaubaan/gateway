/**
 * The bells of an account (spec §2.3; intent "Choose which accounts ring my bell"; ADR
 * a-bell-per-account-and-user-rings-any-user-answers). The Next route handlers are one-line
 * adapters.
 *
 *   PUT  /api/accounts/<id>/bells   { user_id: string, on: boolean } → 200 { user_id, on }
 *   POST /accounts/<id>/bells       the account page's switch: `user_id` and `on=1|0`; back to
 *                                   the page with a notice
 *
 * Both pass the origin check (spec §6). The service decides (`AccountBells.setBell`): only a
 * user switches, anyone's on, their own off, never the last one lit off; each switch is
 * audited. An account that does not exist and one the caller is not a user of read the same:
 * not found.
 */
import type { AccountBells } from '../authority';
import type { Authenticator, UserPrincipal } from '../auth/authenticator';
import { guardMutation, refusalResponse, type RefusalWording } from '../auth/guard';
import { notAFormResponse, readForm } from '../http/form';
import { resolveReturnTo } from '../http/return-to';
import type { Notice, NoticeStore } from '../notices';
import type { AccountRecord } from '../store/types';
import { NOTICE_PARAM } from './handlers';
import { accountPath } from './user-paths';

const REFUSALS: RefusalWording = {
  field: 'reason',
  noSession: 'no session',
  forbidden: 'accounts belong to users; sign in through the IdP',
};

const NOT_FOUND = { error: 'not-found', message: 'No such account.' };
const INVALID_BODY = {
  error: 'invalid-input',
  message: 'The body is `{ "user_id": "...", "on": true | false }`.',
};

export interface BellHandlerDeps {
  readonly publicUrl: URL;
  readonly authenticator: Authenticator;
  readonly notices: NoticeStore;
  readonly accounts: { getById(id: string): Promise<AccountRecord | null> };
  readonly bells: Pick<AccountBells, 'setBell'>;
}

export interface BellHandlers {
  putBell(request: Request, accountId: string): Promise<Response>;
  postBellForm(request: Request, accountId: string): Promise<Response>;
}

interface Switch {
  readonly userId: string;
  readonly on: boolean;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

/** The switch a body asks for, `undefined` when malformed. */
function switchOf(raw: unknown): Switch | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const body = raw as Record<string, unknown>;
  if (Object.keys(body).length !== 2) return undefined;
  return typeof body.user_id === 'string' && typeof body.on === 'boolean'
    ? { userId: body.user_id, on: body.on }
    : undefined;
}

export function createBellHandlers(deps: BellHandlerDeps): BellHandlers {
  /** The switch applied by the service; `not-found` for a missing account or a non-user. */
  async function apply(principal: UserPrincipal, accountId: string, choice: Switch) {
    const account = await deps.accounts.getById(accountId);
    if (!account) return { ok: false as const, reason: 'not-found' as const };
    const result = await deps.bells.setBell(principal.user, account, choice.userId, choice.on);
    if (!result.ok && result.reason === 'forbidden') {
      return { ok: false as const, reason: 'not-found' as const };
    }
    return result;
  }

  async function redirectWithNotice(
    principal: UserPrincipal,
    accountId: string,
    notice: Notice,
  ): Promise<Response> {
    const id = await deps.notices.put(principal.sessionId, notice);
    const url = new URL(
      resolveReturnTo(accountPath(accountId), deps.publicUrl) ?? '/accounts',
      deps.publicUrl,
    );
    url.searchParams.set(NOTICE_PARAM, id);
    return new Response(null, {
      status: 303,
      headers: { Location: `${url.pathname}${url.search}`, 'Cache-Control': 'no-store' },
    });
  }

  return {
    async putBell(request, accountId) {
      const guard = await guardMutation(request, deps, 'user');
      if (!guard.ok) return refusalResponse(guard, REFUSALS);
      let raw: unknown;
      try {
        raw = await request.json();
      } catch {
        // expected: a body that is not JSON is a 400
        return json(400, INVALID_BODY);
      }
      const choice = switchOf(raw);
      if (!choice) return json(400, INVALID_BODY);
      const result = await apply(guard.principal, accountId, choice);
      if (result.ok) return json(200, { user_id: choice.userId, on: choice.on });
      if (result.reason === 'not-found') return json(404, NOT_FOUND);
      const status = result.reason === 'last-bell' ? 409 : 400;
      return json(status, { error: result.reason, message: result.message });
    },

    async postBellForm(request, accountId) {
      const guard = await guardMutation(request, deps, 'user');
      if (!guard.ok) return refusalResponse(guard, REFUSALS);
      const form = await readForm(request);
      if (!form) return notAFormResponse();
      const userId = form.get('user_id');
      const on = form.get('on');
      if (typeof userId !== 'string' || (on !== '1' && on !== '0')) {
        return json(400, INVALID_BODY);
      }
      const result = await apply(guard.principal, accountId, { userId, on: on === '1' });
      const { principal } = guard;
      if (result.ok) {
        return redirectWithNotice(principal, accountId, {
          tone: 'success',
          title: on === '1' ? 'Bell on' : 'Bell off',
          lines: [
            on === '1'
              ? 'This account’s requests ring them from now on.'
              : 'This account’s requests no longer ring you; you may still answer them.',
          ],
        });
      }
      if (result.reason === 'not-found') return json(404, NOT_FOUND);
      return redirectWithNotice(principal, accountId, {
        tone: 'danger',
        title: 'Bell not switched',
        lines: [result.message],
      });
    },
  };
}
