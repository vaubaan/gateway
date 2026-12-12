/**
 * The labels and rules of an account, as its owner writes them (spec §0 Label, User label,
 * Rule, Suggestion; intent scope-a-mission-with-my-own-labels; ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * Everything is checked here, on the server, against the plugin's `paths` declaration,
 * whatever the client: a user label sits on a level the plugin declares for user labels,
 * by pattern only where the plugin allows one and on what it says the pattern is matched
 * against, by hand only where it allows it; a rule names labels on the levels the plugin
 * says a rule may name. A new rule that existing missions break is not written until its
 * owner confirms, having been shown those missions; no mission is changed by it.
 *
 * Service labels are the plugin's: created from its declaration (`ensureServiceLabels`)
 * whenever the account's labels are read, never changed by the owner. Suggestions are
 * shown, never applied.
 */
import type { PathsDeclaration, PathSuggestion } from '@vaubaan/plugin-sdk';

import { patternGlobs } from '@vaubaan/shared/label-pattern';
import { parseRiskId } from '@vaubaan/shared/risk-id';

import {
  brokenRules,
  EXCLUDE_GLOB,
  hasExclusion,
  LABEL_IDENTIFIERS_MAX,
  LABEL_NAME_RE,
  LABEL_PATTERN_MAX,
  labelsReadBack,
  labelWord,
  NOT_LABELLED,
  QUALIFIER_LABEL_NAME_RE,
  ruleSentence,
  type LabelPatternTarget,
} from '../../lib/labels/labels';
import { LabelWriteError, NotFoundError } from '../store/errors';
import type { DeclaredServiceLabel } from '../store';
import type { AccountLabelRecord, AccountRecord, AccountRuleRecord } from '../store/types';
import type { AccountServiceDeps, Actor } from './account-views';
import { ConnectError } from './errors';

/** What the owner's label edits read of the account service. */
export interface AccountLabelsHost {
  requireOwned(actor: Actor, accountId: string): Promise<AccountRecord>;
  nowIso(): string;
}

/** An item a label is given to now, as the editor reads it back. */
export interface LabelledItemView {
  readonly id: string;
  readonly ref: string;
  readonly display_name: string;
}

/** A mission that holds a label, or that a rule would break. */
export interface MissionRef {
  readonly id: string;
  readonly name: string;
}

/** A label with what it touches today. */
export interface LabelView {
  readonly id: string;
  readonly name: string;
  /** How a person reads it: the service's word, else its name. */
  readonly word: string;
  readonly level: string;
  readonly kind: 'service' | 'user';
  /** A service label: where it is read, and what it does at the service. */
  readonly read_from: 'path' | 'discovery' | null;
  readonly effect: string | null;
  readonly pattern: { readonly glob: string; readonly on: LabelPatternTarget } | null;
  /** The items given it by hand (or by discovery). */
  readonly by_hand: readonly string[];
  /** At a level whose items are never listed (Gmail's correspondents): the identifiers given it by hand. */
  readonly identifiers: readonly string[];
  /** Its level qualifies permissions: a mission's lines name it, no item carries it. */
  readonly qualifies: boolean;
  /** Every item that carries it now: by hand, by discovery, by pattern. */
  readonly items: readonly LabelledItemView[];
  /** The editor's read-back: "customer = web, by hand". */
  readonly read_back: string;
  /** The missions that hold it now and later, or whose permissions name it. */
  readonly held_by: readonly MissionRef[];
}

/** A rule with what it touches today. */
export interface RuleView {
  readonly id: string;
  readonly labels: readonly string[];
  /** "you cannot mix preview and production". */
  readonly sentence: string;
  /** The missions that now hold two of its labels (refused at each call). */
  readonly broken_by: readonly MissionRef[];
}

/** Everything the labels and rules screens of an account read. */
export interface AccountLabelsView {
  readonly account_id: string;
  readonly labels: readonly LabelView[];
  readonly rules: readonly RuleView[];
  /** The levels of the plugin's paths, each in the service's word. */
  readonly levels: PathsDeclaration['levels'];
  /** Where the owner may give labels of their own, as the plugin declares. */
  readonly user_label_levels: PathsDeclaration['userLabels'];
  /** The levels whose labels a rule may name. */
  readonly rule_can_name: readonly string[];
  /** What the plugin suggests: shown, never applied. */
  readonly suggestions: readonly PathSuggestion[];
  /** The one short line that reads the patterns and rules back (`labelsReadBack`). */
  readonly summary: string;
}

