/**
 * `POST /api/accounts/import` — an agent connects an account of a service that
 * connects by a key, from its shell (spec §4.1 quater; ADR
 * agent-connects-an-account-by-its-key). The agent runs `curl` reading the key from
 * a local file, so the key never passes through the model's context; it learns the
 * command from `vaubaan__how_to_connect_account`.
 *
 *   admission   the execution door's own (`MissionAdmission`): the same mission key
 *               as `/mcp`, the same 401 reasons, the same per-mission rate limit
 *   mission     active, holding a Vaubaan account; any of its keys. The account is
 *               connected in the name of that Vaubaan account's person (its one user),
 *               never of the mission's creator (information, not a right)
 *   decision    one call `vaubaan.account-import` on the execution door's stages, as
 *               the git remote's (ADR amendment 2026-12-01): the risk
 *               `vaubaan.account-connect` judged against the mission's Vaubaan
 *               account, then budget, rate limit and gate, one audit entry. The
 *               call's arguments are the service, the name and the alternative:
 *               the key is not in them, so neither the fingerprint, the audit
 *               entry nor an approval request holds it
 *   connect     its upstream: the account service's `start`, as the connect form
 *               calls it: the key checked, the first discovery, encryption, the
 *               `account-created` entry naming the calling mission; a failure
 *               stores nothing
 *
 * The answer names the account and never echoes a field; nothing of the body is
 * logged. Built by the composition root after the execution module.
 */
import {
  CallPipeline,
  checkMissionActive,
  evaluatePartsForHoldings,
  isRefusal,
  splitsIntoParts,
  type CallRequest,
  type Refusal,
  type ResourceStage,
  type RiskStage,
  type UpstreamStage,
} from '@vaubaan/gateway-core';
import type { PluginRegistry } from '@vaubaan/plugin-sdk';
import {
  ACCOUNT_IMPORT_CALL,
  partsOfAccountImport,
  SERVICE_ID as VAUBAAN_SERVICE,
} from '@vaubaan/plugin-vaubaan';
import { z } from 'zod';

import {
  accountPath,
  ConnectError,
  CONNECT_ERROR_MESSAGES,
  type AccountService,
} from '../accounts';
import {
  agentLabelOf,
  holdsVaubaanAccount,
  isDenial,
  accountResourcesOf,
  holdingsToJudge,
  withRoot,
  type ExecutionStages,
  type MissionAdmission,
} from '../execution';
import { readBoundedText } from '../http/bounded-body';
import type { Logger } from '../logging';
import type { Store } from '../store';
import type { Clock } from '../store/clock';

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
  /** The execution door's stages: its budget, gate, permission requests and audit. */
  readonly stages: ExecutionStages;
  readonly accounts: Pick<AccountService, 'start'>;
  readonly registry: Pick<PluginRegistry, 'get'>;
  readonly store: Pick<Store, 'users' | 'groups' | 'accountUsers' | 'accounts'>;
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

/** A refusal of the decision, as the MCP door hands it: its code, its sentence, its fields. */
function refusedAnswer(refused: Refusal): Response {
  const { code, hint, ...fields } = refused;
  return answer(code === 'rate-limited' ? 429 : 403, { error: code, message: hint, ...fields });
}

/** What the upstream stage of one import reads and leaves: the key never enters the call. */
interface PendingImport {
  readonly actor: Parameters<AccountService['start']>[0];
  readonly fields: Readonly<Record<string, string>>;
  connected: Extract<Awaited<ReturnType<AccountService['start']>>, { kind: 'connected' }> | null;
  failure: unknown;
}

/** The issues of a body its schema refuses: where and why, never the value. */
function issuesOf(error: z.ZodError): { path: string; message: string }[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
}

