/**
 * An account's labels, ordered rules and rights as its owners read, preview and write them
 * (risk model §4.7, "A label edited in place"; spec §4.2, the account screen; intent "Sort
 * what my account holds into labels"; ADR each-label-carries-its-rights-a-mission-picks-labels).
 *
 * Only an owner of the account may: its owner, a member of its owning group, or a co-owner
 * through an active share (`AccountValidators.isOwner`, the predicate that names validators);
 * anyone else reads "not found", as if the account did not exist.
 *
 *   view     the sorting now: each rule with what it catches, each label with its resources
 *            and the missions picking it, the resources with the rule that caught them, the
 *            count in no label, the fields a condition may test, and the revision;
 *   preview  an edit against the sorting now: the resources moving in and out of each label,
 *            the missions that reaches, the labels it would delete and who picks them;
 *   save     the edit, on the revision previewed: another owner's save in between refuses it
 *            ("preview again"), a label left out that missions pick needs `confirm`; a label
 *            given with its id keeps it, renamed or not, so its missions keep it. Audited.
 *
 *   openLabel  one label opened at a trust level, every macro-action, the rest as it is: the
 *            one-line offer of the platform mission's form when "account" allows nothing yet;
 *            the same save, so the same owner check and the same audit.
 *
 * Rights left out of an edit are kept, following their label through a rename.
 */
import {
  readsLabelsOnPath,
  ruleFieldNames,
  serviceIconOf,
  type PathsDeclaration,
  type PluginRegistry,
  type ServiceIcon,
} from '@vaubaan/plugin-sdk';

import { hasQualifiedEntries } from '@vaubaan/policy-engine';

import { catalogOfAccount } from '../../lib/authority/catalog-authority';
import { enumerateCatalog } from '../../lib/missions/catalog-view';
import { macroActionsOf } from '../../lib/missions/macro-actions';
import { suggestedName } from '../../lib/labels/catch-all-name';
import { resourceNounOf } from '../../lib/services/resource-noun';
import { openedAt, type SortingCatalogView } from '../../lib/labels/rights';
import type { TrustLevel } from '../../lib/missions/macro-actions';

export type { SortingCatalogView };

import {
  newLabelKey,
  sortingPreview,
  type PreviewResource,
  type PreviewRules,
  type RulePreview,
} from '../../lib/labels/sorting-preview';
import type { RuleCondition, RuleFuture, RuleOperator } from '../../lib/labels/sorting';
import { isSelfResource, type SelfResource } from '../config';
import type { Store } from '../store';
import {
  LabelHeldError,
  LabelWriteError,
  SortingStaleError,
  UnknownRiskIdError,
  type LabelHolder,
} from '../store/errors';
import type {
  AccountSorting,
  LabelRightRecord,
  SortingInput,
} from '../store/repositories/account-sorting';
import type { AccountRecord } from '../store/types';
import type { Actor } from './service';
import type { AuditWriter } from '@vaubaan/gateway-core';
import { levelOfLabel, levelScopeOf, rootWordOf } from './level-scope';
import { toIso, type Clock } from '../store/clock';
import { fieldsOfResource, singleResourceOf } from './label-placement';
import { heldResourceIds, releasedByHand } from './resource-holds';
import type { HoldState } from '../store/repositories/resource-holds';

export interface SortingServiceDeps {
  readonly store: Pick<Store, 'accounts' | 'accountSorting' | 'labels' | 'resourceHolds'>;
  readonly registry: PluginRegistry;
  /** The account when the actor is one of its owners (`AccountValidators.isOwner`), else `null`. */
  readonly owned: (actor: Actor, accountId: string) => Promise<AccountRecord | null>;
  /** Whether the person answers the account's requests (a held resource's yes or no). */
  readonly answers: (actor: Actor, account: AccountRecord) => Promise<boolean>;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  /** The instance's own resources: in no label, never moved by an edit. */
  readonly selfResources: readonly SelfResource[];
}

/** A label as an edit writes it: with its id when it exists. */
export interface SortingDraftLabel {
  readonly id?: string;
  readonly name: string;
  /** Its level, on a plugin granting two (`SortingView.account.levels`); else absent. */
  readonly level?: string | null;
}

export interface SortingDraftRule {
  /** A label's name (`*root` for the built-in one); `null`: no label. */
  readonly label: string | null;
  readonly operator: RuleOperator;
  readonly future: RuleFuture;
  readonly conditions: readonly RuleCondition[];
}