/** A user label as the owner writes it. */
export interface LabelInput {
  readonly name: string;
  readonly level?: string;
  readonly pattern?: string | null;
  readonly items?: readonly string[];
  /** At a level whose items are never listed: the identifiers given it by hand. */
  readonly identifiers?: readonly string[];
}

/** A rule as the owner writes it: the labels it keeps apart, by name. */
export interface RuleInput {
  readonly labels: readonly string[];
  /** The owner saw the missions the rule breaks and writes it anyway. */
  readonly confirm?: boolean;
}

/** A rule written, or not written because missions break it and the owner did not confirm. */
export type RuleOutcome =
  | { readonly kind: 'created'; readonly rule: RuleView }
  | {
      readonly kind: 'breaks';
      readonly sentence: string;
      readonly missions: readonly MissionRef[];
    };

/** A mission a label's deletion changes: whether it then reaches nothing on the account. */
export interface ReleasedMission extends MissionRef {
  readonly reaches_nothing: boolean;
}

/**
 * A label deleted, with the missions it was taken out of, or not deleted because missions
 * hold it and the owner did not confirm.
 */
export type LabelDeleteOutcome =
  | { readonly kind: 'deleted'; readonly missions: readonly ReleasedMission[] }
  | { readonly kind: 'held'; readonly missions: readonly ReleasedMission[] };

/** The service labels a plugin declares, as the store creates them. Pure. */
export function declaredServiceLabels(paths: PathsDeclaration | null): DeclaredServiceLabel[] {
  return (paths?.serviceLabels ?? []).map((label) => ({
    name: label.name,
    level: label.level,
    word: label.word ?? null,
    readFrom: label.readFrom,
  }));
}

function hasControl(value: string): boolean {
  return [...value].some((c) => c.charCodeAt(0) < 0x20);
}

function invalid(problem: string): ConnectError {
  return new ConnectError('invalid-input', problem);
}

/** The longest identifier given a label by hand (an e-mail address is at most 254). */
const IDENTIFIER_MAX = 254;

/** "partners = *@vendor.com and 3 by hand": a label of a level whose items are never listed. */
function qualifierReadBack(label: AccountLabelRecord): string {
  const count = (label.identifiers ?? []).length;
  const how = [
    ...(label.pattern ? [label.pattern.glob] : []),
    ...(count > 0 || !label.pattern ? [`${count} by hand`] : []),
  ].join(' and ');
  return `${label.name} = ${how}`;
}

/** "customer = web, api, by hand" / "staging = names matching *-staging". */
function readBack(label: AccountLabelRecord, items: readonly LabelledItemView[]): string {
  const names = items.map((item) => item.display_name || item.ref);
  const listed = names.length === 0 ? 'nothing yet' : names.join(', ');
  if (label.kind === 'service') return `${labelWord(label)} = ${listed}, given by the service`;
  const how = [
    ...(label.pattern
      ? [
          `${label.pattern.on === 'identifier' ? 'identifiers' : 'names'} matching ${label.pattern.glob}`,
        ]
      : []),
    ...(label.itemIds.length > 0 || !label.pattern ? ['by hand'] : []),
  ].join(' and ');
  return `${label.name} = ${listed}, ${how}`;
}

export class AccountLabels {
  constructor(
    private readonly deps: AccountServiceDeps,
    private readonly host: AccountLabelsHost,
  ) {}

  /** The plugin's declaration of the account's service; `null` when its plugin is not loaded. */
  declarationOf(service: string): PathsDeclaration | null {
    return this.deps.registry.get(service)?.plugin.paths ?? null;
  }

  /** Creates the service labels the plugin declares that the account lacks. Idempotent. */
  async ensureServiceLabels(account: Pick<AccountRecord, 'id' | 'service'>): Promise<void> {
    const declared = declaredServiceLabels(this.declarationOf(account.service));
    if (declared.length === 0) return;
    await this.deps.store.labels.ensureServiceLabels(account.id, declared);
  }

