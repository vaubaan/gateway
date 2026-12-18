/**
 * Who answers an account's requests (spec §3.6; intent "Choose who answers the requests on my
 * account"). The Next route handlers are one-line adapters.
 *
 *   PUT  /api/accounts/<id>/validators   { user_ids: string[] } | { all_users: true }
 *                                        → 200 { validators: string[] | null }
 *   POST /accounts/<id>/validators       the account page's form: each `user_id` ticked, or
 *                                        `all_users=1`; back to the page with a notice
 *
 * Both pass the origin check (spec §6). The service decides (`AccountValidators`): only an
 * user names validators, only users are named, never nobody; each naming is audited. An
 * account that does not exist and one the caller is not a user of read the same: not found.
 */
import type { AccountValidators } from '../authority';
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
  message: 'The body is `{ "user_ids": [...] }` or `{ "all_users": true }`.',
};

export interface ValidatorHandlerDeps {
  readonly publicUrl: URL;
  readonly authenticator: Authenticator;
  readonly notices: NoticeStore;
  readonly accounts: { getById(id: string): Promise<AccountRecord | null> };
  readonly validators: Pick<AccountValidators, 'setValidators'>;
}

export interface ValidatorHandlers {
  putValidators(request: Request, accountId: string): Promise<Response>;
  postValidatorsForm(request: Request, accountId: string): Promise<Response>;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

/** The named validators of a body, `null` for every user, `undefined` when malformed. */
function choiceOf(raw: unknown): readonly string[] | null | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const body = raw as Record<string, unknown>;
  const keys = Object.keys(body);
  if (keys.length !== 1) return undefined;
  if (body.all_users === true) return null;
  const ids = body.user_ids;
  return Array.isArray(ids) && ids.every((id): id is string => typeof id === 'string')
    ? ids
    : undefined;
}

export function createValidatorHandlers(deps: ValidatorHandlerDeps): ValidatorHandlers {
  /** The choice applied by the service; `not-found` for a missing account or someone who is not a user. */
  async function apply(
    principal: UserPrincipal,
    accountId: string,
    choice: readonly string[] | null,
  ) {
    const account = await deps.accounts.getById(accountId);
    if (!account) return { ok: false as const, reason: 'not-found' as const };
    const result = await deps.validators.setValidators(principal.user, account, choice);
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
    async putValidators(request, accountId) {
      const guard = await guardMutation(request, deps, 'user');
      if (!guard.ok) return refusalResponse(guard, REFUSALS);
      let raw: unknown;
      try {
        raw = await request.json();
      } catch {
        // expected: a body that is not JSON is a 400
        return json(400, INVALID_BODY);
      }
      const choice = choiceOf(raw);
      if (choice === undefined) return json(400, INVALID_BODY);
      const result = await apply(guard.principal, accountId, choice);
      if (result.ok) return json(200, { validators: result.after });
      if (result.reason === 'not-found') return json(404, NOT_FOUND);
      return json(400, { error: 'invalid-input', message: result.message });
    },

    async postValidatorsForm(request, accountId) {
      const guard = await guardMutation(request, deps, 'user');
      if (!guard.ok) return refusalResponse(guard, REFUSALS);
      const form = await readForm(request);
      if (!form) return notAFormResponse();
      const ticked = form.getAll('user_id').filter((v): v is string => typeof v === 'string');
      const choice = form.get('all_users') === '1' ? null : ticked;
      const result = await apply(guard.principal, accountId, choice);
      const { principal } = guard;
      if (result.ok) {
        return redirectWithNotice(principal, accountId, {
          tone: 'success',
          title: 'Who answers requests: saved',
          lines: [
            result.after === null
              ? 'Every user of the account answers its requests.'
              : `${result.after.length} of its users answer its requests; the others keep their access.`,
          ],
        });
      }
      if (result.reason === 'not-found') return json(404, NOT_FOUND);
      return redirectWithNotice(principal, accountId, {
        tone: 'danger',
        title: 'Who answers requests: not saved',
        lines: [result.message],
      });
    },
  };
}