export type SortingDraftRight = Omit<LabelRightRecord, 'labelId'> & { readonly label: string };

/** An owner's edit of the account's sorting. */
export interface SortingDraft {
  /** The revision the edit was previewed on (`SortingView.revision`). */
  readonly revision: string;
  readonly labels: readonly SortingDraftLabel[];
  readonly rules: readonly SortingDraftRule[];
  /** Absent: every right is kept, following its label through a rename. */
  readonly rights?: readonly SortingDraftRight[];
  /** The owner saw the missions picking the labels the edit deletes. */
  readonly confirm?: boolean;
}

export interface MissionRef {
  readonly id: string;
  readonly name: string;
}

export interface SortingLabelView {
  readonly id: string;
  readonly name: string;
  readonly builtin: 'root' | null;
  /** The level it holds (`levelOfLabel`): `root`, a grant level; `null`: two, none set. */
  readonly level: string | null;
  readonly resources: number;
  readonly missions: readonly MissionRef[];
  /**
   * A name made from what it holds, for a catch-all label the migration named and that holds
   * rights (`suggestedName`); `null`: none. Shown only: an owner's save renames it.
   */
  readonly suggested_name: string | null;
}

export interface SortingRuleView extends SortingDraftRule, RulePreview {}

export interface SortingResourceView {
  readonly ref: string;
  readonly name: string;
  /** The label's name, `null`: no label. */
  readonly label: string | null;
  /** The position of the rule that caught it, from 1; `null`: none. */
  readonly rule: number | null;
  /** The hold that keeps it in no label (risk model §4.7 "Future resources"); `null`: none. */
  readonly held: {
    readonly state: HoldState;
    readonly rule: string;
    /** The label the rule would have put it in. */
    readonly label: string;
  } | null;
}

/** A field a rule's condition may test, in the service's word. */
export interface SortingFieldView {
  readonly name: string;
  /** How a person reads it: `path` for a name, `branch type`, `mode`. */
  readonly word: string;
  /** Every value it takes, offered as a list; `null`: free text (a glob). */
  readonly values: readonly string[] | null;
}

export interface SortingView {
  readonly account_id: string;
  /** What the page's header reads of the account, for every owner (a share co-owner too). */
  readonly account: {
    readonly display_name: string;
    /** The plugin's id. */
    readonly service: string;
    /** How the built-in label root reads on this service (`paths.root.word`): "account", "team". */
    readonly root_word: string;
    /**
     * The grant levels an owner's label may hold, in the service's word, when the plugin grants
     * two (Brevo's domains and lists); empty otherwise: every label holds the one level.
     */
    readonly levels: readonly { readonly name: string; readonly word: string }[];
    readonly service_label: string;
    readonly service_icon: ServiceIcon | null;
    readonly resource_noun: { readonly one: string; readonly other: string };
  };
  readonly revision: string;
  readonly labels: readonly SortingLabelView[];
  readonly rules: readonly SortingRuleView[];
  readonly resources: readonly SortingResourceView[];
  readonly no_label: number;
  /** The fields a condition may test, the name field first. */
  readonly fields: readonly SortingFieldView[];
  readonly rights: readonly SortingDraftRight[];
  /** What a label's rights are written from: the account's catalog, as a mission reads it. */
  readonly catalog: SortingCatalogView;
  /** The plugin's common ways to sort the account (`paths.presets`): rules and labels only. */
  readonly presets: readonly SortingPresetView[];
  /** The account holds one resource its plugin declares single (`singleResourceOf`): a call
   *  naming nothing goes to that resource's label. */
  readonly single_resource: boolean;
  /** The viewer answers the account's requests: the held resources' yes or no is theirs. */
  readonly may_answer_held: boolean;
}

/** A preset as the page offers it: its rules as an edit writes them, label names created. */
export interface SortingPresetView {
  readonly id: string;
  readonly title: string;
  readonly why: string;
  readonly rules: readonly SortingDraftRule[];
}

export interface SortingMove {
  readonly ref: string;
  readonly name: string;
  readonly from: string | null;
  readonly to: string | null;
}

export interface SortingPreviewView {
  readonly revision: string;
  readonly moves: readonly SortingMove[];
  readonly rules: readonly RulePreview[];
  readonly no_label: number;
  /** The missions picking a label a resource moves into or out of. */
  readonly missions: readonly MissionRef[];
  /** The labels the edit deletes, each with the missions picking it. */
  readonly deleting: readonly { readonly name: string; readonly missions: readonly MissionRef[] }[];
}

