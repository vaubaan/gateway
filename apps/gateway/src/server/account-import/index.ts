/**
 * `POST /api/accounts/import` — an agent connects an account of a service that
 * connects by a key, from its shell (spec §4.1 quater; ADR
 * agent-connects-an-account-by-its-key). The agent runs `curl` reading the key from
 * a local file, so the key never passes through the model's context; it learns the
 * command from `vaubaan__how_to_connect_account`.
 *
 *   admission   the execution door's own (`MissionAdmission`): the same mission key
 *               as `/mcp`, the same 401 reasons, the same per-mission rate limit
 *   mission     active, holding its creator's Vaubaan account; the creator's own key
 *               or a machine key, never a teammate's
 *   connect     the account service's `start`, as the connect form calls it: the
 *               key checked, the first discovery, encryption, the `account-created`
 *               entry naming the calling mission; a failure stores nothing
 *
 * The answer names the account and never echoes a field; nothing of the body is
 * logged. Built by the composition root after the execution module.
 */
import { checkMissionActive, isRefusal } from '@vaubaan/gateway-core';
import type { PluginRegistry } from '@vaubaan/plugin-sdk';
import { z } from 'zod';

import {
  accountPath,
  ConnectError,
  CONNECT_ERROR_MESSAGES,
  type AccountService,
} from '../accounts';
import { holdsVaubaanAccount, isDenial, type MissionAdmission } from '../execution';
import { readBoundedText } from '../http/bounded-body';
import type { Logger } from '../logging';
import type { Store } from '../store';
import { systemClock, type Clock } from '../store/clock';

/** A body is a service id, a name and a few fields: far below this. */
export const ACCOUNT_IMPORT_MAX_BYTES = 64 * 1024;

const bodySchema = z
  .object({
    service: z.string().min(1).max(100),
    name: z.string().max(200).optional(),
    alternative: z.string().max(32).optional(),
    fields: z.record(z.string().max(100), z.string().max(16 * 1024)),
  })
  .strict();

export interface AccountImportDeps {
  readonly admission: Pick<MissionAdmission, 'admit'>;
  readonly accounts: Pick<AccountService, 'start'>;
  readonly registry: Pick<PluginRegistry, 'get'>;
  readonly store: Pick<Store, 'users' | 'groups'>;
  readonly publicUrl: URL;
  readonly logger: Logger;
  readonly clock?: Clock;
}

export interface AccountImportModule {
  /** A bearer door, as `/mcp`: the mission key, never a web session. */
  readonly handlers: { readonly importAccount: (request: Request) => Promise<Response> };
}

function answer(status: number, body: object, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}

function refusal(status: number, error: string, message: string, hint?: string): Response {
  return answer(status, { error, message, ...(hint ? { hint } : {}) });
}

/** The issues of a body its schema refuses: where and why, never the value. */
function issuesOf(error: z.ZodError): { path: string; message: string }[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
}

