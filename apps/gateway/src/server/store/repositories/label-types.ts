/**
 * The start step that gives each label one resource type, as the store writes it (intent
 * "Keep each label to one resource type"; the plan is `planLabelTypes`,
 * `server/accounts/label-types.ts`, pure): in one transaction, a filled or typed label's type
 * set, and a
 * split label's type set and its twins made, each with a copy of its rules right below the
 * rule copied, its rights, its pickers (each mission then getting a version), the counters
 * of what each mission already used through the label (so its remaining limit is the same on
 * each twin), and the holds of the resources of the twin's type.
 */
import type { AccountLabelTypes } from '../../accounts/label-types.ts';
import { withImmediateTransaction } from '../db.ts';
import { nowIso, type RepoContext } from './context.ts';
import { createVersionPrimitives } from './mission-versions.ts';

export interface LabelTypesRepo {
  apply(plan: AccountLabelTypes): void;
  /**
   * Writes `level` on every resource of the account stored without one, stale ones included
   * (a plugin granting that one level); returns how many.
   */
  typeResources(accountId: string, level: string): number;
}

export function createLabelTypesRepo(ctx: RepoContext): LabelTypesRepo {
  const { db } = ctx;
  const typeResources = db.prepare<[string, string]>(
    'UPDATE account_resources SET level = ? WHERE account_id = ? AND level IS NULL',
  );
  return {
    typeResources(accountId, level) {
      return typeResources.run(level, accountId).changes;
    },
    apply(plan) {
      const versions = createVersionPrimitives(ctx);
      const setLevel = db.prepare<[string, string, string]>(
        'UPDATE labels SET level = ? WHERE id = ? AND account_id = ?',
      );
      const insertLabel = db.prepare<[string, string, string, string, string]>(
        'INSERT INTO labels (id, account_id, name, builtin, level, created_at) VALUES (?, ?, ?, NULL, ?, ?)',
      );
      const rulesOf = db.prepare<[string], { id: string; label_id: string | null }>(
        'SELECT id, label_id FROM label_rules WHERE account_id = ? ORDER BY position, id',
      );
      const setPosition = db.prepare<[number, string]>(
        'UPDATE label_rules SET position = ? WHERE id = ?',
      );
      const copyRule = db.prepare<[string, number, string, string, string]>(
        `INSERT INTO label_rules (id, account_id, position, label_id, operator, future, created_at)
         SELECT ?, account_id, ?, ?, operator, future, ? FROM label_rules WHERE id = ?`,
      );
      const copyConditions = db.prepare<[string, string]>(
        `INSERT INTO label_rule_conditions (rule_id, position, field, glob, negated)
         SELECT ?, position, field, glob, negated FROM label_rule_conditions WHERE rule_id = ?`,
      );
      const copyRights = db.prepare<[string, string]>(
        `INSERT INTO label_rights (label_id, risk_id, gate, quota, period_seconds, rate_limit,
           rate_window_seconds)
         SELECT ?, risk_id, gate, quota, period_seconds, rate_limit, rate_window_seconds
         FROM label_rights WHERE label_id = ?`,
      );
      const pickers = db.prepare<[string], { mission_id: string }>(
        'SELECT DISTINCT mission_id FROM mission_labels WHERE label_id = ?',
      );
      const copyPicks = db.prepare<[string, string]>(
        `INSERT OR IGNORE INTO mission_labels (mission_id, account_id, label_id)
         SELECT mission_id, account_id, ? FROM mission_labels WHERE label_id = ?`,
      );
      // What a mission used through the label counts on each twin, in the same period: its
      // remaining limit stays what it was.
      const copyCounters = db.prepare<[string, string]>(
        `INSERT INTO mission_log_counters
           (mission_log_id, holding_id, risk_id, period_start, consumed)
         SELECT mission_log_id, ?, risk_id, period_start, consumed
         FROM mission_log_counters WHERE holding_id = ?`,
      );
      const moveHolds = db.prepare<[string, string, string]>(
        `UPDATE resource_holds SET label_id = ? WHERE label_id = ? AND resource_id IN
           (SELECT id FROM account_resources WHERE level = ?)`,
      );
      withImmediateTransaction(db, () => {
        const now = nowIso(ctx);
        const { accountId } = plan;
        for (const label of [...plan.filled, ...plan.typed]) {
          setLevel.run(label.level, label.labelId, accountId);
        }
        const twinsOf = new Map<string, string[]>();
        const touched = new Set<string>();
        for (const label of plan.split) {
          setLevel.run(label.level, label.labelId, accountId);
          const ids: string[] = [];
          for (const twin of label.twins) {
            const id = ctx.newId();
            insertLabel.run(id, accountId, twin.name, twin.level, now);
            copyRights.run(id, label.labelId);
            copyPicks.run(id, label.labelId);
            copyCounters.run(id, label.labelId);
            moveHolds.run(id, label.labelId, twin.level);
            ids.push(id);
          }
          for (const p of pickers.all(label.labelId)) touched.add(p.mission_id);
          twinsOf.set(label.labelId, ids);
        }
        // The rules in their order, each copy of a split label's rule right below it.
        let position = 0;
        for (const rule of rulesOf.all(accountId)) {
          position += 1;
          setPosition.run(position, rule.id);
          for (const twin of rule.label_id === null ? [] : (twinsOf.get(rule.label_id) ?? [])) {
            position += 1;
            const id = ctx.newId();
            copyRule.run(id, position, twin, now, rule.id);
            copyConditions.run(id, rule.id);
          }
        }
        for (const missionId of touched) {
          versions.recordSync(missionId, { cause: 'edit', author: { kind: 'gateway' } }, now);
        }
      });
    },
  };
}
