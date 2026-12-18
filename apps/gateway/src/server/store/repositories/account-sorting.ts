/**
 * An account's labels, its ordered rules and each label's rights, and the labels a mission
 * picks (migration 0057; ADR each-label-carries-its-rights-a-mission-picks-labels; risk
 * model §4.7).
 *
 * The engine reads them on every call (`loadMissionContext`), synchronously. Every account
 * has the built-in label root (`ensureBuiltinLabels`), closed until a user gives it rights; `replaceSorting` writes an account's labels, rules and rights in
 * one transaction (the migration command writes them on an existing gateway).
 */
import { createHash } from 'node:crypto';

import { ROOT_LEVEL, type MissionStatus } from '@vaubaan/shared';

import {
  RULE_FUTURES,
  RULE_OPERATORS,
  type RuleCondition,
  type RuleFuture,
  type RuleOperator,
} from '../../../lib/labels/sorting.ts';
import { assertRightsWithinCatalog } from '../catalog-index.ts';
import { withImmediateTransaction, type StoreDb } from '../db.ts';
import { LabelHeldError, LabelWriteError, SortingStaleError, type LabelHolder } from '../errors.ts';
import { nowIso, parseEnum, type RepoContext } from './context.ts';
import { createVersionPrimitives } from './mission-versions.ts';
import { createHoldReads, type ResourceHoldRecord } from './resource-holds.ts';

/** The built-in label of every account: root, the account itself (ADR a-plugin-declares-its-resource-tree-from-root). */
export const BUILTIN_LABELS = ['root'] as const;
export type BuiltinLabel = (typeof BUILTIN_LABELS)[number];

/** The built-in label a stored `labels.builtin` value is (migration 0073: root is 'root'). */
export function builtinOfStored(stored: string): BuiltinLabel {
  const found = BUILTIN_LABELS.find((b) => b === stored);
  if (found === undefined) throw new Error(`labels.builtin: unexpected stored value '${stored}'`);
  return found;
}

export const RIGHT_GATES = ['auto', 'approval'] as const;
export type RightGate = (typeof RIGHT_GATES)[number];

export interface SortingLabelRecord {
  readonly id: string;
  readonly accountId: string;
  readonly name: string;
  /** `root` for the built-in label (its name starts with `*`); `null` otherwise. */
  readonly builtin: BuiltinLabel | null;
  /**
   * The level of the plugin's tree the label holds resources of: `root` for the built-in label,
   * the grant's one level or one of its two for an owner's label (required, migration 0073).
   */
  readonly level: string;
}

export interface SortingRuleRecord {
  readonly id: string;
  /** From 1: the first rule that matches a resource places it. */
  readonly position: number;
  /** The label it places a resource in; `null`: Unsorted, of `level`'s type. */
  readonly labelId: string | null;
  /**
   * The type of the Unsorted label a rule with no label sends to (migration 0074: it is stored
   * as that label); `null` for a rule into a label.
   */
  readonly level: string | null;
  readonly operator: RuleOperator;
  readonly future: RuleFuture;
  readonly conditions: readonly RuleCondition[];
}

/** What a label allows for one action: its gate, its quota per period, its rate. */
export interface LabelRightRecord {
  readonly labelId: string;
  readonly riskId: string;
  readonly gate: RightGate;
  readonly quota: number;
  readonly periodSeconds: number;
  readonly rateLimit: number;
  readonly rateWindowSeconds: number;
}

export interface AccountSorting {
  readonly labels: readonly SortingLabelRecord[];
  readonly rules: readonly SortingRuleRecord[];
  readonly rights: readonly LabelRightRecord[];
  /** The resources a rule's `never` or `approval` holds out of its label (migration 0065). */
  readonly holds: readonly ResourceHoldRecord[];
  /**
   * The built-in label Unsorted of each resource type of the account (risk model §4.7): it holds
   * what no rule places, carries no rights and is never offered to a mission, so it is kept out
   * of `labels`, which every reader offers or picks from.
   */
  readonly unsorted: readonly UnsortedLabelRecord[];
}