export function createAccountImportModule(deps: AccountImportDeps): AccountImportModule {
  const clock = deps.clock ?? systemClock;
  const logger = deps.logger.child({ component: 'account-import' });

  async function handle(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return answer(405, { error: 'method-not-allowed', message: 'POST only.' }, { Allow: 'POST' });
    }
    const admitted = await deps.admission.admit(request, request.headers.get('authorization'));
    if (isDenial(admitted)) {
      switch (admitted.denial) {
        case 'cross-origin':
          return refusal(403, 'cross-origin', 'Cross-origin requests are not accepted here.');
        case 'rate-limited':
          return answer(
            429,
            {
              error: 'rate-limited',
              message: 'Too many requests for this mission. Wait and retry.',
            },
            { 'Retry-After': String(Math.max(1, Math.ceil(admitted.retryAfterMs / 1000))) },
          );
        case 'unauthenticated':
          return answer(
            401,
            {
              error: 'unauthenticated',
              message: admitted.error.message,
              ...(admitted.error.reason ? { reason: admitted.error.reason } : {}),
            },
            { 'WWW-Authenticate': 'Bearer realm="vaubaan"' },
          );
        case 'refused':
          return refusal(403, admitted.refusal.code, admitted.refusal.hint);
      }
    }
    const { ctx } = admitted;
    const inactive = checkMissionActive(ctx, clock.now());
    if (isRefusal(inactive)) return refusal(403, inactive.code, inactive.hint);
    const holder = ctx.token.holder;
    if (holder.kind === 'member' && holder.user_id !== ctx.mission.creator_id) {
      return refusal(
        403,
        'teammate-key-not-allowed',
        'This key belongs to a teammate of the mission, not to its creator. Nothing was done.',
        'An account connected here belongs to the mission’s creator: only their own key or a machine key they made may do it.',
      );
    }
    if (!holdsVaubaanAccount(ctx)) {
      return refusal(
        403,
        'vaubaan-account-required',
        'This mission does not hold its creator’s Vaubaan account. Nothing was done.',
        'Use the key of the mission that holds the Vaubaan account, the one whose key calls `vaubaan__how_to_connect_account`.',
      );
    }

    const text = await readBoundedText(request, ACCOUNT_IMPORT_MAX_BYTES);
    if (text === null) return refusal(413, 'body-too-large', 'The body is too large.');
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      // expected: a body that is not JSON is refused, never echoed: it holds the key.
      return refusal(400, 'invalid-body', 'The body is not JSON.');
    }
    const parsed = bodySchema.safeParse(raw);
    if (!parsed.success) {
      return answer(400, {
        error: 'invalid-body',
        message:
          'The body does not match `{ service, fields, name?, alternative? }`. Nothing was done.',
        issues: issuesOf(parsed.error),
      });
    }
    const body = parsed.data;
    const registered = deps.registry.get(body.service);
    if (!registered) {
      return refusal(
        404,
        'service-unknown',
        CONNECT_ERROR_MESSAGES['service-unknown'],
        'Its plugin is installed when someone first connects it in the interface; this route connects only a service the instance already runs.',
      );
    }
    if (registered.plugin.credential.kind !== 'api-key') {
      return refusal(
        409,
        'not-connected-by-key',
        `${registered.plugin.displayName} does not connect by a key. Nothing was done.`,
        'Its owner connects it in the interface (Accounts → Connect a service).',
      );
    }

    const user = await deps.store.users.getById(ctx.mission.creator_id);
    if (!user) return refusal(403, 'mission-inactive', 'The mission’s creator no longer exists.');
    const actor = { user, groups: await deps.store.groups.groupsOf(user.id) };
    try {
      const result = await deps.accounts.start(actor, body.service, {
        displayName: body.name ?? null,
        fields: body.fields,
        alternative: body.alternative ?? null,
        viaMissionId: ctx.mission.id,
      });
      if (result.kind !== 'connected') {
        // An `api-key` spec only ever connects; anything else is a bug, never a redirect to follow.
        throw new Error(`account import: unexpected '${result.kind}' for an api-key service`);
      }
      const { account, discovery } = result;
      logger.info('account imported from an agent', {
        account_id: account.id,
        service: account.service,
        mission_id: ctx.mission.id,
        token_prefix: ctx.token.prefix,
      });
      return answer(201, {
        account: {
          id: account.id,
          service: account.service,
          display_name: account.displayName,
          status: account.status,
          owner_user_id: user.id,
        },
        resources: discovery?.count ?? 0,
        url: new URL(accountPath(account.id), deps.publicUrl).href,
        next: 'The account is connected in the name of the mission’s creator. They add it to a mission to let an agent use it.',
      });
    } catch (err) {
      if (err instanceof ConnectError) {
        return answer(
          err.status,
          {
            error: err.code,
            message: CONNECT_ERROR_MESSAGES[err.code],
            ...(err.detail ? { detail: err.detail } : {}),
          },
          err.retryAfterMs > 0
            ? { 'Retry-After': String(Math.max(1, Math.ceil(err.retryAfterMs / 1000))) }
            : {},
        );
      }
      throw err;
    }
  }

  return { handlers: { importAccount: handle } };
}
