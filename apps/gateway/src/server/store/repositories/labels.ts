/**
 * Labels and rules of an account (migration 0048; spec §0 Label, Service label, User label,
 * Rule; intent scope-a-mission-with-my-own-labels).
 *
 * A service label is created from its plugin's declaration (`ensureServiceLabels`) and
 * never changed by the owner; a user label is the owner's, given to the items matching
 * its pattern and/or by hand. A rule names the labels a mission never holds two of.
 *
 * `createLabelReads` gives the synchronous reads the other repositories use inside their
 * own transactions (the accounts repository labels the items it reads, the missions
 * repository checks the rules of a mission it saves); `createLabelsRepo` is the
 * owner's writer.
 */
import {
  LABEL_KINDS,
  LABEL_PATTERN_TARGETS,
  SERVICE_LABEL_SOURCES,
  type LabelPatternTarget,
  type ServiceLabelSource,
} from '../../../lib/labels/labels.ts';
import { withImmediateTransaction, type StoreDb } from '../db.ts';
import { LabelWriteError, NotFoundError } from '../errors.ts';
import type { AccountLabelRecord, AccountRuleRecord, Iso } from '../types.ts';
import { isUniqueViolation, nowIso, parseEnum, placeholders, type RepoContext } from './context.ts';
import { createVersionPrimitives } from './mission-versions.ts';

interface LabelRow {
  id: string;
  account_id: string;
  level: string;
  name: string;
  kind: string;
  word: string | null;
  read_from: string | null;
  pattern: string | null;
  pattern_on: string | null;
  created_at: string;
}

const LABEL_COLUMNS =
  'id, account_id, level, name, kind, word, read_from, pattern, pattern_on, created_at';

/** The synchronous reads of labels and rules, for use inside another repository's transaction. */
export interface LabelReads {
  /** The account's labels, service labels first, then by name, each with its items. */
  labelsOf(accountId: string): AccountLabelRecord[];
  /** The account's rules, oldest first, each with the names of its labels. */
  rulesOf(accountId: string): AccountRuleRecord[];
  /** The id of the account's label of that name, or `null`. */
  labelIdOf(accountId: string, name: string): string | null;
}

export function createLabelReads(db: StoreDb): LabelReads {
  const labelsStmt = db.prepare<[string], LabelRow>(
    `SELECT ${LABEL_COLUMNS} FROM account_labels WHERE account_id = ?
     ORDER BY CASE kind WHEN 'service' THEN 0 ELSE 1 END, name`,
  );
  const itemsStmt = db.prepare<[string], { label_id: string; resource_id: string }>(
    `SELECT i.label_id, i.resource_id FROM account_label_items i
       JOIN account_labels l ON l.id = i.label_id
     WHERE l.account_id = ? ORDER BY i.resource_id`,
  );
  const rulesStmt = db.prepare<[string], { id: string; created_at: string }>(
    'SELECT id, created_at FROM account_rules WHERE account_id = ? ORDER BY created_at, id',
  );
  const ruleLabelsStmt = db.prepare<[string], { rule_id: string; label_id: string; name: string }>(
    `SELECT rl.rule_id, rl.label_id, l.name FROM account_rule_labels rl
       JOIN account_labels l ON l.id = rl.label_id
       JOIN account_rules r ON r.id = rl.rule_id
     WHERE r.account_id = ? ORDER BY l.name`,
  );
  const labelIdStmt = db.prepare<[string, string], { id: string }>(
    'SELECT id FROM account_labels WHERE account_id = ? AND name = ?',
  );
  const identifiersStmt = db.prepare<[string], { label_id: string; identifier: string }>(
    `SELECT i.label_id, i.identifier FROM account_label_identifiers i
       JOIN account_labels l ON l.id = i.label_id
     WHERE l.account_id = ? ORDER BY i.identifier`,
  );

  return {
    labelsOf(accountId) {
      const items = new Map<string, string[]>();
      for (const row of itemsStmt.all(accountId)) {
        items.set(row.label_id, [...(items.get(row.label_id) ?? []), row.resource_id]);
      }
      const identifiers = new Map<string, string[]>();
      for (const row of identifiersStmt.all(accountId)) {
        identifiers.set(row.label_id, [...(identifiers.get(row.label_id) ?? []), row.identifier]);
      }
      return labelsStmt
        .all(accountId)
        .map((row) => labelRecord(row, items.get(row.id) ?? [], identifiers.get(row.id) ?? []));
    },
    rulesOf(accountId) {
      const members = ruleLabelsStmt.all(accountId);
      return rulesStmt.all(accountId).map((rule) => {
        const own = members.filter((m) => m.rule_id === rule.id);
        return {
          id: rule.id,
          accountId,
          labels: own.map((m) => m.name),
          labelIds: own.map((m) => m.label_id),
          createdAt: rule.created_at,
        };
      });
    },
    labelIdOf(accountId, name) {
      return labelIdStmt.get(accountId, name)?.id ?? null;
    },
  };
}