export function createAccountImportModule(deps: AccountImportDeps): AccountImportModule {
  const logger = deps.logger.child({ component: 'account-import' });

  // What only the upstream stage may read of a call: the key, and what it connected.
  const pendingImports = new WeakMap<CallRequest, PendingImport>();

  /** The target is the mission's Vaubaan account, as a whole: it holds no resource. */
  const resources: ResourceStage = {
    async resolve(ctx) {
      const account = ctx.accounts.find(
        (a) => a.service === VAUBAAN_SERVICE && a.lost === undefined,
      );
      return account
        ? { ok: true, target: { account, resource: null } }
        : { ok: false, reason: 'This mission does not hold its creator’s Vaubaan account.' };
    },
  };

  /**
   * One part, `vaubaan.account-connect` on the account's root (`partsOfAccountImport`), judged
   * in the mission's labels of its Vaubaan account like any call on parts (risk model §8).
   */
  const risks: RiskStage = {
    async evaluate(ctx, call, target) {
      const plugin = deps.registry.get(VAUBAAN_SERVICE)?.plugin;
      if (!plugin || !splitsIntoParts(plugin))
        return { kind: 'no-catalog', service: VAUBAAN_SERVICE };
      const resources = withRoot(
        await accountResourcesOf({ accounts: deps.store.accounts }, ctx, target.account.id),
        plugin,
        target.account,
      );
      return evaluatePartsForHoldings({
        outcome: partsOfAccountImport(call.args.service, resources),
        holdings: holdingsToJudge(ctx, target.account.id),
        resourceTypes: plugin.resourceTypes,
      });
    },
  };

  /** Runs once the call is allowed and counted: the form's connect, with the key. */
  const upstream: UpstreamStage = {
    async execute(ctx, call) {
      const pending = pendingImports.get(call);
      if (!pending) throw new Error('account import: no pending import for this call');
      const service = String(call.args.service);
      try {
        const result = await deps.accounts.start(pending.actor, service, {
          displayName: typeof call.args.name === 'string' ? call.args.name : null,
          fields: pending.fields,
          alternative: typeof call.args.alternative === 'string' ? call.args.alternative : null,
          viaMissionId: ctx.mission.id,
        });
        if (result.kind !== 'connected') {
          // An `api-key` spec only ever connects; anything else is a bug, never a redirect to follow.
          throw new Error(`account import: unexpected '${result.kind}' for an api-key service`);
        }
        pending.connected = result;
        // What the meter counts: the account, never its credential.
        return { account_id: result.account.id, service: result.account.service };
      } catch (err) {
        pending.failure = err;
        throw err;
      }
    },
  };

  const pipeline = new CallPipeline({ ...deps.stages, resources, risks, upstream });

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
    const inactive = checkMissionActive(ctx);
    if (isRefusal(inactive)) return refusal(403, inactive.code, inactive.hint);
    if (!holdsVaubaanAccount(ctx)) {
      return refusal(
        403,
        'vaubaan-account-required',
        'This mission does not hold a Vaubaan account. Nothing was done.',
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
        'A user connects it in the interface (Accounts → Connect a service).',
      );
    }

    // The person of the mission's Vaubaan account: the one user it has, active (an account
    // without user is refused `account-unavailable` by the stages below).
    const host = ctx.accounts.find((a) => a.service === VAUBAAN_SERVICE && a.lost === undefined);
    const users = host ? await deps.store.accountUsers.usersOf(host.id) : [];
    const personId = users.find((u) => u.active)?.userId;
    const user = personId ? await deps.store.users.getById(personId) : null;
    if (!user) {
      return refusal(
        403,
        'account-unavailable',
        'The Vaubaan account of this mission has no active user. Nothing was done.',
      );
    }
    const actor = { user, groups: await deps.store.groups.groupsOf(user.id) };

    // The call the mission is judged on: what is connected, never the key.
    const call: CallRequest = {
      tool: ACCOUNT_IMPORT_CALL,
      args: {
        service: body.service,
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.alternative !== undefined ? { alternative: body.alternative } : {}),
      },
      agent_label: agentLabelOf(request.headers, undefined),
      client: admitted.client,
    };
    const pending: PendingImport = { actor, fields: body.fields, connected: null, failure: null };
    pendingImports.set(call, pending);
    const outcome = await pipeline.execute(ctx, call);
    switch (outcome.kind) {
      case 'refused':
        return refusedAnswer(outcome.refusal);
      case 'rejected':
        return refusal(403, 'refused', outcome.reason);
      case 'failed': {
        const err = pending.failure;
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
        if (outcome.refusal) return refusedAnswer(outcome.refusal);
        if (err instanceof Error) throw err;
        throw new Error('account import: the connect failed without an error');
      }
      case 'allowed':
        break;
    }
    const connected = pending.connected;
    if (!connected) throw new Error('account import: allowed, yet nothing was connected');
    const { account, discovery } = connected;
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
        users: [user.id],
      },
      resources: discovery?.count ?? 0,
      url: new URL(accountPath(account.id), deps.publicUrl).href,
      next: 'The account is connected in the name of the mission’s creator. They add it to a mission to let an agent use it.',
    });
  }

  return { handlers: { importAccount: handle } };
}