/** The Unsorted label of one resource type of an account. */
export interface UnsortedLabelRecord {
  readonly id: string;
  readonly accountId: string;
  /** The resource type whose unplaced resources it holds. */
  readonly level: string;
}

/** The names of the built-in labels: a user label's name never starts with `*`. */
export const BUILTIN_LABEL_NAMES: Readonly<Record<BuiltinLabel, string>> = {
  root: '*root',
};

/**
 * A user label as a user writes it: with its id when it exists, so a rename keeps it (and
 * every mission picking it); by name alone for a new one, or one kept under its name.
 */
export interface SortingLabelInput {
  readonly id?: string;
  readonly name: string;
  /** The resource type it holds (`SortingLabelRecord.level`): required since migration 0073. */
  readonly level: string;
}

/** An account's labels, rules and rights as a user writes them, labels named. */
export interface SortingInput {
  /** The user labels, in order; the built-in ones always exist. */
  readonly labels: readonly SortingLabelInput[];
  /**
   * The rules, first match wins; `label: null` sends what it matches to Unsorted, of `level`'s
   * type: absent, the account's one Unsorted label, or the one type its labels hold.
   */
  readonly rules: readonly {
    readonly label: string | null;
    readonly level?: string;
    readonly operator: RuleOperator;
    readonly future?: RuleFuture;
    readonly conditions: readonly RuleCondition[];
  }[];
  /** Each label's rights, by label name (`*root` for the built-in one). */
  readonly rights: readonly (Omit<LabelRightRecord, 'labelId'> & { readonly label: string })[];
  /**
   * A user who confirmed deleting labels missions pick, the list of those missions in
   * front of them. Absent, such a write is refused (`LabelHeldError`) and nothing is written.
   */
  readonly confirmedBy?: string;
  /**
   * The revision of the sorting this write was computed on (`revisionOf`, what a user
   * previewed). Another write since refuses it (`SortingStaleError`), nothing written.
   */
  readonly revision?: string;
}

/**
 * The revision of an account's sorting: a digest of its labels (id, name), its rules in order
 * and its rights. Rule ids are left out: every write renews them.
 */
export function sortingRevision(sorting: AccountSorting): string {
  const canonical = {
    labels: sorting.labels.map((l) => [l.id, l.name, l.builtin, l.level]),
    rules: sorting.rules.map((r) => [
      r.position,
      r.labelId,
      r.operator,
      r.future,
      r.conditions.map((c) => [c.field, c.glob, c.negated]),
    ]),
    rights: sorting.rights.map((g) => [
      g.labelId,
      g.riskId,
      g.gate,
      g.quota,
      g.periodSeconds,
      g.rateLimit,
      g.rateWindowSeconds,
    ]),
  };
  return createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex').slice(0, 32);
}

export interface AccountSortingRepo extends AccountSortingReads {
  /** Creates the account's built-in labels when they are missing; idempotent. */
  ensureBuiltinLabels(accountId: string): void;
  /**
   * Creates the Unsorted label of each type given that the account lacks (risk model §4.7: each
   * resource type of an account has one); idempotent. Returns how many it created.
   */
  ensureUnsortedLabels(accountId: string, levels: readonly string[]): number;
  /**
   * Replaces the account's user labels, rules and rights. A label given with its id keeps it,
   * renamed or not, and one given by a name it already has keeps its id too, so the missions
   * picking it keep it (risk model §4.7, "A label edited in place"); an id that is not one of
   * the account's user labels is refused, never adopted. A label left out is deleted, and
   * with it its picks: when missions pick it, only with `confirmedBy` (else `LabelHeldError`),
   * each of them then getting a version, an edit by that user. With `revision`, a sorting
   * saved since refuses the write (`SortingStaleError`). Nothing is written when refused.
   */
  replaceSorting(accountId: string, input: SortingInput): AccountSorting;
}

export interface AccountSortingReads {
  /** The account's labels, rules in order, and every label's rights. */
  sortingOf(accountId: string): AccountSorting;
  /** The ids of the labels the mission picks on the account. */
  pickedLabels(missionId: string, accountId: string): string[];
  /** The revision of the account's sorting now (`sortingRevision`). */
  revisionOf(accountId: string): string;
  /** The missions picking each of these labels, by mission name then id, whatever their status. */
  pickersOf(labelIds: readonly string[]): LabelPicker[];
}

