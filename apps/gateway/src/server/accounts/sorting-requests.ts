/**
 * What the answers to "grant this action" and "sort this resource" read and write on an account
 * (spec §3.4): a yes is an edit of the account's sorting by the user who answers, checked,
 * written and audited as that user's save on the account's rules page would be
 * (`AccountSortingService.prepare`), never anything more.
 *
 *   grant   each label asked gains its right, with the limit, period and ask the user sets
 *           for it, all in one save; every mission holding the label reads it from its next
 *           call;
 *   sort    an exact rule at the top of the account's rules puts the resource in the label the
 *           user picks, a label of the resource's type (never Unsorted, never root); the user
 *           may write a broader rule instead on the rules page.
 *
 * The reads give a request's page what it shows: the label, the action and the label's other
 * missions; the resource, its type and the labels it may go to.
 */
import type { PluginRegistry } from '@vaubaan/plugin-sdk';
import type { RiskId } from '@vaubaan/shared';

import { RIGHT_PERIODS, type RightGate } from '../../lib/labels/rights';
import { exactConditionOf } from '../../lib/labels/sorting';
import { defaultLineOf } from '../../lib/missions/macro-actions';
import { isSelfResource, type SelfResource } from '../config';
import type { Store } from '../store';
import type { AccountSorting, SortingLabelRecord } from '../store/repositories/account-sorting';
import type { AccountRecord } from '../store/types';
import { resourcesByLabel, undecidedRuleOf, type UndecidedRule } from './label-placement';
import { labelledRootTypeOf } from './level-scope';
import { labelNames, namedRights, sortingCatalogOf } from './sorting-drafts';
import type {
  AccountSortingService,
  MissionRef,
  PreparedSortingWrite,
  SortingActor,
  SortingDraft,
  SortingDraftRight,
  SortingResult,
} from './sorting-service';
import { accountPath } from './user-paths';

/** A right as a user sets it on a "grant this action": its limit, its period, its ask. */
export interface GrantedRight {
  readonly quota: number;
  readonly periodSeconds: number;
  readonly gate: RightGate;
}

/** What a "grant this action" page shows of the label and the action (spec §3.4). */
export interface GrantFacts {
  readonly label: { readonly id: string; readonly name: string; readonly root: boolean };
  /** The other active missions picking the label: the new right reaches them too. */
  readonly other_missions: readonly MissionRef[];
  /** The right the label holds for the action now; `null`: none (the request's case). */
  readonly right_now: GrantedRight | null;
  /** What the form starts from: the action's row at the default trust level. */
  readonly defaults: GrantedRight;
  /** The periods a limit may be counted over, shortest first. */
  readonly periods: readonly number[];
}

/** What a "sort this resource" page shows of the resource and where it may go (spec §3.4). */
export interface SortFacts {
  readonly resource: {
    readonly id: string;
    readonly ref: string;
    readonly name: string;
    /** Its type (`level`); `null` when the plugin does not say. */
    readonly type: string | null;
  };
  /** The account's own labels of that type, by name: never Unsorted, never root. */
  readonly labels: readonly { readonly id: string; readonly name: string }[];
  /** The label the resource is in now; `null`: Unsorted (or no label at all). */
  readonly placed: { readonly id: string; readonly name: string } | null;
  /** The account's labels and rules page, where a broader rule is written. */
  readonly rules_href: string;
  /** The rule that cannot decide it and so leaves it in Unsorted (§6); `null`: none. */
  readonly undecided: UndecidedRule | null;
}

/** One line of a "grant this action" as the user answered it: the label, the action, the right. */
export interface GrantedLine {
  readonly labelId: string;
  readonly riskId: RiskId;
  readonly right: GrantedRight;
}

/** Why a yes cannot be written as asked, before anything is: the request page's sentence. */
export type SortingRequestProblem =
  | { readonly ok: false; readonly reason: 'gone'; readonly message: string }
  | { readonly ok: false; readonly reason: 'invalid'; readonly message: string };

export interface SortingRequestsDeps {
  readonly store: Pick<Store, 'accounts' | 'accountSorting' | 'labels'>;
  readonly registry: Pick<PluginRegistry, 'get'>;
  readonly sorting: Pick<AccountSortingService, 'prepare' | 'refusalOf'>;
  readonly selfResources: readonly SelfResource[];
}

/** How a page names the built-in label root. */
const ROOT_NAME = 'root';
const DAY = 86_400;

export class SortingRequests {
  constructor(private readonly deps: SortingRequestsDeps) {}