  /** The labels and rules of an account its owner reads, with what each touches today. */
  async overview(actor: Actor, accountId: string): Promise<AccountLabelsView> {
    const account = await this.host.requireOwned(actor, accountId);
    return this.viewOf(account);
  }

  /** "What a label touches today": its items now, the missions holding it, its rules. */
  async touches(
    actor: Actor,
    accountId: string,
    labelId: string,
  ): Promise<{ readonly label: LabelView; readonly rules: readonly RuleView[] }> {
    const account = await this.host.requireOwned(actor, accountId);
    const view = await this.viewOf(account);
    const label = view.labels.find((l) => l.id === labelId);
    if (!label) throw new ConnectError('not-found');
    return { label, rules: view.rules.filter((rule) => rule.labels.includes(label.name)) };
  }

  async createLabel(actor: Actor, accountId: string, input: LabelInput): Promise<LabelView> {
    const account = await this.requireWritable(actor, accountId);
    const paths = this.requirePaths(account);
    const level = input.level ?? paths.userLabels[0]?.level;
    const where = paths.userLabels.find((u) => u.level === level);
    if (level === undefined || !where) {
      throw invalid(
        `labels of your own go on ${paths.userLabels.map((u) => u.level).join(', ') || 'no level'} for this service`,
      );
    }
    const name = this.checkName(input.name, paths, undefined, where);
    const pattern = this.checkPattern(input.pattern ?? null, where);
    const items = input.items ?? [];
    if (items.length > 0 && !where.byHand) throw invalid(`a ${level} is labelled by pattern only`);
    if (items.length > 0 && where.qualifies === true) {
      throw invalid(`a ${level} is never listed: give the label to identifiers by hand`);
    }
    const identifiers = this.checkIdentifiers(input.identifiers ?? [], where);
    const created = await this.write(() =>
      this.deps.store.labels.createUserLabel({
        accountId: account.id,
        level,
        name,
        pattern,
        itemIds: items,
        identifiers,
      }),
    );
    await this.auditLabel(actor, account, null, created);
    return this.labelView(account, created.id);
  }

  async updateLabel(
    actor: Actor,
    accountId: string,
    labelId: string,
    input: Partial<LabelInput>,
  ): Promise<LabelView> {
    const account = await this.requireWritable(actor, accountId);
    const paths = this.requirePaths(account);
    const before = await this.deps.store.labels.getLabel(account.id, labelId);
    if (!before) throw new ConnectError('not-found');
    const where = paths.userLabels.find((u) => u.level === before.level);
    const name =
      input.name === undefined ? undefined : this.checkName(input.name, paths, before, where);
    if (name !== undefined && name !== before.name) {
      await this.refuseWhileNamed(account, before, 'rename');
    }
    const pattern =
      input.pattern === undefined
        ? undefined
        : where
          ? this.checkPattern(input.pattern, where)
          : null;
    if (input.items !== undefined && input.items.length > 0 && where?.byHand === false) {
      throw invalid(`a ${before.level} is labelled by pattern only`);
    }
    if (input.items !== undefined && input.items.length > 0 && where?.qualifies === true) {
      throw invalid(`a ${before.level} is never listed: give the label to identifiers by hand`);
    }
    const identifiers =
      input.identifiers === undefined || !where
        ? undefined
        : this.checkIdentifiers(input.identifiers, where);
    const after = await this.write(() =>
      this.deps.store.labels.updateUserLabel(account.id, labelId, {
        ...(name !== undefined ? { name } : {}),
        ...(pattern !== undefined ? { pattern } : {}),
        ...(input.items !== undefined ? { itemIds: input.items } : {}),
        ...(identifiers !== undefined ? { identifiers } : {}),
      }),
    );
    await this.auditLabel(actor, account, before, after);
    return this.labelView(account, labelId);
  }

