/**
 * The reads every act on a mission shares: the issuance context and the catalogs, who
 * owns or may read a mission, its state at this instant, the accounts, labels and resources
 * it reaches, and its bootstrap kit. The mission service and its use-case modules
 * (`mission-issuance.ts`, `mission-tokens.ts`, `mission-closing.ts`, `mission-reads.ts`,
 * `mission-edits.ts`) read them here; this module imports none of them.
 */
import { readsLabelsOnPath, topRefOf } from '@vaubaan/plugin-sdk';
import { hasQualifiedEntries } from '@vaubaan/policy-engine';
import type { MacroAction, RiskCatalog } from '@vaubaan/shared';

import type { Subject, InspectedMission, LostPart } from '../authority';
import {
  budgetMissionOf,
  isStale,
  missionUsageReader,
  policyEntryOf,
  type MissionState,
  type MissionLogService,
} from '../budget';
import { isSelfResource } from '../config';
import { accountSummaryOf, lastDiscoveryAt } from '../accounts/mapping';
import { resourcesByLabel } from '../accounts/label-placement';
import { membershipOf, type Membership } from '../store/membership';
import type { SortingLabelRecord } from '../store/repositories/account-sorting';
import type {
  AccountRecord,
  AccountResourceRecord,
  MissionRecord,
  UserRecord,
} from '../store/types';
import {
  buildBootstrapKit,
  type BootstrapKit,
  type KitGitRemote,
  type KitPolicyLine,
} from './bootstrap-kit';
import { gitRemoteBase } from '../git/paths';
import { catalogOfAccount } from '../../lib/authority/catalog-authority';
import { enumerateCatalog } from '../../lib/missions/catalog-view';
import { levelOfLabel, levelScopeOf, rootWordOf } from '../accounts/level-scope';
import { actionLinesOf, type ActionRight } from '../../lib/labels/rights';
import { macroActionsOf } from '../../lib/missions/macro-actions';
import { resourceNounOf } from '../../lib/services/resource-noun';
import type {
  CatalogRisk,
  IssuanceAccount,
  IssuanceLabel,
  IssuanceResource,
  LabelActionLine,
  LabelRight,
} from '../../lib/missions/model';
import type {
  MissionServiceDeps,
  LimitReachedResult,
  MissionAccess,
  MissionDetailAccount,
  MissionDetailLabel,
} from './mission-views';

function toIssuanceResource(r: AccountResourceRecord, self: boolean): IssuanceResource {
  return {
    id: r.id,
    ref: r.ref,
    display_name: r.displayName,
    env: r.serviceLabel,
    labels: r.labels,
    hidden: r.hidden,
    stale: isStale(r),
    self,
  };
}

/** How a person reads a label of the account's rules: root by its plugin's word (`rootWordOf`). */
export function sortingLabelWord(
  label: Pick<SortingLabelRecord, 'name' | 'builtin'>,
  rootWord: string,
): string {
  return label.builtin === null ? label.name : rootWord;
}

export class MissionLookups {
  /**
   * Catalog rows per catalog. Keyed by the catalog itself, never by service id: activating
   * another version swaps the registered plugin without a restart (`PluginRegistry.replace`),
   * and the rows of the version it replaced must not outlive it.
   */
  private readonly catalogRows = new WeakMap<RiskCatalog, readonly CatalogRisk[]>();
  /** Macro-actions per catalog, "Anything else" included; keyed like `catalogRows`. */
  private readonly catalogActions = new WeakMap<RiskCatalog, readonly MacroAction[]>();

  private readonly budget: Pick<MissionLogService, 'stateOf'>;