  /** The store's refusal of a prepared write, read as the sorting service reads it. */
  refusalOf(err: unknown) {
    return this.deps.sorting.refusalOf(err);
  }

  /** The label and the action of a "grant this action"; `null` when the label is gone. */
  async grantFacts(
    accountId: string,
    labelId: string,
    riskId: RiskId,
    missionId: string,
  ): Promise<GrantFacts | null> {
    const account = await this.deps.store.accounts.getById(accountId);
    if (!account) return null;
    const sorting = this.deps.store.accountSorting.sortingOf(accountId);
    const label = sorting.labels.find((l) => l.id === labelId);
    if (!label) return null;
    const now = sorting.rights.find((r) => r.labelId === labelId && r.riskId === riskId);
    const line = this.defaultLine(account, riskId);
    return {
      label: { id: label.id, name: nameOf(label), root: label.builtin === 'root' },
      other_missions: this.deps.store.accountSorting
        .pickersOf([labelId])
        .filter((p) => p.missionStatus === 'active' && p.missionId !== missionId)
        .map((p) => ({ id: p.missionId, name: p.missionName })),
      right_now: now
        ? { quota: now.quota, periodSeconds: now.periodSeconds, gate: now.gate }
        : null,
      defaults: { quota: line.quota, periodSeconds: DAY, gate: line.gate },
      periods: RIGHT_PERIODS,
    };
  }

  /**
   * The yes to a "grant this action", ready to write in one save: each line's label with its
   * right set as the user set it (one it holds already is replaced), every other right, label
   * and rule kept. A label of any line deleted since: nothing is written.
   */
  async prepareGrant(
    actor: SortingActor,
    accountId: string,
    lines: readonly GrantedLine[],
  ): Promise<SortingResult<PreparedSortingWrite> | SortingRequestProblem> {
    for (const { right } of lines) {
      const problem = rightProblem(right);
      if (problem) return { ok: false, reason: 'invalid', message: problem };
    }
    const account = await this.deps.store.accounts.getById(accountId);
    if (!account) return gone('The account is gone.');
    const revision = this.deps.store.accountSorting.revisionOf(accountId);
    const sorting = this.deps.store.accountSorting.sortingOf(accountId);
    const granted: SortingDraftRight[] = [];
    for (const { labelId, riskId, right } of lines) {
      const label = sorting.labels.find((l) => l.id === labelId);
      if (!label) return gone('A label was deleted since: there is nothing to grant.');
      granted.push({
        label: label.name,
        riskId,
        gate: right.gate,
        quota: right.quota,
        periodSeconds: right.periodSeconds,
      });
    }
    const rights = [
      ...namedRights(sorting).filter(
        (r) => !granted.some((g) => g.label === r.label && g.riskId === r.riskId),
      ),
      ...granted,
    ];
    return this.deps.sorting.prepare(actor, accountId, { ...draftOf(sorting, revision), rights });
  }

