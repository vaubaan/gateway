/**
 * Mission context — the pipeline's read-only view of an authenticated mission
 * (`@vaubaan/gateway-core` `MissionContext`), loaded from the store on every
 * request.
 *
 * Spec §3.1 "Resource selection": a mission picks, per account, labels; what it
 * reaches and what it may do there are read at this call from the account's sorting
 * (`labelHoldingsOf`, `label-holdings.ts`), the reading the mission page and the bootstrap
 * kit share: a resource the rules move into a picked label is reached, one moved out no
 * longer is, and a right a user changes applies from this call (risk model §4.7).
 *
 * A *stale* resource (the last discovery no longer returned it) keeps its
 * placement: in a picked label it stays in `resources`, and the service says it
 * no longer exists (risk model §8). A *hidden* one in a picked label stays: hiding is a listing preference of
 * a user, not a withdrawal.
 *
 * A *self* resource (one of the instance's own hosting, `config.selfResources`,
 * SEC 2026-10-15 H1) is left out too, whatever the mission stored: a policy
 * issued before the instance knew it, or written by hand, still cannot reach
 * it. The plugin then binds no call to it, and a call that cites it is refused like any
 * resource the mission does not reach (`reach-ask.ts`): its request cannot be granted.
 *
 * `resources` is also what a plugin's `execute` receives (`ctx.resources`): a
 * "list" tool that filters its answer to the mission (`fly__list_apps`,
 * `cloudflare_dns__list_zones`) sees the same lists.
 *
 * An account whose part of the mission is lost (revoked) stays in `accounts`, marked
 * `lost`: the pipeline refuses its calls `label-not-in-mission` and `tools/list`
 * leaves its tools out, while the mission serves through the others.
 *
 * Nothing here is cached: the reads are local (SQLite) and a revocation, an
 * expired account or a stale resource must be seen by the next call.
 */
import type {
  AuthenticatedToken,
  MissionAccount,
  MissionContext,
  MissionResource,
  MissionHolding,
} from '@vaubaan/gateway-core';
import { qualifyingLevels, type PathsDeclaration, type ServicePlugin } from '@vaubaan/plugin-sdk';
import type { IdentifierLabel, MissionPolicyEntry } from '@vaubaan/shared';

import { periodOf } from '../budget';
import { isSelfResource, type SelfResource } from '../config';
import {
  accountCredentialKind,
  activeUserEmailsOf,
  accountPublicFields,
  accountSummaryOf,
} from '../accounts/mapping';
import type { Store } from '../store';
import { singleResourceOf } from '../accounts/label-placement';
import { labelledRootTypeOf } from '../accounts/level-scope';
import { labelHoldingsOf } from './label-holdings';
import type {
  AccountLabelRecord,
  AccountRecord,
  AccountResourceRecord,
  MissionRecord,
} from '../store/types';

export type MissionContextStore = Pick<
  Store,
  'accounts' | 'accountUsers' | 'labels' | 'accountSorting' | 'users' | 'missionLogs'
>;

/** The shared `AccountResource` of a stored row — what `classify` and `execute` receive. */
export function missionResourceOf(
  account: Pick<AccountRecord, 'id' | 'service'>,
  record: AccountResourceRecord,
): MissionResource {
  return {
    id: record.id,
    account_id: account.id,
    service: account.service,
    ref: record.ref,
    // The service label discovery gave it: the only label a catalog's risk reads (§6).
    env: record.serviceLabel,
    labels: record.labels,
    displayName: record.displayName,
    discovered_at: record.discoveredAt,
    // The level discovery listed it at (an Outlook calendar beside the mailbox).
    // SDK 6: the same level is its type, under its parent, with its rule fields.
    ...(record.level !== null ? { level: record.level, type: record.level } : {}),
    ...(record.parentRef !== null ? { parent: record.parentRef } : {}),
    ...(record.fields !== null ? { fields: record.fields } : {}),
    ...(record.metadata ? { metadata: record.metadata } : {}),
  };
}

/**
 * The account's labels at the levels that qualify permissions (Gmail's correspondents),
 * as the classifier and the executor read them: name, level, globs, identifiers.
 */
function qualifierLabelsOf(
  labels: readonly AccountLabelRecord[],
  levels: readonly string[],
): { labels?: IdentifierLabel[] } {
  const qualifying = labels.filter(
    (label) => label.kind === 'user' && levels.includes(label.level),
  );
  if (qualifying.length === 0) return {};
  return {
    labels: qualifying.map((label) => ({
      name: label.name,
      level: label.level,
      pattern: label.pattern?.glob ?? null,
      identifiers: label.identifiers ?? [],
    })),
  };
}