  /**
   * Deletes a user label. When missions hold it, nothing is deleted unless `confirm`: the
   * answer lists them, each saying whether it then reaches nothing on the account; once
   * confirmed the label is taken out of them and deleted (ADR
   * a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-12).
   * A label a running mission's permissions name is still refused.
   */
  async deleteLabel(
    actor: Actor,
    accountId: string,
    labelId: string,
    confirm = false,
  ): Promise<LabelDeleteOutcome> {
    const account = await this.requireWritable(actor, accountId);
    const before = await this.deps.store.labels.getLabel(account.id, labelId);
    if (!before) throw new ConnectError('not-found');
    await this.refuseWhileNamed(account, before, 'delete');
    const missions = await this.missionsReleased(account, labelId);
    if (missions.length > 0 && !confirm) return { kind: 'held', missions };
    await this.write(() =>
      this.deps.store.labels.deleteUserLabel(account.id, labelId, actor.user.id),
    );
    await this.auditLabel(
      actor,
      account,
      before,
      null,
      missions.map((m) => m.id),
    );
    return { kind: 'deleted', missions };
  }

  /**
   * The missions holding the label, each saying whether, the label taken out, its
   * holdings on the account still hold a label, the unlabelled items or a named item.
   */
  private async missionsReleased(
    account: AccountRecord,
    labelId: string,
  ): Promise<ReleasedMission[]> {
    const holders = await this.deps.store.labels.holdersOf(labelId);
    const released: ReleasedMission[] = [];
    for (const missionId of new Set(holders.map((h) => h.missionId))) {
      const mission = await this.deps.store.missions.getById(missionId);
      if (!mission) continue;
      const taken = new Set(
        holders.filter((h) => h.missionId === missionId).map((h) => h.holdingId),
      );
      const holdings = mission.accounts.find((c) => c.accountId === account.id)?.holdings ?? [];
      const reachesSomething = holdings.some(
        (h) => h.resourceIds.length > 0 || (h.label !== null && !taken.has(h.id)),
      );
      released.push({ id: mission.id, name: mission.name, reaches_nothing: !reachesSomething });
    }
    return released;
  }

  /**
   * The label an item carries by hand, from the Label cell of its row on the account
   * page: the item leaves every user label given to it by hand and gets the one named,
   * created by hand on the plugin's first level of user labels when the account has none
   * of that name. A blank name only takes the hand-given labels away. A label read on the
   * call's path, or given by discovery, cannot be given by hand.
   */
  async setItemLabel(account: AccountRecord, resourceId: string, raw: string): Promise<void> {
    const name = raw.trim().toLowerCase();
    const labels = this.deps.store.labels.labelsOf(account.id);
    const target = name === '' ? undefined : labels.find((label) => label.name === name);
    if (target?.kind === 'service') {
      throw new ConnectError('label-read-only');
    }
    for (const label of labels) {
      if (label.kind !== 'user' || !label.itemIds.includes(resourceId)) continue;
      if (label.id === target?.id) continue;
      await this.deps.store.labels.updateUserLabel(account.id, label.id, {
        itemIds: label.itemIds.filter((id) => id !== resourceId),
      });
    }
    if (name === '') return;
    if (target) {
      if (!target.itemIds.includes(resourceId)) {
        await this.deps.store.labels.updateUserLabel(account.id, target.id, {
          itemIds: [...target.itemIds, resourceId],
        });
      }
      return;
    }
    const paths = this.requirePaths(account);
    const where = paths.userLabels.find((u) => u.byHand);
    if (!where) throw invalid('this service labels its items by pattern only');
    await this.write(() =>
      this.deps.store.labels.createUserLabel({
        accountId: account.id,
        level: where.level,
        name: this.checkName(name, paths),
        pattern: null,
        itemIds: [resourceId],
      }),
    );
  }

