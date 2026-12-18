/**
 * The rig of the authority integration tests: the execution instance (real
 * composition root on the `:memory:` store, the Depot fixture plugin, Ada
 * owning the Depot account) plus what sharing needs — a second user, an
 * operator, missions issued by anyone, and the admin entries written.
 */
import type { AdminAuditEntry } from '@vaubaan/gateway-core';
import type { MissionPolicyEntry } from '@vaubaan/shared';

import { levelOfService, sortAccount, type LabelSpec } from '../../support/store/labels';

import type { Actor } from '../../../src/server/accounts';
import {
  DEPOT,
  executionInstance,
  line,
  type ExecutionInstance,
  type ExecutionInstanceOptions,
  type IssuedMission,
} from '../../support/execution/testing';
import type { IssueResult } from '../../../src/server/missions';
import type { MissionStatus, UserRecord } from '../../../src/server/store/types';

export const OPERATOR_EMAIL = 'ops@example.com';
export const READ = `${DEPOT}.read`;
export const WRITE_STAGING = `${DEPOT}[staging].write`;
export const WRITE_PROD = `${DEPOT}[prod].write`;
export const PURGE = `${DEPOT}.purge`;
export const PROFILE = `${DEPOT}.profile`;

export interface AuthorityRig extends ExecutionInstance {
  readonly bob: UserRecord;
  readonly operator: UserRecord;
  /** The user with their *current* groups, as a page or a handler builds it. */
  actor(user: UserRecord): Promise<Actor>;
  /** The raw outcome of an issuance on the Depot account, refused or not. */
  tryIssue(
    user: UserRecord,
    riskIds: readonly string[],
    name?: string,
    entryOf?: (riskId: string) => MissionPolicyEntry,
  ): Promise<IssueResult>;
  /** An issuance that must succeed. */
  issueFor(
    user: UserRecord,
    riskIds: readonly string[],
    name?: string,
    entryOf?: (riskId: string) => MissionPolicyEntry,
  ): Promise<IssuedMission>;
  /** The status the mission page reads: `expired` past its end, else the stored one. */
  statusOf(mission: IssuedMission): Promise<MissionStatus | undefined>;
  /** What the `missions.status` column holds. */
  storedStatusOf(mission: IssuedMission): Promise<MissionStatus | undefined>;
  adminEntries(act: AdminAuditEntry['act']): Promise<AdminAuditEntry[]>;
  /** `tools/call depot__read_item` on the unlabelled space: touches `depot.read`. */
  read(mission: IssuedMission): ReturnType<ExecutionInstance['call']>;
}

export async function authorityRig(options: ExecutionInstanceOptions = {}): Promise<AuthorityRig> {
  const instance = await executionInstance({
    ...options,
    env: { VAUBAAN_ADMIN_EMAILS: OPERATOR_EMAIL, ...options.env },
  });
  const { root } = instance;
  const bob = await root.store.users.upsertFromIdp({
    issuer: 'http://idp.test',
    subject: 'idp|bob',
    email: 'bob@example.com',
    displayName: 'Bob',
  });
  const operator = await root.store.users.upsertFromIdp({
    issuer: 'http://idp.test',
    subject: 'idp|ops',
    email: OPERATOR_EMAIL,
    displayName: 'Ops',
  });

  /**
   * The label a mission with these lines picks (ADR
   * each-label-carries-its-rights-a-mission-picks-labels): one label per distinct set of
   * rights. The first holds the staging spaces (one environment); a label with other rights
   * cannot hold them too (a resource is in one label), so it holds nothing: a call through it
   * is refused, never allowed by mistake.
   */
  const labels: Record<string, LabelSpec> = {};
  const labelOf = (policy: readonly MissionPolicyEntry[]): string => {
    const rights = Object.fromEntries(
      policy.map((p) => [
        p.risk_id,
        {
          gate: p.gate,
          quota: p.quota,
          periodSeconds: 86_400,
          rateLimit: p.rate_limit.max,
          rateWindowSeconds: p.rate_limit.window_seconds,
        },
      ]),
    );
    const key = JSON.stringify(rights);
    const found = Object.entries(labels).find(([, l]) => JSON.stringify(l.rights) === key);
    if (found) return found[0];
    const name = `rights-${Object.keys(labels).length + 1}`;
    labels[name] =
      Object.keys(labels).length === 0
        ? { when: ['identifier app-staging', 'identifier scratch'], rights }
        : { rights };
    sortAccount(root.store, instance.account.id, {
      ...levelOfService(root.registry, instance.account.service),
      labels,
    });
    return name;
  };

  const rig: AuthorityRig = {
    ...instance,
    bob,
    operator,
    async actor(user) {
      return { user, groups: await root.store.groups.groupsOf(user.id) };
    },
    tryIssue(user, riskIds, name = 'Shared mission', entryOf = (id) => line(id)) {
      const label = labelOf(riskIds.map(entryOf));
      return root.missions.service.issue(user, {
        name,
        accounts: [{ account_id: instance.account.id, labels: [label] }],
        expires_at: null,
      });
    },
    async issueFor(user, riskIds, name, entryOf) {
      const result = await rig.tryIssue(user, riskIds, name, entryOf);
      if (!result.ok) throw new Error(`issue refused: ${JSON.stringify(result)}`);
      return { mission: result.mission, token: result.token.secret, prefix: result.token.prefix };
    },
    async statusOf(mission) {
      // Read as it stands, whoever reads it.
      const stored = await root.store.missions.getById(mission.mission.id);
      return stored ? (await root.missions.service.standing(stored)).mission.status : undefined;
    },
    async storedStatusOf(mission) {
      return (await root.store.missions.getById(mission.mission.id))?.status;
    },
    async adminEntries(act) {
      const entries = await root.store.audit.list({ kind: 'admin' });
      return entries.filter(
        (e): e is typeof e & AdminAuditEntry => e.kind === 'admin' && e.act === act,
      );
    },
    read(mission) {
      return instance.call(mission, `${DEPOT}__read_item`, { space: 'scratch' });
    },
  };
  return rig;
}
