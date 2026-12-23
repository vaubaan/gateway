/**
 * Test helper for the requests a refusal raises on the Depot rig (spec §3.3 bis–3.6): the
 * execution instance with a fake messaging fetch (what the lit bells ring reaches a generic
 * address per user), a second user of the account, missions picking labels by name, and more
 * accounts of a service (the Depot's, or another plugin's).
 */
import type { RpcBody } from '../execution/testing';
import {
  DEPOT,
  depotSecret,
  executionInstance,
  type ExecutionInstance,
  type ExecutionInstanceOptions,
  type IssuedMission,
} from '../execution/testing';
import {
  fakeMessagingFetch,
  fakeResolver,
  type FakeMessagingFetch,
} from '../notifications/testing';
import { serializeSecret } from '../../../src/server/accounts';
import { unsortedLevelsOf } from '../../../src/server/accounts/label-placement';
import { labelPathsOf } from '../../../src/server/accounts/level-scope';
import type { Store } from '../../../src/server/store';
import type { AccountRecord, UserRecord } from '../../../src/server/store/types';

export interface RequestRig {
  readonly rig: ExecutionInstance;
  /** Every body a generic address received. */
  readonly web: FakeMessagingFetch;
  /** A second user of the account. */
  readonly bob: UserRecord;
  /** A user of the instance who is not a user of the account. */
  readonly dave: UserRecord;
  /** A mission of `by` (default Ada) picking these labels of the Depot account. */
  issued(labels: readonly string[], by?: UserRecord, name?: string): Promise<IssuedMission>;
  /** A generic address of `user`, at `https://hooks.example.com/<name>`. */
  addressOf(user: UserRecord, name: string): Promise<void>;
  /** A user of the instance, by name (created once). */
  user(name: string): Promise<UserRecord>;
  /**
   * Another account of `service` (default the Depot's) of `users`, the first creating it, with
   * its Unsorted labels and these resources discovered.
   */
  account(input: {
    readonly name: string;
    readonly users: readonly UserRecord[];
    readonly refs: readonly string[];
    readonly service?: string;
  }): Promise<AccountRecord>;
}

export async function requestRig(options: ExecutionInstanceOptions = {}): Promise<RequestRig> {
  const web = fakeMessagingFetch();
  const rig = await executionInstance({
    ...options,
    deps: { notificationFetch: web.fetch, notificationResolve: fakeResolver(), ...options.deps },
  });
  const user = (name: string) =>
    rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: `idp|${name}`,
      email: `${name}@example.com`,
      displayName: name,
    });
  const bob = await user('bob');
  const dave = await user('dave');
  await rig.root.store.accountUsers.add(rig.account.id, bob.id);
  return {
    rig,
    web,
    bob,
    dave,
    async issued(labels, by = rig.ada, name = 'Reads staging') {
      const result = await rig.root.missions.service.issue(by, {
        name,
        accounts: [{ account_id: rig.account.id, labels: [...labels] }],
      });
      if (!result.ok) throw new Error(`issue refused: ${JSON.stringify(result)}`);
      return { mission: result.mission, token: result.token.secret, prefix: result.token.prefix };
    },
    user,
    async account({ name, users, refs, service = DEPOT }) {
      const [first, ...others] = users;
      if (first === undefined) throw new Error('an account has a user');
      const store = rig.root.store;
      const account = await store.accounts.create({
        service,
        firstUserId: first.id,
        displayName: name,
        credential: serializeSecret(depotSecret()),
      });
      for (const other of others) await store.accountUsers.add(account.id, other.id);
      store.accountSorting.ensureUnsortedLabels(
        account.id,
        unsortedLevelsOf(labelPathsOf(rig.root.registry.get(service)?.plugin ?? {})),
      );
      await store.accounts.syncDiscoveredResources(
        account.id,
        // As the depot's discovery lists a space: with its type, which the placement reads.
        refs.map((ref) => ({ ref, displayName: ref, serviceLabel: null, level: 'space' })),
      );
      return account;
    },
    async addressOf(who, name) {
      const added = await rig.root.notifications.addresses.add(who, {
        kind: 'generic',
        label: `${name}'s tool`,
        url: `https://hooks.example.com/${name}`,
      });
      if (!added.ok) throw new Error(added.problem);
    },
  };
}

/** The request a refused call raised: its id, read off the refusal. */
export function raisedBy(refused: RpcBody, code: string): string {
  if (refused.error?.data?.code !== code) {
    throw new Error(`not refused ${code}: ${JSON.stringify(refused)}`);
  }
  const id = refused.error.data.request_id;
  if (typeof id !== 'string') throw new Error(`no request raised: ${JSON.stringify(refused)}`);
  return id;
}

/**
 * What the "reach this resource" a `label-not-in-mission` refusal raised cites: the type and the
 * ref the call gave (P852, option B). The refusal names neither, nor any label: the request does.
 */
export async function citedBy(
  store: Pick<Store, 'requests'>,
  refused: RpcBody,
): Promise<{ readonly type: string; readonly ref: string } | null> {
  const request = await store.requests.getById(raisedBy(refused, 'label-not-in-mission'));
  if (request?.sort !== 'reach-resource') throw new Error('the refusal raised no reach request');
  return request.cited;
}

/**
 * A refusal as the agent reads it, byte for byte, with the id of the request it raised masked
 * (in `request_id`, `request_url` and the hint): two refusals of different resources compare
 * equal when nothing else tells them apart (P852, option B).
 */
export function refusalShape(refused: RpcBody): string {
  const wire = JSON.stringify(refused.error);
  const id = refused.error?.data?.request_id;
  return typeof id === 'string' ? wire.split(id).join('<request>') : wire;
}
