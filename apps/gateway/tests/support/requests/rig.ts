/**
 * Test helper for the requests a refusal raises on the Depot rig (spec §3.3 bis–3.6): the
 * execution instance with a fake messaging fetch (what the lit bells ring reaches a generic
 * address per user), a second user of the account, and missions picking labels by name.
 */
import type { RpcBody } from '../execution/testing';
import {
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
import type { UserRecord } from '../../../src/server/store/types';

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