function labelRecord(
  row: LabelRow,
  itemIds: readonly string[],
  identifiers: readonly string[],
): AccountLabelRecord {
  const kind = parseEnum(LABEL_KINDS, row.kind, 'account_labels.kind');
  return {
    id: row.id,
    accountId: row.account_id,
    level: row.level,
    name: row.name,
    kind,
    word: row.word,
    readFrom:
      row.read_from === null
        ? null
        : parseEnum(SERVICE_LABEL_SOURCES, row.read_from, 'account_labels.read_from'),
    pattern:
      row.pattern === null || row.pattern_on === null
        ? null
        : {
            glob: row.pattern,
            on: parseEnum(LABEL_PATTERN_TARGETS, row.pattern_on, 'account_labels.pattern_on'),
          },
    itemIds,
    identifiers,
    createdAt: row.created_at,
  };
}

/** A service label as its plugin declares it (`PathServiceLabel`). */
export interface DeclaredServiceLabel {
  readonly name: string;
  readonly level: string;
  readonly word?: string | null;
  readonly readFrom: ServiceLabelSource;
}

/** A user label as the owner writes it. */
export interface UserLabelInput {
  readonly accountId: string;
  readonly level: string;
  readonly name: string;
  readonly pattern: { readonly glob: string; readonly on: LabelPatternTarget } | null;
  /** The items given the label by hand: ids of the account's resources. */
  readonly itemIds: readonly string[];
  /** At a level whose items are never listed: the identifiers given it by hand. */
  readonly identifiers?: readonly string[];
}

/** What the owner changes of a user label; an absent field stays. */
export interface UserLabelChange {
  readonly name?: string;
  readonly pattern?: { readonly glob: string; readonly on: LabelPatternTarget } | null;
  readonly itemIds?: readonly string[];
  readonly identifiers?: readonly string[];
}

/** A mission that holds a label now and later. */
export interface LabelHolder {
  readonly missionId: string;
  readonly holdingId: string;
}

export interface LabelsRepo extends LabelReads {
  /**
   * Creates the service labels the plugin declares that the account does not have yet,
   * and brings the word and the source of the existing ones to the declaration. Never
   * deletes one. Idempotent.
   */
  ensureServiceLabels(accountId: string, declared: readonly DeclaredServiceLabel[]): Promise<void>;
  getLabel(accountId: string, labelId: string): Promise<AccountLabelRecord | null>;
  /** `LabelWriteError` `name-taken` or `unknown-item`. */
  createUserLabel(input: UserLabelInput): Promise<AccountLabelRecord>;
  /** `LabelWriteError` `unknown-label`, `service-label`, `name-taken` or `unknown-item`. */
  updateUserLabel(
    accountId: string,
    labelId: string,
    change: UserLabelChange,
  ): Promise<AccountLabelRecord>;
  /**
   * Deletes a user label and the rules that name it, taking it out of every holding that
   * holds it (ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment
   * 2026-12-12): a holding keeps its named items and its permissions, and one that held
   * only the label reaches nothing until its mission is edited. Each mission changed gets
   * a version, an `edit` by `byUserId`. Returns the ids of those missions.
   * `LabelWriteError` `unknown-label` or `service-label`.
   */
  deleteUserLabel(
    accountId: string,
    labelId: string,
    byUserId: string,
  ): Promise<{ readonly missionIds: readonly string[] }>;
  /** The missions holding the label now and later, by holding. */
  holdersOf(labelId: string): Promise<LabelHolder[]>;
  /** A rule over these labels of the account (two or more). `unknown-label` otherwise. */
  createRule(accountId: string, labelIds: readonly string[]): Promise<AccountRuleRecord>;
  /** `NotFoundError` when the account has no such rule. */
  deleteRule(accountId: string, ruleId: string): Promise<void>;
}