  /**
   * A "Never in the same mission" rule over labels of the account. When running missions
   * hold two of its labels, nothing is written unless `confirm`: the answer lists them,
   * and the owner decides; no mission is changed (they are refused at each call until
   * their creator changes them or the owner the labels).
   */
  async createRule(actor: Actor, accountId: string, input: RuleInput): Promise<RuleOutcome> {
    const account = await this.requireWritable(actor, accountId);
    const paths = this.requirePaths(account);
    const labels = this.deps.store.labels.labelsOf(account.id);
    const names = [...new Set(input.labels.map((name) => name.trim().toLowerCase()))];
    if (names.length < 2) throw invalid('a rule keeps two labels apart');
    const chosen = names.map((name) => {
      const label = labels.find((l) => l.name === name);
      if (!label) throw invalid(`the account has no label "${name}"`);
      if (!paths.ruleCanName.includes(label.level)) {
        throw invalid(
          paths.ruleCanName.length === 0
            ? 'this service declares no rule'
            : `a rule names labels of ${paths.ruleCanName.join(', ')} only`,
        );
      }
      return label;
    });
    const sentence = ruleSentence(names, labels);
    const breaking = await this.missionsBreaking(account, { id: 'new', labels: names });
    if (breaking.length > 0 && input.confirm !== true) {
      return { kind: 'breaks', sentence, missions: breaking };
    }
    const rule = await this.write(() =>
      this.deps.store.labels.createRule(
        account.id,
        chosen.map((label) => label.id),
      ),
    );
    await this.deps.audit.write({
      kind: 'admin',
      ts: this.host.nowIso(),
      user_id: actor.user.id,
      act: 'account-rule-changed',
      object: { type: 'account', id: account.id },
      before: { rule: null },
      after: { rule: { labels: rule.labels }, breaks: breaking.map((m) => m.id) },
    });
    return { kind: 'created', rule: await this.ruleView(account, rule) };
  }

  async deleteRule(actor: Actor, accountId: string, ruleId: string): Promise<void> {
    const account = await this.requireWritable(actor, accountId);
    const rule = this.deps.store.labels.rulesOf(account.id).find((r) => r.id === ruleId);
    if (!rule) throw new ConnectError('not-found');
    await this.write(() => this.deps.store.labels.deleteRule(account.id, ruleId));
    await this.deps.audit.write({
      kind: 'admin',
      ts: this.host.nowIso(),
      user_id: actor.user.id,
      act: 'account-rule-changed',
      object: { type: 'account', id: account.id },
      before: { rule: { labels: rule.labels } },
      after: { rule: null },
    });
  }

  // ── Reads ──────────────────────────────────────────────────────────────────

  private async viewOf(account: AccountRecord): Promise<AccountLabelsView> {
    await this.ensureServiceLabels(account);
    const paths = this.declarationOf(account.service);
    const labels = this.deps.store.labels.labelsOf(account.id);
    const views = await Promise.all(labels.map((label) => this.labelView(account, label.id)));
    const rules = await Promise.all(
      this.deps.store.labels.rulesOf(account.id).map((rule) => this.ruleView(account, rule)),
    );
    const summary = labelsReadBack(labels, rules);
    return {
      account_id: account.id,
      labels: views,
      rules,
      levels: paths?.levels ?? [],
      user_label_levels: paths?.userLabels ?? [],
      rule_can_name: paths?.ruleCanName ?? [],
      suggestions: paths?.suggest ?? [],
      summary,
    };
  }

  private async labelView(account: AccountRecord, labelId: string): Promise<LabelView> {
    const label = await this.deps.store.labels.getLabel(account.id, labelId);
    if (!label) throw new NotFoundError('account_label', labelId);
    const resources = await this.deps.store.accounts.listResources(account.id);
    const items = resources
      .filter((r) => r.staleSince === null && r.labels.includes(label.name))
      .map((r) => ({ id: r.id, ref: r.ref, display_name: r.displayName }));
    const effect =
      this.declarationOf(account.service)?.serviceLabels?.find((s) => s.name === label.name)
        ?.effect ?? null;
    const holders = await this.deps.store.labels.holdersOf(label.id);
    const qualifies = this.qualifies(account, label.level);
    const naming = qualifies ? await this.missionsNaming(account, label.name) : [];
    return {
      id: label.id,
      name: label.name,
      word: labelWord(label),
      level: label.level,
      kind: label.kind,
      read_from: label.readFrom,
      effect: label.kind === 'service' ? effect : null,
      pattern: label.pattern,
      by_hand: label.itemIds,
      identifiers: label.identifiers ?? [],
      qualifies,
      items: qualifies ? [] : items,
      read_back: qualifies ? qualifierReadBack(label) : readBack(label, items),
      held_by: [
        ...(await this.missionRefs(holders.map((h) => h.missionId))),
        ...naming.filter((m) => !holders.some((h) => h.missionId === m.id)),
      ],
    };
  }