export type SortingRefusal =
  | { readonly ok: false; readonly reason: 'not-found' }
  | { readonly ok: false; readonly reason: 'stale'; readonly message: string }
  | { readonly ok: false; readonly reason: 'invalid'; readonly message: string }
  | { readonly ok: false; readonly reason: 'already-open'; readonly message: string }
  | {
      readonly ok: false;
      readonly reason: 'held';
      readonly message: string;
      readonly labels: readonly string[];
      readonly missions: readonly LabelHolder[];
    };

export type SortingResult<T> = { readonly ok: true; readonly value: T } | SortingRefusal;

const STALE = "Another owner changed this account's labels since this preview: preview again.";

class DraftError extends Error {}

export class AccountSortingService {
  constructor(private readonly deps: SortingServiceDeps) {}

  async view(actor: Actor, accountId: string): Promise<SortingResult<SortingView>> {
    const account = await this.deps.owned(actor, accountId);
    if (!account) return { ok: false, reason: 'not-found' };
    const sorting = this.deps.store.accountSorting.sortingOf(account.id);
    const resources = await this.resourcesOf(account, sorting);
    const rules = sorting.rules.map((r) => ({
      labelId: r.labelId,
      operator: r.operator,
      future: r.future,
      conditions: r.conditions,
    }));
    const preview = sortingPreview(rules, rules, resources);
    const nameOf = labelNames(sorting);
    const listed = await this.deps.store.accounts.listResources(account.id);
    const refOf = new Map(listed.map((r) => [r.id, r.ref]));
    const holdOfRef = new Map(sorting.holds.map((h) => [refOf.get(h.resourceId) ?? '', h]));
    const pickers = this.missionsByLabel(sorting.labels.map((l) => l.id));
    const paths = this.pathsOf(account);
    const registered = this.deps.registry.get(account.service);
    const noun = resourceNounOf(registered?.plugin ?? null);
    const single =
      singleResourceOf(paths, await this.deps.store.accounts.listResources(account.id), (r) =>
        isSelfResource(this.deps.selfResources, account.service, r.ref),
      ) !== null;
    return {
      ok: true,
      value: {
        account_id: account.id,
        account: {
          display_name: account.displayName,
          service: account.service,
          service_label: registered?.plugin.displayName ?? account.service,
          service_icon: registered ? serviceIconOf(registered.plugin) : null,
          resource_noun: noun,
          root_word: rootWordOf(registered?.plugin),
          levels: grantLevelsOf(paths),
        },
        revision: this.deps.store.accountSorting.revisionOf(account.id),
        labels: sorting.labels.map((label) => ({
          id: label.id,
          name: label.name,
          builtin: label.builtin,
          level: paths === null ? null : levelOfLabel(paths, label),
          resources: preview.placements.filter((p) => p.after === label.id).length,
          missions: pickers.get(label.id) ?? [],
          suggested_name:
            label.builtin === null
              ? suggestedName({
                  name: label.name,
                  hasRights: sorting.rights.some((r) => r.labelId === label.id),
                  resources: preview.placements
                    .filter((p) => p.after === label.id)
                    .map((p) => p.name),
                  accountName: account.displayName,
                  resourcesWord: noun.other,
                  taken: sorting.labels.filter((l) => l.id !== label.id).map((l) => l.name),
                })
              : null,
        })),
        rules: sorting.rules.map((rule, index) => ({
          label: rule.labelId === null ? null : (nameOf.get(rule.labelId) ?? null),
          operator: rule.operator,
          future: rule.future,
          conditions: rule.conditions,
          ...(preview.rules[index] ?? { catches: 0, shadowed: false }),
        })),
        resources: preview.placements.map((p) => {
          const hold = holdOfRef.get(p.ref);
          return {
            ref: p.ref,
            name: p.name,
            label: p.after === null ? null : (nameOf.get(p.after) ?? null),
            rule: p.afterRule === -1 ? null : p.afterRule + 1,
            held: hold
              ? {
                  state: hold.state,
                  rule: hold.ruleSentence,
                  label: nameOf.get(hold.labelId) ?? '',
                }
              : null,
          };
        }),
        no_label: preview.noLabel,
        fields: fieldsOf(paths),
        rights: namedRights(sorting),
        catalog: this.catalogOf(account),
        presets: presetsOf(paths),
        single_resource: single,
        may_answer_held: await this.deps.answers(actor, account),
      },
    };
  }

