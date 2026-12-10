/**
 * Mission context — the pipeline's read-only view of an authenticated mission
 * (`@vaubaan/gateway-core` `MissionContext`), loaded from the store on every
 * request.
 *
 * Spec §3.1 "Resource selection": a mission names, per account, the
 * resources it may touch. What it reaches is `reachedResources`
 * (`store/mission-reach.ts`), the rule the mission page and the bootstrap kit
 * read too:
 *
 * - a mission reaches, at this call, the items it names and every item that
 *   carries a label it holds now and later: a new item with the label is reached,
 *   one relabelled out of it no longer is (risk model §4.7);
 * - a mission that now holds on an account what a rule of the account keeps apart
 *   (an item relabelled since it was saved) carries the rule's sentence there
 *   (`rule_broken`): the resource stage refuses every call on that account;
 *
 * Either way a *stale* resource (the last discovery no longer returned it) is
 * left out of `resources`: the mission may not touch it any more, and the
 * resource stage refuses a call that cites it with `resource-not-in-mission`.
 * A *hidden* one selected on purpose stays: hiding is a listing preference of
 * the owner, not a withdrawal.
 *
 * A *self* resource (one of the instance's own hosting, `config.selfResources`,
 * SEC 2026-10-15 H1) is left out too, whatever the mission stored: a policy
 * issued before the instance knew it, or written by hand, still cannot reach
 * it. The plugin then binds no call to it, and the resource stage refuses a
 * call that cites it with `resource-not-in-mission`.
 *
 * `resources` is also what a plugin's `execute` receives (`ctx.resources`): a
 * "list" tool that filters its answer to the mission (`fly__list_apps`,
 * `cloudflare_dns__list_zones`) sees the same lists.
 *
 * An account whose part of the mission is lost (revoked, or the creator's
 * access to it withdrawn: `MissionGrounds`) stays in `accounts`, marked
 * `lost`: the pipeline refuses its calls `account-revoked` and `tools/list`
 * leaves its tools out, while the mission serves through the others.
 *
 * Nothing here is cached: the reads are local (SQLite) and a revocation, an
 * expired account or a stale resource must be seen by the next call.
 */
import type {
  AuthenticatedToken,
  AccountOwner,
  MissionAccount,
  MissionContext,
  MissionResource,
  MissionHolding,
} from '@vaubaan/gateway-core';
import type { IdentifierLabel } from '@vaubaan/shared';

import { brokenRules, isUnlabelled, ruleCallRefusal } from '../../lib/labels/labels';

import { periodOf, policyEntryOf } from '../budget';
import { isSelfResource, type SelfResource } from '../config';
import {
  accountCredentialKind,
  accountOwnerOf,
  accountPublicFields,
  accountSummaryOf,
} from '../accounts/mapping';
import type { LostPart } from '../authority';
import type { Store } from '../store';
import { reachedResourcesByHolding, userLabelNames } from '../store/mission-reach';
import type {
  AccountLabelRecord,
  AccountRecord,
  AccountResourceRecord,
  MissionRecord,
} from '../store/types';

export type MissionContextStore = Pick<
  Store,
  'accounts' | 'labels' | 'users' | 'groups' | 'missionLogs'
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
    ...(record.metadata ? { metadata: record.metadata } : {}),
  };
}

/** A label a holding keeps now and later, as the pipeline reads it. */
function heldLabelOf(
  name: string,
  labels: readonly AccountLabelRecord[],
  pathLabels: ReadonlySet<string>,
): NonNullable<MissionHolding['label']> {
  if (isUnlabelled(name)) {
    const except = labels.flatMap((label) =>
      label.kind === 'user' && label.pattern ? [label.pattern] : [],
    );
    return { name, on_path: false, unlabelled_except: except };
  }
  const pattern = labels.find((label) => label.name === name)?.pattern ?? null;
  return { name, on_path: pathLabels.has(name), ...(pattern ? { pattern } : {}) };
}