  private async ruleView(account: AccountRecord, rule: AccountRuleRecord): Promise<RuleView> {
    return {
      id: rule.id,
      labels: rule.labels,
      sentence: ruleSentence(rule.labels, this.deps.store.labels.labelsOf(account.id)),
      broken_by: await this.missionsBreaking(account, rule),
    };
  }

  /** The running missions of the account that hold two labels of the rule now. */
  private async missionsBreaking(
    account: AccountRecord,
    rule: Pick<AccountRuleRecord, 'id' | 'labels'>,
  ): Promise<MissionRef[]> {
    const labels = this.deps.store.labels.labelsOf(account.id);
    const resources = await this.deps.store.accounts.listResources(account.id);
    const missions = await this.deps.store.missions.listForAccount(account.id);
    return missions
      .filter((mission) => mission.status !== 'revoked')
      .filter((mission) => {
        const held = mission.accounts.find((c) => c.accountId === account.id);
        if (!held) return false;
        const named = new Set(held.holdings.flatMap((h) => h.resourceIds));
        return (
          brokenRules(
            {
              labels: held.holdings.flatMap((h) => (h.label === null ? [] : [h.label])),
              items: resources.filter((r) => named.has(r.id)),
            },
            labels,
            [{ id: rule.id, labels: rule.labels }],
          ).length > 0
        );
      })
      .map((mission) => ({ id: mission.id, name: mission.name }));
  }

  private async missionRefs(ids: readonly string[]): Promise<MissionRef[]> {
    const refs: MissionRef[] = [];
    for (const id of new Set(ids)) {
      const mission = await this.deps.store.missions.getById(id);
      if (mission) refs.push({ id: mission.id, name: mission.name });
    }
    return refs;
  }

  // ── Checks ─────────────────────────────────────────────────────────────────

  private async requireWritable(actor: Actor, accountId: string): Promise<AccountRecord> {
    const account = await this.host.requireOwned(actor, accountId);
    if (account.status === 'revoked') throw new ConnectError('account-revoked');
    await this.ensureServiceLabels(account);
    return account;
  }

  private requirePaths(account: AccountRecord): PathsDeclaration {
    const paths = this.declarationOf(account.service);
    if (!paths) throw invalid('the plugin of this service is not loaded');
    return paths;
  }

  /** Whether the labels of `level` qualify permissions (`UserLabelLevel.qualifies`). */
  private qualifies(account: Pick<AccountRecord, 'service'>, level: string): boolean {
    const paths = this.declarationOf(account.service);
    return paths?.userLabels.some((u) => u.level === level && u.qualifies === true) ?? false;
  }

  /**
   * The running missions of the account whose permissions name the label
   * (`gmail[partners].send-to`): a label of a level that qualifies permissions.
   */
  private async missionsNaming(account: AccountRecord, name: string): Promise<MissionRef[]> {
    const missions = await this.deps.store.missions.listForAccount(account.id);
    return missions
      .filter((mission) => mission.status !== 'revoked')
      .filter((mission) => {
        const held = mission.accounts.find((c) => c.accountId === account.id);
        const ids = new Set(held?.holdings.map((h) => h.id) ?? []);
        return mission.policy.some(
          (line) => ids.has(line.holdingId) && parseRiskId(line.riskId)?.env === name,
        );
      })
      .map((mission) => ({ id: mission.id, name: mission.name }));
  }

  /** A label a mission's permissions name keeps its name until those missions change. */
  private async refuseWhileNamed(
    account: AccountRecord,
    label: AccountLabelRecord,
    what: 'rename' | 'delete',
  ): Promise<void> {
    if (!this.qualifies(account, label.level)) return;
    const naming = await this.missionsNaming(account, label.name);
    if (naming.length === 0) return;
    const missions = naming.map((m) => `"${m.name}"`).join(', ');
    const those = naming.length === 1 ? 'that mission' : 'those missions';
    throw invalid(
      `the permissions of ${missions} are written with "${label.name}": to ${what} the label would rewrite what ${those} may do, not only what ${naming.length === 1 ? 'it reaches' : 'they reach'}. Edit ${those} to drop the permissions on "${label.name}" first, then ${what} the label.`,
    );
  }