/** A mission that picks a label. */
export interface LabelPicker {
  readonly labelId: string;
  readonly missionId: string;
  readonly missionName: string;
  /** Its stored status: a revoked mission still holds its picks. */
  readonly missionStatus: MissionStatus;
}

interface LabelRow {
  id: string;
  account_id: string;
  name: string;
  builtin: string | null;
  level: string;
}

interface RuleRow {
  id: string;
  position: number;
  label_id: string;
  unsorted_level: string | null;
  operator: string;
  future: string;
}

interface ConditionRow {
  rule_id: string;
  field: string;
  glob: string;
  negated: number;
}

interface RightRow {
  label_id: string;
  risk_id: string;
  gate: string;
  quota: number;
  period_seconds: number;
  rate_limit: number;
  rate_window_seconds: number;
}

export function createAccountSortingReads(db: StoreDb): AccountSortingReads {
  const holdReads = createHoldReads(db);
  const labelsStmt = db.prepare<[string], LabelRow>(
    `SELECT id, account_id, name, builtin, level FROM labels
     WHERE account_id = ? AND (builtin IS NULL OR builtin = 'root') ORDER BY created_at, id`,
  );
  const unsortedStmt = db.prepare<[string], { id: string; account_id: string; level: string }>(
    `SELECT id, account_id, level FROM labels
     WHERE account_id = ? AND builtin = 'unsorted' ORDER BY level`,
  );
  const rulesStmt = db.prepare<[string], RuleRow>(
    `SELECT r.id, r.position, r.label_id, r.operator, r.future,
            CASE WHEN l.builtin = 'unsorted' THEN l.level END AS unsorted_level
       FROM label_rules r JOIN labels l ON l.id = r.label_id
     WHERE r.account_id = ? ORDER BY r.position, r.id`,
  );
  const conditionsStmt = db.prepare<[string], ConditionRow>(
    `SELECT c.rule_id, c.field, c.glob, c.negated FROM label_rule_conditions c
       JOIN label_rules r ON r.id = c.rule_id
     WHERE r.account_id = ? ORDER BY c.rule_id, c.position`,
  );
  const rightsStmt = db.prepare<[string], RightRow>(
    `SELECT g.label_id, g.risk_id, g.gate, g.quota, g.period_seconds, g.rate_limit,
            g.rate_window_seconds
       FROM label_rights g JOIN labels l ON l.id = g.label_id
     WHERE l.account_id = ? ORDER BY g.label_id, g.risk_id`,
  );
  const picksStmt = db.prepare<[string, string], { label_id: string }>(
    'SELECT label_id FROM mission_labels WHERE mission_id = ? AND account_id = ? ORDER BY label_id',
  );
  const pickersStmt = db.prepare<
    [string],
    { mission_id: string; name: string; status: MissionStatus }
  >(
    `SELECT m.mission_id, s.name, s.status FROM mission_labels m JOIN missions s ON s.id = m.mission_id
     WHERE m.label_id = ? ORDER BY s.name, m.mission_id`,
  );

  const reads: AccountSortingReads = {
    sortingOf(accountId) {
      const conditionsOf = new Map<string, RuleCondition[]>();
      for (const row of conditionsStmt.all(accountId)) {
        const list = conditionsOf.get(row.rule_id) ?? [];
        list.push({ field: row.field, glob: row.glob, negated: row.negated === 1 });
        conditionsOf.set(row.rule_id, list);
      }
      return {
        labels: labelsStmt.all(accountId).map((row) => ({
          id: row.id,
          accountId: row.account_id,
          name: row.name,
          builtin: row.builtin === null ? null : builtinOfStored(row.builtin),
          level: row.level,
        })),
        rules: rulesStmt.all(accountId).map((row) => ({
          id: row.id,
          position: row.position,
          labelId: row.unsorted_level === null ? row.label_id : null,
          level: row.unsorted_level,
          operator: parseEnum(RULE_OPERATORS, row.operator, 'label_rules.operator'),
          future: parseEnum(RULE_FUTURES, row.future, 'label_rules.future'),
          conditions: conditionsOf.get(row.id) ?? [],
        })),
        rights: rightsStmt.all(accountId).map((row) => ({
          labelId: row.label_id,
          riskId: row.risk_id,
          gate: parseEnum(RIGHT_GATES, row.gate, 'label_rights.gate'),
          quota: row.quota,
          periodSeconds: row.period_seconds,
          rateLimit: row.rate_limit,
          rateWindowSeconds: row.rate_window_seconds,
        })),
        holds: holdReads.ofAccount(accountId),
        unsorted: unsortedStmt.all(accountId).map((row) => ({
          id: row.id,
          accountId: row.account_id,
          level: row.level,
        })),
      };
    },
    pickedLabels(missionId, accountId) {
      return picksStmt.all(missionId, accountId).map((row) => row.label_id);
    },
    revisionOf(accountId) {
      return sortingRevision(reads.sortingOf(accountId));
    },
    pickersOf(labelIds) {
      return [...new Set(labelIds)].flatMap((labelId) =>
        pickersStmt.all(labelId).map((row) => ({
          labelId,
          missionId: row.mission_id,
          missionName: row.name,
          missionStatus: row.status,
        })),
      );
    },
  };
  return reads;
}

