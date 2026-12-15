/**
 * How the labels migration's report reads a period, a right, a rule and a label. Pure.
 */
import type { SortingRule } from '../../lib/labels/sorting.ts';

import type { Rights } from './rights.ts';
import { ACCOUNT_LABEL_NAME, OPEN_LABEL_NAME, type Reversibility } from './types.ts';

export function periodWords(seconds: number): string {
  if (seconds === 86_400) return 'per day';
  if (seconds === 3_600) return 'per hour';
  if (seconds === 604_800) return 'per week';
  if (seconds % 86_400 === 0) return `per ${seconds / 86_400} days`;
  if (seconds % 3_600 === 0) return `per ${seconds / 3_600} hours`;
  return `per ${seconds} s`;
}

export function rightWords(riskId: string, r: Rights, reversibility: Reversibility | null): string {
  const undo =
    reversibility === 'irreversible'
      ? ', cannot be undone'
      : reversibility === 'costly'
        ? ', costly to undo'
        : '';
  return `${riskId}: ${r.gate === 'auto' ? 'automatic' : 'asks first'}, ${r.quota} ${periodWords(r.periodSeconds)}, at most ${r.rateLimit} every ${r.rateWindowSeconds} s${undo}`;
}

/**
 * How a right a mission had on a label now runs more freely, or `null`: "now automatic (was
 * ask first), now 50 per day (was 5)". The most permissive merge only ever raises.
 */
export function raiseWords(was: Rights, now: Rights): string | null {
  const parts: string[] = [];
  if (was.gate === 'approval' && now.gate === 'auto') parts.push('now automatic (was ask first)');
  if (now.quota > was.quota || now.periodSeconds < was.periodSeconds) {
    const wasPeriod =
      now.periodSeconds === was.periodSeconds ? '' : ` ${periodWords(was.periodSeconds)}`;
    parts.push(`now ${now.quota} ${periodWords(now.periodSeconds)} (was ${was.quota}${wasPeriod})`);
  }
  if (now.rateLimit > was.rateLimit || now.rateWindowSeconds < was.rateWindowSeconds) {
    parts.push(
      `now at most ${now.rateLimit} every ${now.rateWindowSeconds} s (was ${was.rateLimit} every ${was.rateWindowSeconds} s)`,
    );
  }
  return parts.length === 0 ? null : parts.join(', ');
}

export function ruleWords(rule: SortingRule, names: ReadonlyMap<string, string>): string {
  const joined = rule.conditions
    .map((c) => `${c.negated ? 'not ' : ''}${c.field} ${c.glob}`)
    .join(rule.operator === 'and' ? ' AND ' : ' OR ');
  const to = rule.labelId === null ? 'no label' : (names.get(rule.labelId) ?? rule.labelId);
  return `${joined} → ${to}`;
}

export const display = (name: string) =>
  name === ACCOUNT_LABEL_NAME ? 'account' : name === OPEN_LABEL_NAME ? 'open' : name;