  /** The identifiers given a label by hand: lowercased, once each, only where the level is never listed. */
  private checkIdentifiers(
    raw: readonly string[],
    where: PathsDeclaration['userLabels'][number],
  ): string[] {
    const identifiers = [...new Set(raw.map((value) => value.trim().toLowerCase()))].filter(
      (value) => value !== '',
    );
    if (identifiers.length === 0) return [];
    if (where.qualifies !== true) {
      throw invalid(`a ${where.level} is listed: tick its items instead`);
    }
    if (!where.byHand) throw invalid(`a ${where.level} is labelled by pattern only`);
    if (identifiers.length > LABEL_IDENTIFIERS_MAX) {
      throw invalid(`at most ${LABEL_IDENTIFIERS_MAX} given by hand to one label`);
    }
    for (const value of identifiers) {
      if (value.length > IDENTIFIER_MAX || /[\s,*]/.test(value) || hasControl(value)) {
        throw invalid(
          `"${value.slice(0, 60)}" is not one identifier: no space, comma or star, at most ${IDENTIFIER_MAX} characters`,
        );
      }
    }
    return identifiers;
  }

  private checkName(
    raw: string,
    paths: PathsDeclaration,
    self?: Pick<AccountLabelRecord, 'name'>,
    where?: PathsDeclaration['userLabels'][number],
  ): string {
    const name = raw.trim().toLowerCase();
    if (!LABEL_NAME_RE.test(name)) {
      throw invalid(
        'a label is 1 to 40 lowercase letters, digits, dashes or underscores, starting with a letter or a digit',
      );
    }
    if (
      where?.qualifies === true &&
      (!QUALIFIER_LABEL_NAME_RE.test(name) || name === NOT_LABELLED)
    ) {
      throw invalid(
        `a label of ${where.level}s names permissions: lowercase letters, digits and dashes, starting with a letter, and never "${NOT_LABELLED}"`,
      );
    }
    if (name !== self?.name && (paths.serviceLabels ?? []).some((label) => label.name === name)) {
      throw invalid(`"${name}" is a word of the service itself: choose another name`);
    }
    return name;
  }

  private checkPattern(
    raw: string | null,
    where: PathsDeclaration['userLabels'][number],
  ): { readonly glob: string; readonly on: LabelPatternTarget } | null {
    const glob = raw?.trim() ?? '';
    if (glob === '') return null;
    if (!where.pattern) throw invalid(`a ${where.level} is labelled by hand only`);
    if (glob.length > LABEL_PATTERN_MAX || hasControl(glob)) {
      throw invalid(
        `a pattern is at most ${LABEL_PATTERN_MAX} characters, without control characters`,
      );
    }
    if (hasExclusion(glob)) {
      if (where.qualifies === true) {
        throw invalid(
          `leaving names out with "!" is not offered for a ${where.level} yet: list what the label is given to instead`,
        );
      }
      const empty = patternGlobs(glob).some(
        (g) => g.startsWith(EXCLUDE_GLOB) && g.slice(EXCLUDE_GLOB.length).trim() === '',
      );
      if (empty) throw invalid('a "!" names what it leaves out: "*, !main"');
    }
    return { glob, on: where.pattern.on };
  }

  /** A store refusal in the owner's words. */
  private async write<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      if (err instanceof LabelWriteError) {
        if (err.reason === 'unknown-label') throw new ConnectError('not-found');
        if (err.reason === 'service-label') throw new ConnectError('label-read-only');
        throw invalid(err.message);
      }
      throw err;
    }
  }

  private async auditLabel(
    actor: Actor,
    account: AccountRecord,
    before: AccountLabelRecord | null,
    after: AccountLabelRecord | null,
    missionsChanged: readonly string[] = [],
  ): Promise<void> {
    const view = (label: AccountLabelRecord | null) =>
      label === null
        ? null
        : { name: label.name, level: label.level, pattern: label.pattern, items: label.itemIds };
    await this.deps.audit.write({
      kind: 'admin',
      ts: this.host.nowIso(),
      user_id: actor.user.id,
      act: 'account-label-changed',
      object: { type: 'account', id: account.id },
      before: { label: view(before) },
      after: {
        label: view(after),
        ...(missionsChanged.length > 0 ? { missions_changed: missionsChanged } : {}),
      },
    });
  }
}
