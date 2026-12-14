/**
 * The rules an owner's labels become in the labels migration: a pattern read as ordered
 * boolean rules, and whether two rules may both catch a resource found later. Pure.
 */
import { patternGlobs } from '@vaubaan/shared/label-pattern';

import type { RuleCondition, RuleOperator } from '../../lib/labels/sorting.ts';

export interface DraftRule {
  readonly labelId: string | null;
  readonly operator: RuleOperator;
  readonly conditions: readonly RuleCondition[];
  /** Rules giving items by hand name existing identifiers: nothing found later matches. */
  readonly byHand: boolean;
}

export const cond = (field: string, glob: string, negated = false): RuleCondition => ({
  field,
  glob,
  negated,
});

/** The rules of one pattern: `a, b` is one OR; `!c` joins each positive glob by AND. */
export function rulesOfPattern(
  labelId: string,
  pattern: string,
  field: string,
): readonly DraftRule[] {
  const globs = patternGlobs(pattern);
  const kept = globs.filter((g) => !g.startsWith('!'));
  const left = globs
    .filter((g) => g.startsWith('!'))
    .map((g) => g.slice(1).trim())
    .filter((g) => g !== '');
  const not = left.map((g) => cond(field, g, true));
  if (kept.length === 0 && not.length === 0) return [];
  if (kept.length === 0) return [{ labelId, operator: 'and', conditions: not, byHand: false }];
  if (not.length === 0) {
    return [
      { labelId, operator: 'or', conditions: kept.map((g) => cond(field, g)), byHand: false },
    ];
  }
  return kept.map((g) => ({
    labelId,
    operator: 'and' as const,
    conditions: [cond(field, g), ...not],
    byHand: false,
  }));
}

/** Whether two globs may both match one value: exact for literals, safe (yes) beyond. */
export function globsMayMeet(a: string, b: string): boolean {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  const literal = (g: string) => !g.includes('*');
  const fits = (glob: string, value: string) => {
    const parts = glob.split('*');
    const first = parts[0] ?? '';
    const last = parts[parts.length - 1] ?? '';
    return value.startsWith(first) && value.endsWith(last) && value.length >= first.length;
  };
  if (literal(x) && literal(y)) return x === y;
  if (literal(x)) return fits(y, x);
  if (literal(y)) return fits(x, y);
  const [px = '', sx = ''] = [x.split('*')[0], x.split('*').at(-1)];
  const [py = '', sy = ''] = [y.split('*')[0], y.split('*').at(-1)];
  return (px.startsWith(py) || py.startsWith(px)) && (sx.endsWith(sy) || sy.endsWith(sx));
}

/** Whether a resource found later may match both rules (safe: yes when unsure). */
export function rulesMayMeet(a: DraftRule, b: DraftRule): boolean {
  if (a.byHand || b.byHand) return false;
  const positives = (r: DraftRule) => r.conditions.filter((c) => !c.negated);
  const pa = positives(a);
  const pb = positives(b);
  if (pa.length === 0 || pb.length === 0) return true;
  return pa.some((ca) => pb.some((cb) => ca.field !== cb.field || globsMayMeet(ca.glob, cb.glob)));
}

/** A Railway condition's environment form: its identifier or its name, else none. */
function railwayLaterGlob(c: RuleCondition): string | null {
  if (c.field === 'identifier') return `${c.glob}:*`;
  if (c.field === 'name') return `${c.glob}/*`;
  return null;
}

/**
 * The rules of an account, catching too what its resources become at the plugin's next
 * discovery (Lot 7, settled 2026-12-14: lose a little security, never break). A Railway
 * project becomes its environments (ref `project:environment`, name `project/environment`):
 * each condition naming a project gains that form, joined by OR — in the same rule when it
 * is an OR, in a rule of the same label right after it otherwise. An Outlook mailbox gains its
 * calendars (level `calendar`): the label the mailbox lands in catches them too, in the same
 * way. What the resources are today lands where it landed: the later forms match none of them.
 */
export function withLaterForms(
  service: string,
  draft: readonly DraftRule[],
  mailboxRule: number | null,
): DraftRule[] {
  if (service === 'railway') {
    return draft.flatMap((rule) => {
      const later = (c: RuleCondition) => {
        const glob = railwayLaterGlob(c);
        return glob === null ? c : { ...c, glob };
      };
      if (!rule.conditions.some((c) => railwayLaterGlob(c) !== null)) return [rule];
      if (rule.operator === 'or') {
        const added = rule.conditions.filter((c) => railwayLaterGlob(c) !== null);
        return [{ ...rule, conditions: [...rule.conditions, ...added.map(later)] }];
      }
      return [rule, { ...rule, conditions: rule.conditions.map(later) }];
    });
  }
  if (service === 'outlook' && mailboxRule !== null) {
    const calendars = cond('level', 'calendar');
    return draft.flatMap((rule, i) => {
      if (i !== mailboxRule || rule.labelId === null) return [rule];
      if (rule.operator === 'or') return [{ ...rule, conditions: [...rule.conditions, calendars] }];
      return [rule, { ...rule, operator: 'or' as const, conditions: [calendars] }];
    });
  }
  return [...draft];
}