/**
 * The owner's labels at the levels that qualify permissions (Gmail's correspondents),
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

/** What a refusal shows so a human can be contacted: the user's email or the group's name. */
async function ownerOf(
  store: Pick<Store, 'users' | 'groups'>,
  account: AccountRecord,
): Promise<AccountOwner> {
  const { kind, id, name } = await accountOwnerOf(store, account);
  return { kind, id, display: name ?? `a ${kind} that no longer exists` };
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
  /** The accounts whose part of the mission is lost (`MissionGrounds.inspect`). */
  lost: readonly LostPart[] = [],
  /** The levels of a service whose labels qualify permissions (its plugin's `paths`). */
  qualifyingLevelsOf: (service: string) => readonly string[] = () => [],
): Promise<MissionContext> {
  const accounts: MissionAccount[] = [];
  const resources: MissionResource[] = [];
  const holdings: MissionHolding[] = [];
  const lostOn = new Map(lost.map((part) => [part.accountId, part.cause] as const));

  for (const selection of mission.accounts) {
    const account = await store.accounts.getById(selection.accountId);
    // Accounts are never deleted (revocation keeps the row); a missing one
    // simply gives the mission nothing to call.
    if (!account) continue;
    const discovered = await store.accounts.listResources(account.id);
    const labels = store.labels.labelsOf(account.id);
    const pathLabels = new Set(
      labels.filter((label) => label.readFrom === 'path').map((label) => label.name),
    );
    const isSelf = (r: AccountResourceRecord): boolean =>
      isSelfResource(selfResources, account.service, r.ref);
    const byHolding = reachedResourcesByHolding(
      selection,
      discovered,
      isSelf,
      pathLabels,
      userLabelNames(labels),
    );
    const named = new Set(selection.holdings.flatMap((holding) => holding.resourceIds));
    const [broken] = brokenRules(
      {
        labels: selection.holdings.flatMap((holding) =>
          holding.label === null || isUnlabelled(holding.label) ? [] : [holding.label],
        ),
        items: discovered.filter((r) => named.has(r.id)),
      },
      labels,
      store.labels.rulesOf(account.id),
    );
    const loss = lostOn.get(account.id);
    accounts.push({
      ...accountSummaryOf(account),
      owner: await ownerOf(store, account),
      credential_kind: accountCredentialKind(account, null),
      // What the classifier may cite of the account (a Fly organization): never a secret.
      public_fields: accountPublicFields(account),
      // Read at this call: an owner's change applies from the next one, with no refresh.
      settings: account.settings,
      ...qualifierLabelsOf(labels, qualifyingLevelsOf(account.service)),
      // Any resource it reaches, selected or not, stale or not: the credential still reaches it.
      hosts_instance: discovered.some((r) => isSelfResource(selfResources, account.service, r.ref)),
      ...(selection.holdings.some((holding) => holding.label !== null)
        ? { holds_labels: true }
        : {}),
      ...(broken ? { rule_broken: ruleCallRefusal(account.displayName, broken) } : {}),
      // A revoked account is lost whatever the grounds said: its status is final.
      ...(loss === 'access-withdrawn'
        ? { lost: 'access-withdrawn' as const }
        : loss || account.status === 'revoked'
          ? { lost: 'account-revoked' as const }
          : {}),
    });
    for (const holding of selection.holdings) {
      const reached = byHolding.get(holding.id) ?? [];
      holdings.push({
        id: holding.id,
        account_id: account.id,
        position: holding.position,
        resource_ids: reached.map((r) => r.id),
        label: holding.label === null ? null : heldLabelOf(holding.label, labels, pathLabels),
      });
    }
    const reachedIds = new Set([...byHolding.values()].flat().map((r) => r.id));
    for (const record of discovered) {
      if (reachedIds.has(record.id)) resources.push(missionResourceOf(account, record));
    }
  }

  const missionLog = await store.missionLogs.getByMission(mission.id);
  return {
    mission: {
      id: mission.id,
      name: mission.name,
      status: mission.status,
      creator_id: mission.creatorUserId,
      expires_at: mission.expiresAt,
      period: periodOf(mission),
    },
    token: { id: token.id, prefix: token.prefix, holder: token.holder },
    accounts,
    resources,
    holdings: holdings,
    policy: mission.policy.map(policyEntryOf),
    missionLog: missionLog ? { id: missionLog.id, started_at: missionLog.createdAt } : null,
  };
}
