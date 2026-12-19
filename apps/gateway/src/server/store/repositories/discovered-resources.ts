/**
 * The writes a discovery or a creating call's answer makes on an account's resource rows
 * (`AccountsRepo.syncDiscoveredResources`, `upsertDiscoveredResources`), apart so that the
 * accounts repository stays within its size: a ref merged into the rows, a row marked stale.
 * Inside the caller's transaction.
 */

import type { DiscoveredResource, Iso } from '../types.ts';
import { parseJsonObject, toJson, type RepoContext } from './context.ts';

/** The columns of an existing row a merge reads. */
export interface MergedRow {
  readonly id: string;
  readonly display_name: string;
  readonly display_name_edited: number;
  readonly metadata_json: string | null;
}

export interface DiscoveryWrites {
  merge(accountId: string, r: DiscoveredResource, now: Iso, keepMetadata: boolean): string | null;
  /** Marks the row stale unless it was first seen after `graceCutoff`. */
  markStale(now: Iso, resourceId: string, graceCutoff: Iso): void;
}

export function createDiscoveryWrites(
  ctx: RepoContext,
  rowByRef: (accountId: string, ref: string) => MergedRow | undefined,
): DiscoveryWrites {
  const { db } = ctx;
  // The service label discovery gives an item: one at a time, among those read at discovery.
  const dropDiscoveryLabels = db.prepare<[string]>(
    `DELETE FROM account_label_items WHERE resource_id = ? AND label_id IN (
       SELECT l.id FROM account_labels l JOIN account_resources r ON r.account_id = l.account_id
       WHERE r.id = account_label_items.resource_id AND l.kind = 'service'
         AND l.read_from = 'discovery')`,
  );
  const giveDiscoveryLabel = db.prepare<[string, string, string]>(
    `INSERT OR IGNORE INTO account_label_items (label_id, resource_id)
     SELECT id, ? FROM account_labels
     WHERE account_id = ? AND name = ? AND kind = 'service' AND read_from = 'discovery'`,
  );
  const insertDiscovered = db.prepare<
    [string, string, string, string, string, string | null, string, number]
  >(
    `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at,
       metadata_json, first_seen_at, hidden)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  // The plugin's hidden hint, on a row whose users never hid nor showed it (migration 0034).
  const hintHidden = db.prepare<[number, string]>(
    'UPDATE account_resources SET hidden = ? WHERE id = ? AND hidden_edited = 0',
  );
  // A stale row that comes back counts as first seen again: the grace protects it anew.
  const updateDiscovered = db.prepare<[string, string, string | null, string, string]>(
    `UPDATE account_resources SET display_name = ?, discovered_at = ?,
       metadata_json = ?,
       first_seen_at = CASE WHEN stale_since IS NULL THEN first_seen_at ELSE ? END,
       stale_since = NULL
     WHERE id = ?`,
  );
  // A row first seen after the cut-off is within its grace: left as it is.
  const markStale = db.prepare<[string, string, string]>(
    `UPDATE account_resources SET stale_since = COALESCE(stale_since, ?)
     WHERE id = ? AND (first_seen_at IS NULL OR first_seen_at <= ?)`,
  );
  // The level a discovery or a creating call's answer gives (migration 0063).
  const setLevelStmt = db.prepare<[string | null, string]>(
    'UPDATE account_resources SET level = ? WHERE id = ?',
  );
  // Its parent and rule fields (migration 0080).
  const setParentStmt = db.prepare<[string | null, string]>(
    'UPDATE account_resources SET parent_ref = ? WHERE id = ?',
  );
  const setFieldsStmt = db.prepare<[string | null, string]>(
    'UPDATE account_resources SET fields_json = ? WHERE id = ?',
  );

  /**
   * One discovered ref merged into the account's rows (`syncDiscoveredResources`,
   * `upsertDiscoveredResources`): inserted, or refreshed with a user's edits kept.
   * `keepMetadata` merges the new service facts over the ones the row has instead of
   * replacing them (a creating call knows fewer facts than a discovery). Inside the
   * caller's transaction. The id of the row when it was inserted (first sight), else `null`.
   */
  function mergeDiscovered(
    accountId: string,
    r: DiscoveredResource,
    now: Iso,
    keepMetadata: boolean,
  ): string | null {
    const existing = rowByRef(accountId, r.ref);
    const giveDiscoveryFacts = (resourceId: string): void => {
      // Absent (a creating call's answer that says nothing of it) keeps the one it had.
      if (r.level !== undefined) setLevelStmt.run(r.level, resourceId);
      if (r.parentRef !== undefined) setParentStmt.run(r.parentRef, resourceId);
      if (r.fields !== undefined) setFieldsStmt.run(toJson(r.fields), resourceId);
      if (r.serviceLabel === undefined) return;
      dropDiscoveryLabels.run(resourceId);
      if (r.serviceLabel !== null) giveDiscoveryLabel.run(resourceId, accountId, r.serviceLabel);
    };
    if (!existing) {
      const id = ctx.newId();
      insertDiscovered.run(
        id,
        accountId,
        r.ref,
        r.displayName,
        now,
        toJson(r.metadata ?? null),
        now,
        r.hidden === true ? 1 : 0,
      );
      giveDiscoveryFacts(id);
      return id;
    }
    const known = keepMetadata
      ? parseJsonObject(existing.metadata_json, 'account_resources.metadata_json')
      : null;
    const metadata = known ? { ...known, ...(r.metadata ?? {}) } : (r.metadata ?? null);
    giveDiscoveryFacts(existing.id);
    updateDiscovered.run(
      existing.display_name_edited === 1 ? existing.display_name : r.displayName,
      now,
      toJson(metadata),
      now,
      existing.id,
    );
    // A discovery states the hint in full; a creating call's answer says nothing of it.
    if (!keepMetadata) hintHidden.run(r.hidden === true ? 1 : 0, existing.id);
    return null;
  }

  return {
    merge: mergeDiscovered,
    markStale(now, resourceId, graceCutoff) {
      markStale.run(now, resourceId, graceCutoff);
    },
  };
}
