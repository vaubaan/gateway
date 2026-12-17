/**
 * The resource tree's start steps 3 and 4 as the store holds them (handbook labels-migration,
 * "After the move: the resource tree's start steps"): what the planner reads (`snapshot`) and
 * the writing of its plan (`apply`), in one transaction. The plan itself is `planResourceTree`
 * (`server/resource-tree/plan.ts`), pure.
 *
 * This is the one reader of migration 0064's "open" left out and its held labels: the fold
 * deletes every "open" and every untick, and nothing else reads them since.
 */
import type { RiskId } from '@vaubaan/shared';

import type { TreePlan, TreeSnapshot } from '../../resource-tree/plan.ts';
import { withImmediateTransaction, type StoreDb } from '../db.ts';
import { nowIso, type RepoContext } from './context.ts';
import { createVersionPrimitives } from './mission-versions.ts';

export interface ResourceTreeRepo {
  snapshot(): TreeSnapshot;
  /** Writes the plan: rights, picks with their versions, the fold, the carry rules run. */
  apply(plan: TreePlan): void;
}

export function createResourceTreeRepo(ctx: RepoContext): ResourceTreeRepo {
  const { db } = ctx;
  return {
    snapshot: () => readTreeSnapshot(db),

    apply(plan) {
      // Prepared here, not at open: a store opened on older migrations (tests) has no such table.
      const versions = createVersionPrimitives(ctx);
      const upsertRight = db.prepare<[string, RiskId, string, number, number, number, number]>(
        `INSERT INTO label_rights (label_id, risk_id, gate, quota, period_seconds, rate_limit,
           rate_window_seconds) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (label_id, risk_id) DO UPDATE SET gate = excluded.gate,
           quota = excluded.quota, period_seconds = excluded.period_seconds,
           rate_limit = excluded.rate_limit, rate_window_seconds = excluded.rate_window_seconds`,
      );
      const insertPick = db.prepare<[string, string, string]>(
        'INSERT OR IGNORE INTO mission_labels (mission_id, account_id, label_id) VALUES (?, ?, ?)',
      );
      const openBecomesRoot = db.prepare<[string]>(
        "UPDATE labels SET name = '*root', builtin = 'account', level = 'root' WHERE id = ?",
      );
      const repointRequests = db.prepare<[string, string]>(
        'UPDATE requests SET label_id = ? WHERE label_id = ?',
      );
      const repointRefusals = db.prepare<[string, string]>(
        'UPDATE permission_refusals SET label_id = ? WHERE label_id = ?',
      );
      const dropCounters = db.prepare<[string]>(
        'DELETE FROM mission_label_counters WHERE label_id = ?',
      );
      const deleteLabel = db.prepare<[string]>('DELETE FROM labels WHERE id = ?');
      const recordRan = db.prepare<[string, string, string]>(
        'INSERT OR IGNORE INTO resource_tree_carries (service, risk_id, ran_at) VALUES (?, ?, ?)',
      );
      withImmediateTransaction(db, () => {
        const now = nowIso(ctx);
        const touched = new Set<string>();
        for (const account of plan.accounts) {
          // The open row becomes root first when the account has none: its rights stay on it.
          if (account.fold !== null && account.fold.rootId === null) {
            openBecomesRoot.run(account.fold.openId);
          }
          for (const change of account.rights) {
            const r = change.after;
            upsertRight.run(
              change.labelId,
              change.riskId,
              r.gate,
              r.quota,
              r.periodSeconds,
              r.rateLimit,
              r.rateWindowSeconds,
            );
          }
          for (const pick of account.picks) {
            insertPick.run(pick.missionId, account.accountId, pick.labelId);
            touched.add(pick.missionId);
          }
          if (account.fold !== null && account.fold.rootId !== null) {
            const { openId, rootId } = account.fold;
            repointRequests.run(rootId, openId);
            repointRefusals.run(rootId, openId);
            // A quota restarted widens, never narrows.
            dropCounters.run(openId);
            deleteLabel.run(openId);
          }
        }
        // "open" is gone: its unticks mean nothing any more.
        db.prepare('DELETE FROM mission_open_left_out').run();
        for (const missionId of touched) {
          versions.recordSync(missionId, { cause: 'edit', author: { kind: 'gateway' } }, now);
        }
        for (const rule of plan.ran) recordRan.run(rule.service, rule.riskId, now);
      });
    },
  };
}

/** What the planner reads, from any store handle (the start's, or the dry run's copy). */
export function readTreeSnapshot(db: StoreDb): TreeSnapshot {
  return {
    accounts: db
      .prepare<[], { id: string; service: string }>('SELECT id, service FROM accounts ORDER BY id')
      .all(),
    labels: db
      .prepare<
        [],
        {
          id: string;
          account_id: string;
          name: string;
          builtin: 'account' | 'open' | null;
          level: string | null;
        }
      >('SELECT id, account_id, name, builtin, level FROM labels ORDER BY created_at, id')
      .all()
      .map((l) => ({
        id: l.id,
        accountId: l.account_id,
        name: l.name,
        builtin: l.builtin,
        level: l.level,
      })),
    rights: db
      .prepare<
        [],
        {
          label_id: string;
          risk_id: string;
          gate: 'auto' | 'approval';
          quota: number;
          period_seconds: number;
          rate_limit: number;
          rate_window_seconds: number;
        }
      >('SELECT * FROM label_rights ORDER BY label_id, risk_id')
      .all()
      .map((r) => ({
        labelId: r.label_id,
        riskId: r.risk_id,
        gate: r.gate,
        quota: r.quota,
        periodSeconds: r.period_seconds,
        rateLimit: r.rate_limit,
        rateWindowSeconds: r.rate_window_seconds,
      })),
    picks: db
      .prepare<[], { mission_id: string; label_id: string }>(
        `SELECT p.mission_id, p.label_id FROM mission_labels p
           JOIN missions m ON m.id = p.mission_id
         WHERE m.status <> 'revoked' ORDER BY p.mission_id, p.label_id`,
      )
      .all()
      .map((p) => ({ missionId: p.mission_id, labelId: p.label_id })),
    holdingOpen: db
      .prepare<[], { mission_id: string; label_id: string }>(
        `SELECT h.mission_id, h.label_id FROM mission_held_labels h
           JOIN labels l ON l.id = h.label_id AND l.builtin = 'open'
           JOIN missions m ON m.id = h.mission_id
         WHERE m.status <> 'revoked' ORDER BY h.mission_id`,
      )
      .all()
      .map((p) => ({ missionId: p.mission_id, labelId: p.label_id })),
    missionNames: new Map(
      db
        .prepare<[], { id: string; name: string }>('SELECT id, name FROM missions')
        .all()
        .map((m) => [m.id, m.name] as const),
    ),
    accountNames: new Map(
      db
        .prepare<[], { id: string; display_name: string }>('SELECT id, display_name FROM accounts')
        .all()
        .map((a) => [a.id, a.display_name] as const),
    ),
    liveResources: db
      .prepare<[], { account_id: string; ref: string }>(
        'SELECT account_id, ref FROM account_resources WHERE stale_since IS NULL ORDER BY ref',
      )
      .all()
      .map((r) => ({ accountId: r.account_id, ref: r.ref })),
    ran: new Set(
      db
        .prepare<[], { service: string; risk_id: string }>(
          'SELECT service, risk_id FROM resource_tree_carries',
        )
        .all()
        .map((r) => `${r.service}|${r.risk_id}`),
    ),
  };
}