export function createAccountSortingRepo(ctx: RepoContext): AccountSortingRepo {
  const { db } = ctx;
  const reads = createAccountSortingReads(db);
  const labelIdsStmt = db.prepare<
    [string],
    { id: string; name: string; builtin: string | null; level: string | null }
  >(
    "SELECT id, name, builtin, level FROM labels WHERE account_id = ? AND (builtin IS NULL OR builtin = 'root')",
  );
  const insertLabel = db.prepare<[string, string, string, string | null, string | null, string]>(
    'INSERT INTO labels (id, account_id, name, builtin, level, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const setLevel = db.prepare<[string, string]>('UPDATE labels SET level = ? WHERE id = ?');
  const deleteLabel = db.prepare<[string]>('DELETE FROM labels WHERE id = ?');
  const renameLabel = db.prepare<[string, string]>('UPDATE labels SET name = ? WHERE id = ?');
  const pickersOf = db.prepare<[string], { mission_id: string; name: string }>(
    `SELECT DISTINCT m.mission_id, s.name
     FROM mission_labels m JOIN missions s ON s.id = m.mission_id WHERE m.label_id = ?`,
  );
  // The labels it picks on the account.
  const picksOnAccount = db.prepare<[string, string], { label_id: string }>(
    'SELECT label_id FROM mission_labels WHERE mission_id = ? AND account_id = ?',
  );
  const versions = createVersionPrimitives(ctx);
  // Each right of the account's labels with the missions picking its label.
  const heldRights = db.prepare<
    [string],
    { label_id: string; risk_id: string; mission_id: string }
  >(
    `SELECT g.label_id, g.risk_id, m.mission_id FROM label_rights g
       JOIN labels l ON l.id = g.label_id
       JOIN mission_labels m ON m.label_id = g.label_id
     WHERE l.account_id = ?`,
  );
  const retireApprovals = db.prepare<[string, string, string, string]>(
    `UPDATE approvals SET consumed_at = ? WHERE mission_id = ? AND consumed_at IS NULL
     AND (risk_id = ? OR EXISTS (SELECT 1 FROM json_each(approvals.risk_ids_json) WHERE value = ?))`,
  );
  const deleteRules = db.prepare<[string]>('DELETE FROM label_rules WHERE account_id = ?');
  const unsortedOfAccount = db.prepare<[string], { id: string; level: string }>(
    "SELECT id, level FROM labels WHERE account_id = ? AND builtin = 'unsorted'",
  );
  const insertRule = db.prepare<[string, string, number, string, string, string, string]>(
    `INSERT INTO label_rules (id, account_id, position, label_id, operator, future, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertCondition = db.prepare<[string, number, string, string, number]>(
    `INSERT INTO label_rule_conditions (rule_id, position, field, glob, negated)
     VALUES (?, ?, ?, ?, ?)`,
  );
  const deleteRights = db.prepare<[string]>(
    'DELETE FROM label_rights WHERE label_id IN (SELECT id FROM labels WHERE account_id = ?)',
  );
  const insertRight = db.prepare<[string, string, string, number, number, number, number]>(
    `INSERT INTO label_rights (label_id, risk_id, gate, quota, period_seconds, rate_limit,
       rate_window_seconds) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );

  function ensureBuiltins(accountId: string): void {
    const present = new Set(labelIdsStmt.all(accountId).map((row) => row.builtin));
    for (const builtin of BUILTIN_LABELS) {
      if (present.has(builtin)) continue;
      insertLabel.run(
        ctx.newId(),
        accountId,
        BUILTIN_LABEL_NAMES[builtin],
        builtin,
        ROOT_LEVEL,
        nowIso(ctx),
      );
    }
  }

  return {
    ...reads,
    ensureBuiltinLabels(accountId) {
      withImmediateTransaction(db, () => ensureBuiltins(accountId));
    },
    ensureUnsortedLabels(accountId, levels) {
      return withImmediateTransaction(db, () => {
        const present = new Set(unsortedOfAccount.all(accountId).map((row) => row.level));
        let made = 0;
        for (const level of new Set(levels)) {
          if (level === ROOT_LEVEL || present.has(level)) continue;
          insertLabel.run(
            ctx.newId(),
            accountId,
            `*unsorted:${level}`,
            'unsorted',
            level,
            nowIso(ctx),
          );
          made += 1;
        }
        return made;
      });
    },
    replaceSorting(accountId, input) {
      return withImmediateTransaction(db, () => {
        // Inside the transaction, before any write: an unknown risk or a rate above the
        // catalog's ceiling leaves the account as it was.
        assertRightsWithinCatalog(ctx.catalog, input.rights);
        if (input.revision !== undefined) {
          const current = reads.revisionOf(accountId);
          if (current !== input.revision) throw new SortingStaleError(input.revision, current);
        }
        ensureBuiltins(accountId);
        const heldBefore = heldRights.all(accountId);
        const existing = labelIdsStmt.all(accountId);
        const userLabels = new Map(
          existing.filter((row) => row.builtin === null).map((row) => [row.id, row]),
        );
        // Each label of the input, resolved to the id it keeps or `null` for a new one.
        const names = new Set<string>();
        const claimed = new Set<string>();
        for (const label of input.labels) {
          if (label.name.startsWith('*')) {
            throw new LabelWriteError(
              'name-taken',
              `${label.name}: a label's name never starts with *`,
            );
          }
          if (names.has(label.name)) {
            throw new LabelWriteError('name-taken', `two labels are named ${label.name}`);
          }
          names.add(label.name);
          if (label.id !== undefined) {
            if (!userLabels.has(label.id) || claimed.has(label.id)) {
              throw new LabelWriteError(
                'unknown-label',
                `${label.id} is not a label of this account`,
              );
            }
            claimed.add(label.id);
          }
        }
        const resolved = input.labels.map((label) => {
          const level = label.level;
          if (label.id !== undefined) return { name: label.name, id: label.id, level };
          const byName = [...userLabels.values()].find(
            (row) => row.name === label.name && !claimed.has(row.id),
          );
          if (byName) claimed.add(byName.id);
          return { name: label.name, id: byName ? byName.id : null, level };
        });
        // A label deleted leaves the missions picking it (its picks go with it): each of
        // them gets a version, as every write of a mission's configuration does.
        const leaving = existing.filter((row) => row.builtin === null && !claimed.has(row.id));
        const leavingIds = new Set(leaving.map((row) => row.id));
        const holders = new Map<string, LabelHolder>();
        const heldLabels: string[] = [];
        for (const row of leaving) {
          const pickers = pickersOf.all(row.id);
          if (pickers.length > 0) heldLabels.push(row.name);
          for (const p of pickers) {
            // It reaches nothing on the account when every label it picks there leaves.
            const picks = picksOnAccount.all(p.mission_id, accountId);
            holders.set(p.mission_id, {
              id: p.mission_id,
              name: p.name,
              reaches_nothing: picks.every((pick) => leavingIds.has(pick.label_id)),
            });
          }
        }
        if (holders.size > 0 && input.confirmedBy === undefined) {
          throw new LabelHeldError(heldLabels, [...holders.values()]);
        }
        for (const row of leaving) deleteLabel.run(row.id);
        // Renames in two passes, so two labels may swap names under UNIQUE (account, name).
        const renamed = resolved.filter(
          (label): label is { name: string; id: string; level: string } =>
            label.id !== null && userLabels.get(label.id)?.name !== label.name,
        );
        for (const label of renamed) renameLabel.run(`~renaming~${label.id}`, label.id);
        for (const label of renamed) renameLabel.run(label.name, label.id);
        const idOf = new Map(
          existing.filter((row) => row.builtin !== null).map((row) => [row.name, row.id]),
        );
        for (const label of resolved) {
          const id = label.id ?? ctx.newId();
          if (label.id === null) {
            insertLabel.run(id, accountId, label.name, null, label.level, nowIso(ctx));
          } else if (userLabels.get(label.id)?.level !== label.level) {
            setLevel.run(label.level, label.id);
          }
          idOf.set(label.name, id);
        }
        const now = nowIso(ctx);
        for (const missionId of holders.keys()) {
          versions.recordSync(
            missionId,
            { cause: 'edit', author: { kind: 'person', userId: input.confirmedBy! } },
            now,
          );
        }
        const required = (name: string): string => {
          const id = idOf.get(name);
          if (id === undefined) {
            throw new LabelWriteError('unknown-label', `no label of the account is named ${name}`);
          }
          return id;
        };
        // A rule with no label sends to the Unsorted label of its type, made if the type is new.
        const unsorted = new Map(
          unsortedOfAccount.all(accountId).map((row) => [row.level, row.id] as const),
        );
        const labelTypes = new Set(input.labels.map((l) => l.level));
        const unsortedFor = (level: string | undefined): string => {
          const type =
            level ??
            (unsorted.size === 1 ? [...unsorted.keys()][0] : undefined) ??
            (unsorted.size === 0 && labelTypes.size === 1 ? [...labelTypes][0] : undefined);
          if (type === undefined) {
            throw new LabelWriteError(
              'unsorted-type',
              'a rule into Unsorted says which type it holds: the account has several, or none yet',
            );
          }
          const known = unsorted.get(type);
          if (known !== undefined) return known;
          const id = ctx.newId();
          insertLabel.run(id, accountId, `*unsorted:${type}`, 'unsorted', type, nowIso(ctx));
          unsorted.set(type, id);
          return id;
        };
        deleteRules.run(accountId);
        input.rules.forEach((rule, index) => {
          const id = ctx.newId();
          insertRule.run(
            id,
            accountId,
            index + 1,
            rule.label === null ? unsortedFor(rule.level) : required(rule.label),
            rule.operator,
            rule.future ?? 'auto',
            nowIso(ctx),
          );
          rule.conditions.forEach((c, i) =>
            insertCondition.run(id, i + 1, c.field, c.glob, c.negated ? 1 : 0),
          );
        });
        deleteRights.run(accountId);
        for (const right of input.rights) {
          insertRight.run(
            required(right.label),
            right.riskId,
            right.gate,
            right.quota,
            right.periodSeconds,
            right.rateLimit,
            right.rateWindowSeconds,
          );
        }
        // A one-call approval must not survive the removal (and re-addition) of the right it
        // was given under: each mission that held a right now gone loses its unused ones.
        const kept = new Set(input.rights.map((r) => `${idOf.get(r.label)}::${r.riskId}`));
        for (const row of heldBefore) {
          if (kept.has(`${row.label_id}::${row.risk_id}`)) continue;
          retireApprovals.run(now, row.mission_id, row.risk_id, row.risk_id);
        }
        return reads.sortingOf(accountId);
      });
    },
  };
}
