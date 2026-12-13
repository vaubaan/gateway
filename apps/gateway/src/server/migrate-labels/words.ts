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

export function ruleWords(rule: SortingRule, names: ReadonlyMap<string, string>): string {
  const joined = rule.conditions
    .map((c) => `${c.negated ? 'not ' : ''}${c.field} ${c.glob}`)
    .join(rule.operator === 'and' ? ' AND ' : ' OR ');
  const to = rule.labelId === null ? 'no label' : (names.get(rule.labelId) ?? rule.labelId);
  return `${joined} → ${to}`;
}

export const display = (name: string) =>
  name === ACCOUNT_LABEL_NAME ? 'account' : name === OPEN_LABEL_NAME ? 'open' : name;