  /**
   * The label `label` (its stored name: `*root` for the built-in one) opened at `level` on
   * every macro-action of the account's catalog, labels and rules as they are, the other
   * labels' rights kept. Only a label with no right yet: one with lines of an owner's is
   * refused, nothing written. The revision is read with the sorting, in the same synchronous
   * span as the write, and the store's transaction refuses it if another owner saved since.
   * Audited as any edit of the sorting, the label and level named.
   */
  async openLabel(
    actor: Actor,
    accountId: string,
    label: string,
    level: TrustLevel,
  ): Promise<SortingResult<SortingView>> {
    const account = await this.deps.owned(actor, accountId);
    if (!account) return { ok: false, reason: 'not-found' };
    const revision = this.deps.store.accountSorting.revisionOf(account.id);
    const sorting = this.deps.store.accountSorting.sortingOf(account.id);
    const target = sorting.labels.find((l) => l.name === label);
    if (!target) {
      return { ok: false, reason: 'invalid', message: `the account has no label "${label}"` };
    }
    if (sorting.rights.some((r) => r.labelId === target.id)) {
      return {
        ok: false,
        reason: 'already-open',
        message: `The label ${label} already has rights: change them on the account's rules page.`,
      };
    }
    const nameOf = labelNames(sorting);
    const rights = openedAt(namedRights(sorting), this.catalogOf(account), label, level);
    return this.write(
      actor,
      account,
      {
        revision,
        labels: sorting.labels
          .filter((l) => l.builtin === null)
          .map((l) => ({ id: l.id, name: l.name })),
        rules: sorting.rules.map((rule) => ({
          label: rule.labelId === null ? null : (nameOf.get(rule.labelId) ?? null),
          operator: rule.operator,
          future: rule.future,
          conditions: rule.conditions,
        })),
        rights,
      },
      { label, level },
    );
  }