  /** The resource of a "sort this resource" and where it may go; `null` when it is gone. */
  async sortFacts(accountId: string, resourceId: string): Promise<SortFacts | null> {
    const found = await this.resourceOf(accountId, resourceId);
    if (!found) return null;
    const { account, resource, sorting, discovered } = found;
    const registered = this.deps.registry.get(account.service)?.plugin;
    const type = resource.level;
    const placed = resourcesByLabel(
      sorting,
      discovered,
      (r) => isSelfResource(this.deps.selfResources, account.service, r.ref),
      labelledRootTypeOf(registered),
    );
    const holder = sorting.labels.find(
      (l) => l.builtin === null && (placed.get(l.id) ?? []).some((r) => r.id === resource.id),
    );
    return {
      resource: { id: resource.id, ref: resource.ref, name: resource.displayName, type },
      labels: sorting.labels
        .filter((l) => l.builtin === null && l.level === type)
        .map((l) => ({ id: l.id, name: l.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      placed: holder ? { id: holder.id, name: holder.name } : null,
      rules_href: `${accountPath(account.id)}/labels`,
      undecided: holder ? null : undecidedRuleOf(sorting, resource),
    };
  }

  /**
   * The yes to a "sort this resource", ready to write: an exact rule on the resource, at the top
   * of the account's rules, into `labelId`, a label of the resource's type (`sortFacts.labels`);
   * every other rule, label and right kept.
   */
  async prepareSort(
    actor: SortingActor,
    accountId: string,
    resourceId: string,
    labelId: string,
  ): Promise<SortingResult<PreparedSortingWrite> | SortingRequestProblem> {
    const facts = await this.sortFacts(accountId, resourceId);
    if (!facts) return gone('The resource is gone from the account: there is nothing to sort.');
    const target = facts.labels.find((l) => l.id === labelId);
    if (!target) {
      return {
        ok: false,
        reason: 'invalid',
        message: 'Pick one of the account’s labels of this resource’s type.',
      };
    }
    const revision = this.deps.store.accountSorting.revisionOf(accountId);
    const sorting = this.deps.store.accountSorting.sortingOf(accountId);
    const draft = draftOf(sorting, revision);
    const rule = {
      label: target.name,
      operator: 'or' as const,
      conditions: [exactConditionOf({ ref: facts.resource.ref, name: facts.resource.name })],
    };
    return this.deps.sorting.prepare(actor, accountId, { ...draft, rules: [rule, ...draft.rules] });
  }

  /**
   * Each of `accountIds` that lists `ref` now, in their order, and where the resource is on it
   * (a "reach this resource" opened by a user of those accounts); empty when none does. `ref` is
   * the value the agent gave: a resource's ref, else the name one resource of the account alone
   * bears (a name two share names none, as the plugins decline it). An instance's own resource
   * is listed by none.
   */
  async findOnAccounts(
    accountIds: readonly string[],
    ref: string,
  ): Promise<{ readonly account: AccountRecord; readonly facts: SortFacts }[]> {
    const listing: { readonly account: AccountRecord; readonly facts: SortFacts }[] = [];
    for (const accountId of accountIds) {
      const live = (await this.deps.store.accounts.listResources(accountId)).filter(
        (r) => r.staleSince === null,
      );
      const byName = live.filter((r) => r.displayName === ref);
      const found =
        live.find((r) => r.ref === ref) ?? (byName.length === 1 ? byName[0] : undefined);
      const facts = found ? await this.sortFacts(accountId, found.id) : null;
      const account = facts ? await this.deps.store.accounts.getById(accountId) : null;
      if (facts && account) listing.push({ account, facts });
    }
    return listing;
  }

  private async resourceOf(accountId: string, resourceId: string) {
    const account = await this.deps.store.accounts.getById(accountId);
    if (!account) return null;
    const discovered = await this.deps.store.accounts.listResources(accountId);
    const resource = discovered.find((r) => r.id === resourceId && r.staleSince === null);
    if (!resource || isSelfResource(this.deps.selfResources, account.service, resource.ref)) {
      return null;
    }
    return {
      account,
      resource,
      discovered,
      sorting: this.deps.store.accountSorting.sortingOf(accountId),
    };
  }

  /** The action's row at the default trust level: its limit, ask and rate. */
  private defaultLine(account: AccountRecord, riskId: RiskId): { quota: number; gate: RightGate } {
    const catalog = sortingCatalogOf(this.deps.registry, account);
    const risk = catalog.risks.find((r) => r.risk_id === riskId);
    const line = risk ? defaultLineOf(catalog, {}, risk) : null;
    if (!line) return { quota: 1, gate: 'approval' };
    return {
      quota: line.quota,
      gate: line.gate === 'auto' ? 'auto' : 'approval',
    };
  }
}

/** The account's sorting as a draft that changes nothing: its own labels, rules, rights. */
function draftOf(sorting: AccountSorting, revision: string): SortingDraft {
  const names = labelNames(sorting);
  return {
    revision,
    labels: sorting.labels
      .filter((l) => l.builtin === null)
      .map((l) => ({ id: l.id, name: l.name, level: l.level })),
    rules: sorting.rules.map((rule) => ({
      label: rule.labelId === null ? null : (names.get(rule.labelId) ?? null),
      ...(rule.labelId === null ? { level: rule.level } : {}),
      operator: rule.operator,
      conditions: rule.conditions,
    })),
    rights: namedRights(sorting),
  };
}

function nameOf(label: Pick<SortingLabelRecord, 'builtin' | 'name'>): string {
  return label.builtin === 'root' ? ROOT_NAME : label.name;
}

/** Why a right cannot be saved as given; `null` when it can (spec §3.2: always a number). */
function rightProblem(right: GrantedRight): string | null {
  if (!Number.isInteger(right.quota) || right.quota < 1) {
    return 'The limit is a whole number of calls, 1 or more.';
  }
  if (!(RIGHT_PERIODS as readonly number[]).includes(right.periodSeconds)) {
    return 'The period is an hour, a day, a week or 30 days.';
  }
  if (right.gate !== 'auto' && right.gate !== 'approval') {
    return 'The ask is “runs freely” or “asks first”.';
  }
  return null;
}

function gone(message: string): SortingRequestProblem {
  return { ok: false, reason: 'gone', message };
}