/** The pipeline's period of a stored mission; the mapping lives in `budget/mapping.ts`. */
export { periodOf };

export async function loadMissionContext(
  store: MissionContextStore,
  mission: MissionRecord,
  /** The verified token and its holder (`MissionService.verifyToken`): who is calling. */
  token: AuthenticatedToken,
  /** The instance's own resources: never part of a mission's context. */
  selfResources: readonly SelfResource[],
  /**
   * A service's plugin: its `paths` (qualifying levels, rule fields' sources) and its resource
   * types (the account itself, in the root label: `labelledRootTypeOf`); `null`: none loaded.
   */
  pluginOf: (service: string) => Pick<ServicePlugin, 'paths' | 'resourceTypes'> | null,
): Promise<MissionContext> {
  const pathsOf = (service: string): PathsDeclaration | null => pluginOf(service)?.paths ?? null;
  const accounts: MissionAccount[] = [];
  const resources: MissionResource[] = [];
  const holdings: MissionHolding[] = [];
  const policy: MissionPolicyEntry[] = [];

  for (const selection of mission.accounts) {
    const account = await store.accounts.getById(selection.accountId);
    // Accounts are never deleted (revocation keeps the row); a missing one
    // simply gives the mission nothing to call.
    if (!account) continue;
    const discovered = await store.accounts.listResources(account.id);
    // Only a 5.x plugin's qualifying levels read the account's own labels (`account_labels`):
    // an SDK 6 plugin declares none (`sdk6Issues`), so nothing is read for it.
    const qualifying = qualifyingLevelsOf(pathsOf(account.service));
    const labels = qualifying.length === 0 ? [] : store.labels.labelsOf(account.id);
    const isSelf = (r: AccountResourceRecord): boolean =>
      isSelfResource(selfResources, account.service, r.ref);
    const held = labelHoldingsOf({
      accountId: account.id,
      sources: pathsOf(account.service),
      rootType: labelledRootTypeOf(pluginOf(account.service)),
      sorting: store.accountSorting.sortingOf(account.id),
      picks: store.accountSorting.pickedLabels(mission.id, account.id),
      discovered,
      isSelf,
    });
    accounts.push({
      ...accountSummaryOf(account),
      users: await activeUserEmailsOf(store, account.id),
      credential_kind: accountCredentialKind(account, null),
      // What the classifier may cite of the account (a Fly organization): never a secret.
      public_fields: accountPublicFields(account),
      // Read at this call: a user's change applies from the next one, with no refresh.
      settings: account.settings,
      ...qualifierLabelsOf(labels, qualifying),
      // Any resource it reaches, selected or not, stale or not: the credential still reaches it.
      hosts_instance: discovered.some((r) => isSelfResource(selfResources, account.service, r.ref)),
      holds_labels: true,
      place_part: held.placePart,
      sorted_by_labels: true,
      ...singleOf(singleResourceOf(pathsOf(account.service), discovered, isSelf)),
      // A revoked account's part of the mission is lost: its status is final.
      ...(account.status === 'revoked' ? { lost: 'account-revoked' as const } : {}),
    });
    holdings.push(...held.holdings);
    policy.push(...held.policy);
    for (const record of held.reached) resources.push(missionResourceOf(account, record));
  }

  const missionLog = await store.missionLogs.getByMission(mission.id);
  return {
    mission: {
      id: mission.id,
      name: mission.name,
      status: mission.status,
      creator_id: mission.creatorUserId,
      period: periodOf(),
    },
    token: { id: token.id, prefix: token.prefix, name: token.name },
    accounts,
    resources,
    holdings: holdings,
    policy,
    missionLog: missionLog ? { id: missionLog.id, started_at: missionLog.createdAt } : null,
  };
}

/** The levels whose labels qualify permissions, by the plugin's declaration; none without one. */
function qualifyingLevelsOf(paths: PathsDeclaration | null): readonly string[] {
  return paths ? qualifyingLevels(paths) : [];
}

/** The `single_resource` field of a mission account: the ref of its one resource, if any. */
function singleOf(one: AccountResourceRecord | null): { single_resource?: string } {
  return one === null ? {} : { single_resource: one.ref };
}
