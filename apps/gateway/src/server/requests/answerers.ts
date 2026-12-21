/**
 * Who answers a request (spec §3.6). Any request but one: the users of the account it touches.
 * "Reach this resource" belongs to the mission (ADR
 * a-refused-resource-raises-one-reach-request-telling-nothing-of-it): the users of every
 * account of the tool's service the mission holds answer it, their bells ring, and the
 * mission's creator always may. Its own `accountId` (the account the agent named) chooses
 * nobody.
 */
import type { PluginRegistry } from '@vaubaan/plugin-sdk';

import type { Subject } from '../authority';
import type { Store } from '../store';
import type { AccountRecord, MissionRecord, RequestRecord } from '../store/types';

export interface AnswerersDeps {
  readonly store: Pick<Store, 'accounts'>;
  /** Which service the refused call's tool belongs to: "reach this resource" names no account. */
  readonly registry: Pick<PluginRegistry, 'serviceForTool'>;
}

/** The service of the tool a request's call named; `null` when no plugin declares it. */
export function serviceOfRequest(deps: Pick<AnswerersDeps, 'registry'>, request: RequestRecord) {
  return request.tool === null
    ? null
    : (deps.registry.serviceForTool(request.tool)?.plugin.id ?? null);
}

/**
 * The accounts whose users answer `request`: its own account, or for "reach this resource" the
 * mission's accounts of the tool's service still connected. Empty: no user of an account does
 * (an old request, an account gone); the creator still answers a "reach this resource".
 */
export async function answeringAccountsOf(
  deps: AnswerersDeps,
  request: RequestRecord,
  mission: Pick<MissionRecord, 'accounts'>,
): Promise<AccountRecord[]> {
  if (request.sort !== 'reach-resource') {
    const own = request.accountId ? await deps.store.accounts.getById(request.accountId) : null;
    return own ? [own] : [];
  }
  const service = serviceOfRequest(deps, request);
  if (service === null) return [];
  const held = await Promise.all(
    mission.accounts.map((m) => deps.store.accounts.getById(m.accountId)),
  );
  return held.filter(
    (a): a is AccountRecord => a !== null && a.service === service && a.status !== 'revoked',
  );
}

/** Whether `user` answers `request`: a user of an account that answers it, or, for "reach this resource", the mission's creator. */
export async function answersRequest(
  deps: AnswerersDeps & {
    readonly isUser: (user: Subject, account: AccountRecord) => Promise<boolean>;
  },
  user: Subject,
  request: RequestRecord,
  mission: Pick<MissionRecord, 'accounts' | 'creatorUserId'>,
): Promise<boolean> {
  if (request.sort === 'reach-resource' && mission.creatorUserId === user.id) return true;
  for (const account of await answeringAccountsOf(deps, request, mission)) {
    if (await deps.isUser(user, account)) return true;
  }
  return false;
}