  constructor(private readonly deps: MissionServiceDeps) {
    this.budget = deps.budget ?? missionUsageReader(deps.store.missionLogs);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Issuance context and catalogs
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * The accounts the user may build a mission from: every non-revoked account they own or
   * that is shared with them, with its labels (root included), what the rules put in each now
   * and each label's rights.
   */
  async issuanceContext(user: Subject): Promise<IssuanceAccount[]> {
    const candidates = await this.deps.authority.accountsOf(user);
    const context: IssuanceAccount[] = [];
    for (const account of candidates) {
      if (account.status === 'revoked') continue;
      const built = await this.issuanceAccount(user, account);
      if (built) context.push(built);
    }
    return context;
  }

  async issuanceAccount(user: Subject, account: AccountRecord): Promise<IssuanceAccount | null> {
    const registered = this.deps.registry.get(account.service);
    if (!registered) return null;
    const authority = await this.deps.authority.authorityOf(user, account);
    if (authority.basis === 'none') return null;
    const { plugin } = registered;
    const resources = await this.deps.store.accounts.listResources(account.id);
    return {
      ...accountSummaryOf(account),
      service_label: plugin.displayName,
      resource_noun: resourceNounOf(plugin),
      label_on_call: readsLabelsOnPath(plugin.paths),
      basis: authority.basis,
      labels: this.issuanceLabelsOf(account, resources),
      resources: resources.map((r) => toIssuanceResource(r, this.isSelf(account.service, r))),
      risks: this.risksOf(account.service, account.id),
    };
  }

  /** The labels of an account a mission may pick, in order, with their resources and rights. */
  private issuanceLabelsOf(
    account: AccountRecord,
    resources: readonly AccountResourceRecord[],
  ): IssuanceLabel[] {
    const sorting = this.deps.store.accountSorting.sortingOf(account.id);
    const paths = this.deps.registry.get(account.service)?.plugin.paths ?? null;
    const isSelf = (r: AccountResourceRecord) => this.isSelf(account.service, r);
    const placed = resourcesByLabel(paths, sorting, resources, isSelf);
    // Every label, root included: a mission picks it like the others.
    const rootWord = rootWordOf(this.deps.registry.get(account.service)?.plugin);
    return sorting.labels.map((label) => ({
      id: label.id,
      name: label.name,
      word: sortingLabelWord(label, rootWord),
      builtin: label.builtin,
      offers_nothing: this.levelScopeOfLabel(account, label)?.size === 0,
      resources: (placed.get(label.id) ?? []).map((r) => toIssuanceResource(r, false)),
      ...this.withActions(
        account,
        sorting.rights
          .filter((right) => right.labelId === label.id)
          .map((right): LabelRight => ({
            risk_id: right.riskId,
            gate: right.gate,
            quota: right.quota,
            period_seconds: right.periodSeconds,
            rate_limit: { max: right.rateLimit, window_seconds: right.rateWindowSeconds },
          })),
        label,
      ),
    }));
  }

  /**
   * A label's rights and the same rights read per macro-action (`actionLinesOf`, spec §4.2):
   * the trust level its owners gave each action, or none when set by hand.
   */
  private withActions<R extends ActionRight>(
    account: AccountRecord,
    all: readonly R[],
    label: Pick<SortingLabelRecord, 'builtin' | 'level'>,
  ): { readonly rights: readonly R[]; readonly actions: readonly LabelActionLine[] } {
    // A label shows only what its level decides (`levelScopeOf`): a right on another is never
    // consulted.
    const scope = this.levelScopeOfLabel(account, label);
    const rights = scope === null ? all : all.filter((r) => scope.has(r.risk_id));
    const catalog = {
      risks: this.risksOf(account.service, account.id),
      macro_actions: this.macroActionsOf(account.service, account.id),
      // As the rules page writes them: every environment's line.
      label_on_call: true,
    };
    return { rights, actions: actionLinesOf(catalog, rights) };
  }

  /** The explicit permissions a label can decide on this account (its level's); `null`: all. */
  private levelScopeOfLabel(
    account: AccountRecord,
    label: Pick<SortingLabelRecord, 'builtin' | 'level'>,
  ): ReadonlySet<string> | null {
    const registered = this.deps.registry.get(account.service);
    if (!registered) return null;
    const { plugin } = registered;
    const level = levelOfLabel(plugin.paths, label);
    const scope = levelScopeOf(plugin, this.risksOf(account.service, account.id));
    const ids =
      level !== null
        ? (scope[level] ?? [])
        : plugin.paths.grant.flatMap((grantLevel) => scope[grantLevel] ?? []);
    return new Set(ids);
  }

  /**
   * The catalog of a service whose entries some level's labels qualify (Gmail's
   * correspondents), as one account reads it; `null` for any other catalog, which reads
   * the same on every account.
   */
  private accountCatalog(service: string, accountId: string | undefined): RiskCatalog | null {
    const registered = this.deps.registry.get(service);
    if (!registered || accountId === undefined) return null;
    if (!hasQualifiedEntries(registered.plugin.catalog)) return null;
    return catalogOfAccount(registered.plugin.catalog, this.deps.store.labels.labelsOf(accountId));
  }

  /** The macro-actions of a service; with an account, per label of a level that qualifies risks. */
  macroActionsOf(service: string, accountId?: string): readonly MacroAction[] {
    const ofAccount = this.accountCatalog(service, accountId);
    if (ofAccount) return macroActionsOf(ofAccount);
    const catalog = this.deps.registry.get(service)?.plugin.catalog;
    if (!catalog) return [];
    const cached = this.catalogActions.get(catalog);
    if (cached) return cached;
    const actions = macroActionsOf(catalog);
    this.catalogActions.set(catalog, actions);
    return actions;
  }

  /** The explicit ids of a service; with an account, per label of a level that qualifies risks. */
  risksOf(service: string, accountId?: string): readonly CatalogRisk[] {
    const ofAccount = this.accountCatalog(service, accountId);
    if (ofAccount) return enumerateCatalog(ofAccount);
    const catalog = this.deps.registry.get(service)?.plugin.catalog;
    if (!catalog) return [];
    const cached = this.catalogRows.get(catalog);
    if (cached) return cached;
    const rows = enumerateCatalog(catalog);
    this.catalogRows.set(catalog, rows);
    return rows;
  }

  /** True when the resource is one of this instance's own (`selfResources`). */
  isSelf(service: string, resource: Pick<AccountResourceRecord, 'ref'>): boolean {
    return isSelfResource(this.deps.selfResources, service, resource.ref);
  }

  /** The refusal of one more active mission, or `null` while one more fits. */
  async activeMissionCeiling(): Promise<LimitReachedResult | null> {
    const reached = await this.deps.ceilings?.refusal('active-missions');
    if (!reached) return null;
    this.deps.logger.warn('mission refused at the ceiling of active missions', {
      count: reached.count,
      ceiling: reached.limit,
    });
    return { ok: false, reason: 'limit-reached', message: reached.message, limit: reached };
  }

  // ───────────────────────────────────────────────────────────────────────────
  // State and periods
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * The state to report when the store refused a token insert because the mission
   * stopped serving between the check and the write: what it reads now, `revoked`
   * if it somehow reads active again (the refusal itself is the fact).
   */
  async stateAfterRefusal(missionId: string): Promise<Exclude<MissionState['kind'], 'active'>> {
    const mission = await this.deps.store.missions.getById(missionId);
    if (!mission) return 'revoked';
    const state = await this.stateOf((await this.deps.grounds.inspect(mission)).mission);
    return state.kind === 'active' ? 'revoked' : state.kind;
  }

  /** The mission's state at this instant (the budget's single derivation). */
  stateOf(mission: MissionRecord): Promise<MissionState> {
    return this.budget.stateOf(budgetMissionOf(mission), this.deps.clock.now());
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Who may read or change a mission
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Who may READ a mission, and as what: its creator, or a current member who
   * is an active user. One answer (`null`) for "does not exist", "not yours"
   * and "no longer shared with you". Every mutation of the mission itself goes
   * through `ownMission` instead, which knows the creator only.
   */
  async access(user: Subject, missionId: string): Promise<MissionAccess | null> {
    const mission = await this.deps.store.missions.getById(missionId);
    if (!mission) return null;
    const membership = await this.membershipOf(mission, user.id);
    if (membership !== 'creator' && membership !== 'member') return null;
    return { ...(await this.deps.grounds.inspect(mission)), role: membership };
  }

  /**
   * What `userId` is to the mission right now (`membershipOf`, the store's one
   * statement of the rule). The creator costs no read; anyone else costs their
   * user row (unless the caller already holds it) and their member row.
   */
  async membershipOf(
    mission: MissionRecord,
    userId: string,
    known?: UserRecord | null,
  ): Promise<Membership> {
    if (mission.creatorUserId === userId) return membershipOf(mission, userId, null, null);
    const user = known === undefined ? await this.deps.store.users.getById(userId) : known;
    const row = await this.deps.store.missions.getMember(mission.id, userId);
    return membershipOf(mission, userId, user, row);
  }

  /**
   * One answer for "does not exist" and "not yours". The mission is returned as
   * it stands now: `orphaned` when the creator's authority is missing.
   */
  async ownMission(user: Subject, missionId: string): Promise<MissionRecord | null> {
    return (await this.ownInspected(user, missionId))?.mission ?? null;
  }

  async ownInspected(user: Subject, missionId: string): Promise<InspectedMission | null> {
    const mission = await this.deps.store.missions.getById(missionId);
    if (!mission || mission.creatorUserId !== user.id) return null;
    return this.deps.grounds.inspect(mission);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // What a mission reaches, and its kit
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * The accounts of a mission with the labels it picks there, what the account's rules put
   * in each now (`resourcesByLabel`, the rule of `loadMissionContext`: never a resource
   * discovery no longer returns nor one of the instance's own) and each label's rights, read
   * now. `state` gives each right what is left of it; absent, nothing is (`remaining: null`).
   */
  async detailAccounts(
    mission: MissionRecord,
    lost: readonly LostPart[] = [],
    state?: MissionState,
  ): Promise<MissionDetailAccount[]> {
    const details: MissionDetailAccount[] = [];
    for (const c of mission.accounts) {
      const account = await this.deps.store.accounts.getById(c.accountId);
      if (!account) continue;
      const discovered = await this.deps.store.accounts.listResources(c.accountId);
      const sorting = this.deps.store.accountSorting.sortingOf(c.accountId);
      const placed = resourcesByLabel(
        this.deps.registry.get(account.service)?.plugin.paths ?? null,
        sorting,
        discovered,
        (r) => this.isSelf(account.service, r),
      );
      const rows = new Map(this.risksOf(account.service, account.id).map((r) => [r.risk_id, r]));
      const picked = new Set(c.labelIds);
      const labels = sorting.labels
        .filter((label) => picked.has(label.id))
        .map((label): MissionDetailLabel => ({
          id: label.id,
          name: label.name,
          word: sortingLabelWord(
            label,
            rootWordOf(this.deps.registry.get(account.service)?.plugin),
          ),
          builtin: label.builtin,
          resources: (placed.get(label.id) ?? []).map((r) => toIssuanceResource(r, false)),
          ...this.withActions(
            account,
            mission.lines
              .filter((line) => line.holdingId === label.id)
              .map((line) => {
                const entry = policyEntryOf(line);
                const key = `${line.holdingId}::${line.riskId}` as const;
                const active = state?.kind === 'active' ? state : null;
                return {
                  ...entry,
                  label: rows.get(line.riskId)?.label ?? line.riskId,
                  env: rows.get(line.riskId)?.env ?? null,
                  row: rows.get(line.riskId)?.row ?? null,
                  remaining: active ? (active.remaining[key] ?? entry.quota) : null,
                  resets_at: active ? (active.periods.get(key)?.end ?? null) : null,
                };
              }),
            label,
          ),
        }));
      details.push({
        ...accountSummaryOf(account),
        service_label:
          this.deps.registry.get(account.service)?.plugin.displayName ?? account.service,
        resource_noun: resourceNounOf(this.deps.registry.get(account.service)?.plugin ?? null),
        resources: labels.flatMap((l) => l.resources),
        labels,
        last_checked_at: lastDiscoveryAt(account),
        lost: lost.find((part) => part.accountId === c.accountId)?.cause ?? null,
      });
    }
    return details;
  }

  catalogRowsOf(
    accounts: readonly Pick<MissionDetailAccount, 'service' | 'id'>[],
  ): Map<string, CatalogRisk> {
    return new Map(
      accounts.flatMap((c) => this.risksOf(c.service, c.id).map((r) => [r.risk_id, r] as const)),
    );
  }

  /**
   * The bootstrap kit of the mission around one token: its secret (shown once, to the
   * holder who just generated it) or its masked prefix. The same kit for every holder but
   * for that token: same labels, same rights, same counters (spec §0 "Mission member").
   */
  async kitOf(
    mission: MissionRecord,
    token: { secret: string } | { prefix: string },
    known?: readonly MissionDetailAccount[],
  ): Promise<BootstrapKit> {
    // An account that no longer serves the mission is not handed to its agents.
    const accounts = (
      known ?? (await this.detailAccounts(mission, (await this.deps.grounds.inspect(mission)).lost))
    ).filter((account) => account.lost === null);
    const policy: KitPolicyLine[] = accounts.flatMap((c) =>
      c.labels.flatMap((label) =>
        label.rights.map((right) => ({
          holding_id: right.holding_id,
          risk_id: right.risk_id,
          quota: right.quota,
          rate_limit: right.rate_limit,
          gate: right.gate,
          ...(right.period_seconds !== undefined ? { period_seconds: right.period_seconds } : {}),
          label: right.label,
          ...(c.labels.length > 1 ? { holding: label.word } : {}),
        })),
      ),
    );
    return buildBootstrapKit({
      instanceUrl: this.deps.publicUrl.href,
      mission: { id: mission.id, name: mission.name, expires_at: mission.expiresAt },
      accounts: accounts.map((c) => {
        const [only] = c.labels;
        return {
          service_label: c.service_label,
          display_name: c.display_name,
          resources: c.resources.map((r) => ({ ref: r.ref, env: r.env })),
          holds: c.labels.length === 1 && only ? only.word : null,
          ...(c.labels.length === 1 && only?.builtin === 'root' ? { holds_root: true } : {}),
          ...(c.labels.length > 1
            ? {
                holdings: c.labels.map((label) => ({
                  label: label.word,
                  resources: label.resources.map((r) => ({ ref: r.ref, env: r.env })),
                  holds: label.word,
                  ...(label.builtin === 'root' ? { root: true } : {}),
                })),
              }
            : {}),
        };
      }),
      policy,
      token,
      git: this.gitRemotesOf(accounts),
    });
  }

  /** The git remotes of the kit: per service whose plugin declares one, the mission's repositories there. */
  private gitRemotesOf(accounts: readonly MissionDetailAccount[]): readonly KitGitRemote[] {
    const services = [...new Set(accounts.map((c) => c.service))];
    return services.flatMap((serviceId) => {
      const remote = this.deps.registry.gitRemoteOf(serviceId)?.plugin.gitRemote;
      if (!remote) return [];
      const repositories = accounts
        .filter((c) => c.service === serviceId)
        // A branch `acme/web:main` is in the repository `acme/web`: one remote per repository.
        .flatMap((c) => c.resources.map((r) => topRefOf(r.ref)));
      if (repositories.length === 0) return [];
      return [
        {
          base: gitRemoteBase(this.deps.publicUrl, serviceId),
          insteadOf: remote.insteadOf ?? null,
          repositories: [...new Set(repositories)],
        },
      ];
    });
  }
}
