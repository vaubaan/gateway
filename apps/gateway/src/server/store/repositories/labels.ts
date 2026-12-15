/**
 * The service labels and Gmail's correspondent labels of an account (migrations 0048,
 * 0051; spec §0 Service label, §2.3, §4.4).
 *
 * A service label is created from its plugin's declaration (`ensureServiceLabels`) and
 * never changed by the owner; a user label is the owner's correspondent label, given to the
 * identifiers matching its pattern and/or written by hand (`correspondents.ts`).
 *
 * `createLabelReads` gives the synchronous reads the other repositories use inside their
 * own transactions (the accounts repository labels the items it reads); `createLabelsRepo`
 * is the owner's writer.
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
import type { AccountLabelRecord, Iso } from '../types.ts';
import { isUniqueViolation, nowIso, parseEnum, placeholders, type RepoContext } from './context.ts';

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

/** The synchronous reads of labels, for use inside another repository's transaction. */
export interface LabelReads {
  /** The account's labels, service labels first, then by name, each with its items. */
  labelsOf(accountId: string): AccountLabelRecord[];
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
   * Deletes a user label, its items and its identifiers. No mission holds one: a mission
   * names a correspondent label in its permission lines, which `correspondents.ts` checks
   * first. `LabelWriteError` `unknown-label` or `service-label`.
   */
  deleteUserLabel(accountId: string, labelId: string): Promise<void>;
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
  /**
   * The old holdings (0048, read by nothing but `migrate-labels`, dropped in the release after
   * this one, P679) point at a label with no ON DELETE: a label they still name could not be
   * deleted. They let it go first, as the old editor did, a holding keeping its named items.
   */
  const releaseOldHoldings = db.prepare<[string]>(
    'UPDATE mission_holdings SET label_id = NULL WHERE label_id = ?',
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

    async deleteUserLabel(accountId, labelId) {
      withImmediateTransaction(db, () => {
        requireUserLabel(accountId, labelId);
        releaseOldHoldings.run(labelId);
        deleteLabel.run(labelId);
      });
    },
  };
}