export function createLabelsRepo(ctx: RepoContext): LabelsRepo {
  const { db } = ctx;
  const reads = createLabelReads(db);
  const byIdStmt = db.prepare<[string, string], LabelRow>(
    `SELECT ${LABEL_COLUMNS} FROM account_labels WHERE account_id = ? AND id = ?`,
  );
  const insertLabel = db.prepare<
    [
      string,
      string,
      string,
      string,
      string,
      string | null,
      string | null,
      string | null,
      string | null,
      Iso,
    ]
  >(
    `INSERT INTO account_labels (id, account_id, level, name, kind, word, read_from, pattern,
       pattern_on, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const refreshService = db.prepare<[string | null, string, string, string]>(
    `UPDATE account_labels SET word = ?, read_from = ?
     WHERE account_id = ? AND name = ? AND kind = 'service'`,
  );
  const updateLabel = db.prepare<[string, string | null, string | null, string]>(
    'UPDATE account_labels SET name = ?, pattern = ?, pattern_on = ? WHERE id = ?',
  );
  const deleteItems = db.prepare<[string]>('DELETE FROM account_label_items WHERE label_id = ?');
  const deleteIdentifiers = db.prepare<[string]>(
    'DELETE FROM account_label_identifiers WHERE label_id = ?',
  );
  const insertIdentifier = db.prepare<[string, string]>(
    'INSERT OR IGNORE INTO account_label_identifiers (label_id, identifier) VALUES (?, ?)',
  );
  const insertItem = db.prepare<[string, string]>(
    'INSERT OR IGNORE INTO account_label_items (label_id, resource_id) VALUES (?, ?)',
  );
  const deleteLabel = db.prepare<[string]>('DELETE FROM account_labels WHERE id = ?');
  const releaseHoldings = db.prepare<[string]>(
    'UPDATE mission_holdings SET label_id = NULL WHERE label_id = ?',
  );
  const versions = createVersionPrimitives(ctx);
  const holders = db.prepare<[string], { mission_id: string; id: string }>(
    'SELECT mission_id, id FROM mission_holdings WHERE label_id = ? ORDER BY mission_id, position',
  );
  const insertRule = db.prepare<[string, string, Iso]>(
    'INSERT INTO account_rules (id, account_id, created_at) VALUES (?, ?, ?)',
  );
  const insertRuleLabel = db.prepare<[string, string]>(
    'INSERT OR IGNORE INTO account_rule_labels (rule_id, label_id) VALUES (?, ?)',
  );
  const rulesNaming = db.prepare<[string], { rule_id: string }>(
    'SELECT rule_id FROM account_rule_labels WHERE label_id = ?',
  );
  const deleteRuleStmt = db.prepare<[string, string]>(
    'DELETE FROM account_rules WHERE account_id = ? AND id = ?',
  );

  function itemsOfAccount(accountId: string, ids: readonly string[]): void {
    if (ids.length === 0) return;
    const found = db
      .prepare<string[], { id: string }>(
        `SELECT id FROM account_resources WHERE account_id = ? AND id IN (${placeholders(ids.length)})`,
      )
      .all(accountId, ...ids);
    if (found.length !== new Set(ids).size) {
      throw new LabelWriteError('unknown-item', 'an item given by hand is not one of the account');
    }
  }

  function requireUserLabel(accountId: string, labelId: string): LabelRow {
    const row = byIdStmt.get(accountId, labelId);
    if (!row) throw new LabelWriteError('unknown-label', `no label ${labelId} on this account`);
    if (row.kind === 'service') {
      throw new LabelWriteError(
        'service-label',
        `"${row.name}" is the service's own label: its owner cannot change it`,
      );
    }
    return row;
  }

  function nameTaken(name: string): LabelWriteError {
    return new LabelWriteError('name-taken', `the account already has a label "${name}"`);
  }

  function readLabel(accountId: string, labelId: string): AccountLabelRecord {
    const found = reads.labelsOf(accountId).find((label) => label.id === labelId);
    if (!found) throw new NotFoundError('account_label', labelId);
    return found;
  }

  return {
    ...reads,

    async ensureServiceLabels(accountId, declared) {
      withImmediateTransaction(db, () => {
        const now = nowIso(ctx);
        for (const label of declared) {
          const existing = reads.labelIdOf(accountId, label.name);
          if (existing === null) {
            insertLabel.run(
              ctx.newId(),
              accountId,
              label.level,
              label.name,
              'service',
              label.word ?? null,
              label.readFrom,
              null,
              null,
              now,
            );
          } else {
            refreshService.run(label.word ?? null, label.readFrom, accountId, label.name);
          }
        }
      });
    },

    async getLabel(accountId, labelId) {
      return reads.labelsOf(accountId).find((label) => label.id === labelId) ?? null;
    },

    async createUserLabel(input) {
      const id = ctx.newId();
      withImmediateTransaction(db, () => {
        itemsOfAccount(input.accountId, input.itemIds);
        try {
          insertLabel.run(
            id,
            input.accountId,
            input.level,
            input.name,
            'user',
            null,
            null,
            input.pattern?.glob ?? null,
            input.pattern?.on ?? null,
            nowIso(ctx),
          );
        } catch (err) {
          if (isUniqueViolation(err)) throw nameTaken(input.name);
          throw err;
        }
        for (const item of input.itemIds) insertItem.run(id, item);
        for (const identifier of input.identifiers ?? []) insertIdentifier.run(id, identifier);
      });
      return readLabel(input.accountId, id);
    },

    async updateUserLabel(accountId, labelId, change) {
      withImmediateTransaction(db, () => {
        const row = requireUserLabel(accountId, labelId);
        if (change.itemIds !== undefined) itemsOfAccount(accountId, change.itemIds);
        const pattern =
          change.pattern === undefined
            ? row.pattern === null || row.pattern_on === null
              ? null
              : { glob: row.pattern, on: row.pattern_on }
            : change.pattern;
        try {
          updateLabel.run(
            change.name ?? row.name,
            pattern?.glob ?? null,
            pattern?.on ?? null,
            labelId,
          );
        } catch (err) {
          if (isUniqueViolation(err)) throw nameTaken(change.name ?? row.name);
          throw err;
        }
        if (change.itemIds !== undefined) {
          deleteItems.run(labelId);
          for (const item of change.itemIds) insertItem.run(labelId, item);
        }
        if (change.identifiers !== undefined) {
          deleteIdentifiers.run(labelId);
          for (const identifier of change.identifiers) insertIdentifier.run(labelId, identifier);
        }
      });
      return readLabel(accountId, labelId);
    },

    async deleteUserLabel(accountId, labelId, byUserId) {
      return withImmediateTransaction(db, () => {
        requireUserLabel(accountId, labelId);
        const missionIds = [...new Set(holders.all(labelId).map((row) => row.mission_id))];
        releaseHoldings.run(labelId);
        for (const { rule_id: ruleId } of rulesNaming.all(labelId)) {
          deleteRuleStmt.run(accountId, ruleId);
        }
        deleteLabel.run(labelId);
        const now = nowIso(ctx);
        for (const missionId of missionIds) {
          versions.recordSync(
            missionId,
            { cause: 'edit', author: { kind: 'person', userId: byUserId } },
            now,
          );
        }
        return { missionIds };
      });
    },

    async holdersOf(labelId) {
      return holders.all(labelId).map((row) => ({ missionId: row.mission_id, holdingId: row.id }));
    },

    async createRule(accountId, labelIds) {
      const id = ctx.newId();
      withImmediateTransaction(db, () => {
        const known = new Set(reads.labelsOf(accountId).map((label) => label.id));
        const distinct = [...new Set(labelIds)];
        if (distinct.length < 2 || distinct.some((labelId) => !known.has(labelId))) {
          throw new LabelWriteError(
            'unknown-label',
            'a rule keeps apart two labels or more of the account',
          );
        }
        insertRule.run(id, accountId, nowIso(ctx));
        for (const labelId of distinct) insertRuleLabel.run(id, labelId);
      });
      const created = reads.rulesOf(accountId).find((rule) => rule.id === id);
      if (!created) throw new NotFoundError('account_rule', id);
      return created;
    },

    async deleteRule(accountId, ruleId) {
      const result = deleteRuleStmt.run(accountId, ruleId);
      if (result.changes === 0) throw new NotFoundError('account_rule', ruleId);
    },
  };
}
