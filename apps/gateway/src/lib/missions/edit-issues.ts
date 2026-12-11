/**
 * Which issues of the creation's preview bind an edit (ADR mission-editable-after-issuance,
 * its table): an issue about a set the edit keeps counts only when it is about what the edit
 * moves on that set or its account. Pure; `judgeEdit` (`mission-edit.ts`) reads it.
 */
import type { RiskId } from '@vaubaan/shared';

import type { MissionSnapshotSet } from './mission-edit';
import type { PreviewIssue } from './model';

/** The resource issues a creation names its resources in. */
const RESOURCE_ISSUES = new Set(['resource-not-in-account', 'resource-stale', 'resource-self']);
/** The issues about the lines of an account's policy. */
const LINE_ISSUES = new Set([
  'unknown-risk',
  'duplicate-risk',
  'exceeds-authority',
  'unresolvable-label',
  'missing-budget',
  'invalid-budget',
]);

/** What moves on one set the edit keeps, and the set as it would be stored. */
export interface KeptOutcome {
  readonly after: MissionSnapshotSet;
  /** Ids and refs of what the edit adds to the reach (resource issues naming one count). */
  readonly addedKeys: ReadonlySet<string>;
  readonly selectionChanged: boolean;
  /** Items named, or a label held newly. */
  readonly reachWidens: boolean;
  /** Lines added, or whose quota, calls or window moved: judged. */
  readonly moving: ReadonlySet<RiskId>;
  /** Lines added, or whose quota or rate went up. */
  readonly linesWiden: boolean;
  /** A line added or removed. */
  readonly membershipChanged: boolean;
}

export function intersects(
  values: readonly string[] | undefined,
  set: ReadonlySet<string>,
): boolean {
  return (values ?? []).some((v) => set.has(v));
}

/** Whether an issue about a kept set (or its account) binds the edit (the ADR's table). */
export function countsOnKept(issue: PreviewIssue, kept: KeptOutcome): boolean {
  if (RESOURCE_ISSUES.has(issue.code)) return intersects(issue.resource_refs, kept.addedKeys);
  if (LINE_ISSUES.has(issue.code)) return intersects(issue.risk_ids, kept.moving);
  switch (issue.code) {
    case 'no-resource-selected':
      return kept.selectionChanged;
    case 'account-unavailable':
      return kept.reachWidens || kept.linesWiden;
    case 'account-unknown':
      return kept.reachWidens || kept.selectionChanged || kept.moving.size > 0;
    case 'no-accepted-risk':
      return kept.membershipChanged;
    // A rule the holdings break binds an edit that moves them; one broken since (a rule
    // added later, an item relabelled) is refused at the call, not at the save.
    case 'rule-broken':
      return kept.selectionChanged || kept.reachWidens;
    default:
      return true;
  }
}

/** The outcomes of the kept sets of one account, as one: what the account-wide issues read. */
export function accountOutcome(sets: readonly KeptOutcome[]): KeptOutcome | null {
  const [first] = sets;
  if (!first) return null;
  return {
    after: first.after,
    addedKeys: new Set(sets.flatMap((s) => [...s.addedKeys])),
    selectionChanged: sets.some((s) => s.selectionChanged),
    reachWidens: sets.some((s) => s.reachWidens),
    moving: new Set(sets.flatMap((s) => [...s.moving])),
    linesWiden: sets.some((s) => s.linesWiden),
    membershipChanged: sets.some((s) => s.membershipChanged),
  };
}

/** An issue about a whole account, not one of its sets: a rule reads what they hold together. */
export function accountWide(issue: PreviewIssue): boolean {
  return (
    issue.code === 'account-unavailable' ||
    issue.code === 'account-unknown' ||
    issue.code === 'account-ambiguous' ||
    issue.code === 'duplicate-account' ||
    issue.code === 'holdings-overlap' ||
    issue.code === 'holdings-mixed' ||
    issue.code === 'rule-broken'
  );
}