  /**
   * The missions a written edit reaches from their next call: those picking a label whose
   * resources moved in or out, whose rights changed, or which was deleted (risk model §4.7: the
   * audit holds before and after and the missions it reached).
   */
  private async missionsReached(
    account: AccountRecord,
    before: AccountSorting,
    after: AccountSorting,
    pickersBefore: ReadonlyMap<string, readonly MissionRef[]>,
  ): Promise<MissionRef[]> {
    const rulesOf = (s: AccountSorting) =>
      s.rules.map((r) => ({
        labelId: r.labelId,
        operator: r.operator,
        future: r.future,
        conditions: r.conditions,
      }));
    // Held as before the save: a hand placement this save made shows as a move into its label.
    const moved = sortingPreview(
      rulesOf(before),
      rulesOf(after),
      await this.resourcesOf(account, before),
    );
    const rightsOf = (s: AccountSorting, labelId: string) =>
      JSON.stringify(
        s.rights
          .filter((r) => r.labelId === labelId)
          .map(({ labelId: _id, ...right }) => right)
          .sort((a, b) => a.riskId.localeCompare(b.riskId)),
      );
    const keptIds = new Set(after.labels.map((l) => l.id));
    const labels = new Set<string>(moved.touched);
    for (const label of before.labels) {
      if (!keptIds.has(label.id) || rightsOf(before, label.id) !== rightsOf(after, label.id)) {
        labels.add(label.id);
      }
    }
    const reached = new Map<string, MissionRef>();
    for (const id of labels) for (const m of pickersBefore.get(id) ?? []) reached.set(m.id, m);
    return [...reached.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The account's catalog as the rights editor reads it; empty when its plugin is not loaded. */
  private catalogOf(account: AccountRecord): SortingCatalogView {
    const plugin = this.deps.registry.get(account.service)?.plugin;
    if (!plugin) return { risks: [], macro_actions: [], label_on_call: false, level_scope: null };
    const catalog = hasQualifiedEntries(plugin.catalog)
      ? catalogOfAccount(plugin.catalog, this.deps.store.labels.labelsOf(account.id))
      : plugin.catalog;
    const risks = enumerateCatalog(catalog);
    return {
      risks,
      macro_actions: macroActionsOf(catalog),
      label_on_call: readsLabelsOnPath(plugin.paths),
      level_scope: levelScopeOf(plugin, risks),
    };
  }

  async preview(
    actor: Actor,
    accountId: string,
    draft: SortingDraft,
  ): Promise<SortingResult<SortingPreviewView>> {
    const account = await this.deps.owned(actor, accountId);
    if (!account) return { ok: false, reason: 'not-found' };
    const sorting = this.deps.store.accountSorting.sortingOf(account.id);
    let after: { rules: PreviewRules; keyOf: Map<string, string> };
    try {
      after = draftRules(sorting, draft, this.allowedFields(account));
    } catch (err) {
      if (err instanceof DraftError) return { ok: false, reason: 'invalid', message: err.message };
      throw err;
    }
    const before = sorting.rules.map((r) => ({
      labelId: r.labelId,
      operator: r.operator,
      future: r.future,
      conditions: r.conditions,
    }));
    const preview = sortingPreview(before, after.rules, await this.resourcesOf(account, sorting));
    const nameOfKey = new Map<string, string>(labelNames(sorting));
    for (const [name, key] of after.keyOf) nameOfKey.set(key, name);
    const kept = new Set(after.keyOf.values());
    const deleted = sorting.labels.filter((l) => l.builtin === null && !kept.has(l.id));
    const pickers = this.missionsByLabel([...preview.touched, ...deleted.map((l) => l.id)]);
    const reached = new Map<string, MissionRef>();
    for (const key of preview.touched) for (const m of pickers.get(key) ?? []) reached.set(m.id, m);
    return {
      ok: true,
      value: {
        revision: this.deps.store.accountSorting.revisionOf(account.id),
        moves: preview.moves.map((m) => ({
          ref: m.ref,
          name: m.name,
          from: m.before === null ? null : (nameOfKey.get(m.before) ?? null),
          to: m.after === null ? null : (nameOfKey.get(m.after) ?? null),
        })),
        rules: preview.rules,
        no_label: preview.noLabel,
        missions: [...reached.values()],
        deleting: deleted.map((l) => ({ name: l.name, missions: pickers.get(l.id) ?? [] })),
      },
    };
  }

  async save(
    actor: Actor,
    accountId: string,
    draft: SortingDraft,
  ): Promise<SortingResult<SortingView>> {
    const account = await this.deps.owned(actor, accountId);
    if (!account) return { ok: false, reason: 'not-found' };
    return this.write(actor, account, draft);
  }

  /**
   * An edit written for an owner already checked: no `await` before `replaceSorting`, whose
   * transaction refuses a revision another owner saved over. `opened`: the label and level of
   * `openLabel`, named in the audit.
   */
  private async write(
    actor: Actor,
    account: AccountRecord,
    draft: SortingDraft,
    opened?: { readonly label: string; readonly level: TrustLevel },
  ): Promise<SortingResult<SortingView>> {
    const before = this.deps.store.accountSorting.sortingOf(account.id);
    // Who picks each label now, read before the write (a deleted label's pickers go with it).
    const pickersBefore = this.missionsByLabel(before.labels.map((l) => l.id));
    try {
      draftRules(before, draft, this.allowedFields(account));
    } catch (err) {
      if (err instanceof DraftError) return { ok: false, reason: 'invalid', message: err.message };
      throw err;
    }
    const levelIssue = draftLevelIssue(this.pathsOf(account), draft);
    if (levelIssue !== null) return { ok: false, reason: 'invalid', message: levelIssue };
    const input: SortingInput = {
      labels: draft.labels.map((l) => ({
        ...(l.id === undefined ? {} : { id: l.id }),
        name: l.name,
        level: (this.pathsOf(account)?.grant.length ?? 0) > 1 ? (l.level ?? null) : null,
      })),
      rules: draft.rules,
      rights: draft.rights ?? keptRights(before, draft),
      revision: draft.revision,
      ...(draft.confirm === true ? { confirmedBy: actor.user.id } : {}),
    };
    let after: AccountSorting;
    try {
      after = this.deps.store.accountSorting.replaceSorting(account.id, input);
    } catch (err) {
      if (err instanceof SortingStaleError) return { ok: false, reason: 'stale', message: STALE };
      if (err instanceof LabelHeldError) {
        return {
          ok: false,
          reason: 'held',
          message: err.message,
          labels: err.labels,
          missions: err.missions,
        };
      }
      if (err instanceof LabelWriteError || err instanceof UnknownRiskIdError) {
        return { ok: false, reason: 'invalid', message: err.message };
      }
      throw err;
    }
    // A held resource the owner put in a label by hand is held no more (`releasedByHand`).
    const released = releasedByHand(
      this.pathsOf(account),
      after,
      await this.deps.store.accounts.listResources(account.id),
    );
    if (released.length > 0) this.deps.store.resourceHolds.release(released);
    const keptIds = new Set(after.labels.map((l) => l.id));
    const removed = before.labels.filter((l) => !keptIds.has(l.id));
    const reached = await this.missionsReached(account, before, after, pickersBefore);
    await this.deps.audit.write({
      kind: 'admin',
      ts: toIso(this.deps.clock.now()),
      user_id: actor.user.id,
      act: 'account-sorting-changed',
      object: { type: 'account', id: account.id },
      before: { sorting: auditedSorting(before) },
      after: {
        sorting: auditedSorting(after),
        ...(removed.length > 0 ? { labels_deleted: removed.map((l) => l.name) } : {}),
        ...(released.length > 0 ? { holds_released: released } : {}),
        missions_reached: reached,
        ...(opened ? { opened } : {}),
      },
    });
    return this.view(actor, account.id);
  }

  private pathsOf(account: AccountRecord): PathsDeclaration | null {
    return this.deps.registry.get(account.service)?.plugin.paths ?? null;
  }

  private allowedFields(account: AccountRecord): ReadonlySet<string> {
    return new Set(offeredFieldNames(this.pathsOf(account)));
  }

  /** The account's live resources, the instance's own left out, held as `sorting` holds them. */
  private async resourcesOf(
    account: AccountRecord,
    sorting: AccountSorting,
  ): Promise<PreviewResource[]> {
    const listed = await this.deps.store.accounts.listResources(account.id);
    const held = heldResourceIds(sorting);
    return listed
      .filter(
        (r) =>
          r.staleSince === null && !isSelfResource(this.deps.selfResources, account.service, r.ref),
      )
      .map((r) => ({
        ref: r.ref,
        name: r.displayName,
        read: fieldsOfResource(this.pathsOf(account), r),
        ...(held.has(r.id) ? { held: { displayName: r.displayName } } : {}),
      }));
  }

  /**
   * The active missions picking each label: what a change reaches and what "Picked by" names.
   * A revoked, expired or orphaned mission still holds its picks, but a change reaches none.
   */
  private missionsByLabel(labelIds: readonly string[]): Map<string, MissionRef[]> {
    const byLabel = new Map<string, MissionRef[]>();
    for (const p of this.deps.store.accountSorting.pickersOf(labelIds)) {
      if (p.missionStatus !== 'active') continue;
      byLabel.set(p.labelId, [
        ...(byLabel.get(p.labelId) ?? []),
        { id: p.missionId, name: p.missionName },
      ]);
    }
    return byLabel;
  }
}

/** The fields a rule may test on the plugin's accounts (`ruleFieldNames`). */
function offeredFieldNames(paths: PathsDeclaration | null): string[] {
  return paths ? ruleFieldNames(paths) : ['name', 'identifier'];
}

/** The fields a condition may test on the plugin's accounts, each in its word. */
function fieldsOf(paths: PathsDeclaration | null): SortingFieldView[] {
  const names = offeredFieldNames(paths);
  const declared = new Map((paths?.ruleFields ?? []).map((f) => [f.name, f]));
  return names.map((name) => {
    const field = declared.get(name);
    if (field) return { name, word: field.word, values: field.values };
    if (name === 'name') return { name, word: paths?.nameWord ?? 'name', values: null };
    // The level discovery listed a resource at: one of the grant's levels.
    if (name === 'level') return { name, word: name, values: [...(paths?.grant ?? [])] };
    return { name, word: name, values: null };
  });
}

function labelNames(sorting: AccountSorting): Map<string, string> {
  return new Map(sorting.labels.map((l) => [l.id, l.name]));
}

/** The grant levels an owner's label may hold, when the plugin grants two; else none. */
function grantLevelsOf(
  paths: PathsDeclaration | null,
): { readonly name: string; readonly word: string }[] {
  if (paths === null || paths.grant.length < 2) return [];
  return paths.grant.map((name) => ({
    name,
    word: paths.levels.find((l) => l.entity === name)?.word.one ?? name,
  }));
}

/** A draft label's level outside the plugin's grant levels, said; `null`: every one fits. */
function draftLevelIssue(paths: PathsDeclaration | null, draft: SortingDraft): string | null {
  const grant = paths?.grant ?? [];
  for (const label of draft.labels) {
    const level = label.level ?? null;
    if (level === null) continue;
    if (grant.length < 2 || !grant.includes(level)) {
      return `${label.name}: "${level}" is not a level a label holds on this account`;
    }
  }
  return null;
}

function namedRights(sorting: AccountSorting): SortingDraftRight[] {
  const nameOf = labelNames(sorting);
  return sorting.rights.flatMap(({ labelId, ...right }) => {
    const label = nameOf.get(labelId);
    return label === undefined ? [] : [{ ...right, label }];
  });
}

/** The rights of the sorting now, under each label's name in the draft; a deleted label's go. */
function keptRights(sorting: AccountSorting, draft: SortingDraft): SortingDraftRight[] {
  const nameOf = new Map<string, string>(
    sorting.labels.filter((l) => l.builtin !== null).map((l) => [l.id, l.name]),
  );
  for (const label of draft.labels) {
    const id =
      label.id ?? sorting.labels.find((l) => l.builtin === null && l.name === label.name)?.id;
    if (id !== undefined) nameOf.set(id, label.name);
  }
  return sorting.rights.flatMap(({ labelId, ...right }) => {
    const label = nameOf.get(labelId);
    return label === undefined ? [] : [{ ...right, label }];
  });
}

/**
 * The draft's rules over label keys, and each draft label's key: its id when it has one or
 * keeps a name, `new:<name>` otherwise. Refuses a rule naming no label of the draft, a field
 * the plugin does not declare, an id that is not one of the account's user labels.
 */
function draftRules(
  sorting: AccountSorting,
  draft: SortingDraft,
  fields: ReadonlySet<string>,
): { rules: PreviewRules; keyOf: Map<string, string> } {
  const userIds = new Set(sorting.labels.filter((l) => l.builtin === null).map((l) => l.id));
  const keyOf = new Map<string, string>();
  for (const label of sorting.labels) if (label.builtin !== null) keyOf.set(label.name, label.id);
  const claimed = new Set(draft.labels.flatMap((l) => (l.id === undefined ? [] : [l.id])));
  for (const label of draft.labels) {
    if (label.id !== undefined && !userIds.has(label.id)) {
      throw new DraftError(`${label.id} is not a label of this account`);
    }
    const byName = sorting.labels.find(
      (l) => l.builtin === null && l.name === label.name && !claimed.has(l.id),
    );
    keyOf.set(label.name, label.id ?? byName?.id ?? newLabelKey(label.name));
  }
  const rules = draft.rules.map((rule) => {
    for (const c of rule.conditions) {
      if (!fields.has(c.field)) throw new DraftError(`a condition cannot test "${c.field}" here`);
    }
    if (rule.label !== null && !keyOf.has(rule.label)) {
      throw new DraftError(`no label is named ${rule.label}`);
    }
    return {
      labelId: rule.label === null ? null : (keyOf.get(rule.label) as string),
      operator: rule.operator,
      future: rule.future,
      conditions: rule.conditions,
    };
  });
  return { rules, keyOf };
}

/** The sorting as the audit keeps it: labels by name, rules in order, rights by label name. */
function auditedSorting(sorting: AccountSorting) {
  const nameOf = labelNames(sorting);
  return {
    labels: sorting.labels
      .filter((l) => l.builtin === null)
      .map((l) => ({ id: l.id, name: l.name })),
    rules: sorting.rules.map((r) => ({
      label: r.labelId === null ? null : (nameOf.get(r.labelId) ?? null),
      operator: r.operator,
      future: r.future,
      conditions: r.conditions,
    })),
    rights: namedRights(sorting),
  };
}

/** The plugin's presets, each rule a new one: "new ones: auto", like a rule written by hand. */
function presetsOf(paths: PathsDeclaration | null): SortingPresetView[] {
  return (paths?.presets ?? []).map((preset) => ({
    id: preset.id,
    title: preset.title,
    why: preset.why,
    rules: preset.rules.map((rule) => ({
      label: rule.label,
      operator: rule.operator,
      future: 'auto',
      conditions: rule.when.map((c) => ({ field: c.field, glob: c.glob, negated: c.not === true })),
    })),
  }));
}
