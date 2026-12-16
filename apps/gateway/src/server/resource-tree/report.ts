/**
 * The report of the resource tree's start steps (handbook labels-migration, "After the move"):
 * the start log and `resource-tree-<UTC time>.txt` beside the store, and the dry run's output.
 * Plain text: every right copied or widened with the missions it reaches (those already
 * picking its label), every mission that now picks root with what root adds it. Pure.
 */
import type { RiskId } from '@vaubaan/shared';

import type { AccountTreePlan, RightSource, RightWhy, TreePlan, TreeRight } from './plan';

const WHY: Readonly<Record<RightWhy, string>> = {
  open: 'from "open"',
  carried: 'carried from the permission it was split from',
  'moved-to-root': 'its calls name no resource now',
  'branch-protection': "root's branch protection, now on the branch label",
};

export function rightText(r: TreeRight): string {
  const period = (s: number) =>
    s % 86_400 === 0 ? `${s / 86_400} d` : s % 3600 === 0 ? `${s / 3600} h` : `${s} s`;
  return `${r.gate === 'auto' ? 'free' : 'asks first'}, ${r.quota} per ${period(r.periodSeconds)}, ${r.rateLimit} per ${r.rateWindowSeconds} s`;
}

/** One reason per source, in the order they first appear: `from "open": x; carried …: root: y`. */
function sourcesText(from: readonly RightSource[]): string {
  const byWhy = new Map<RightWhy, string[]>();
  for (const s of from) {
    const item = s.why === 'open' ? s.riskId : `${s.labelName}: ${s.riskId}`;
    const items = byWhy.get(s.why) ?? [];
    if (!items.includes(item)) items.push(item);
    byWhy.set(s.why, items);
  }
  return [...byWhy].map(([why, items]) => `${WHY[why]}: ${items.join(', ')}`).join('; ');
}

interface ReportInput {
  readonly at: Date;
  readonly dryRun: boolean;
  readonly accountName: (accountId: string) => string;
  /** Root's rights on an account once the plan is written that decide at root. */
  readonly rootRightsOf: (accountId: string) => readonly RiskId[];
  /** The names of the missions that already pick a label, before the plan. */
  readonly pickersOf: (labelId: string) => readonly string[];
  /** A permission as owners read it: its catalog label, the id in brackets. */
  readonly riskText: (service: string, riskId: RiskId) => string;
}

function accountLines(account: AccountTreePlan, input: ReportInput): string[] {
  const risk = (id: RiskId) => input.riskText(account.service, id);
  const out = [`${input.accountName(account.accountId)} (${account.service})`];
  if (account.fold !== null) {
    out.push(
      account.fold.rootId === null
        ? '  "open" becomes root (the account had none)'
        : '  "open" folded into root and deleted',
    );
  }
  for (const c of account.rights) {
    const was = c.before === null ? 'new' : `was ${rightText(c.before)}`;
    out.push(
      `  ${c.before === null ? 'COPIED' : 'WIDENED'} ${c.labelName} · ${risk(c.riskId)}: ${rightText(c.after)} (${was}; ${sourcesText(c.from)})`,
    );
    const reached = input.pickersOf(c.labelId);
    if (reached.length > 0) {
      out.push(
        `    reaches the missions picking ${c.labelName}: ${reached.map((m) => `"${m}"`).join(', ')}`,
      );
    }
  }
  const rootRights = input.rootRightsOf(account.accountId);
  for (const p of account.picks) {
    const how =
      p.why === 'open' ? 'it held "open", which is now root' : `through ${p.through.join(', ')}`;
    out.push(
      `  MISSION "${p.missionName}" now picks root (${how}); root adds: ${rootRights.length === 0 ? 'nothing yet' : rootRights.map(risk).join(', ')}`,
    );
  }
  return out;
}

export function treeReport(plan: TreePlan, input: ReportInput): string {
  const out = [
    `Resource tree start steps ${input.dryRun ? '(DRY RUN: nothing written)' : ''}`.trim(),
    `at ${input.at.toISOString()}`,
    '',
  ];
  const widened = plan.accounts.reduce((n, a) => n + a.picks.length, 0);
  /** Missions given more through a label they already pick: `<mission> on <account>` → labels. */
  const reached = new Map<string, Set<string>>();
  for (const account of plan.accounts) {
    for (const c of account.rights) {
      for (const m of input.pickersOf(c.labelId)) {
        const key = `"${m}" on ${input.accountName(account.accountId)}`;
        reached.set(key, (reached.get(key) ?? new Set()).add(c.labelName));
      }
    }
  }
  out.push(
    `${plan.accounts.length} account(s) changed, ${plan.accounts.reduce((n, a) => n + a.rights.length, 0)} right(s) copied or widened, ${widened} mission(s) now pick root.`,
  );
  if (plan.waiting.length > 0) {
    out.push(`Waiting for their plugin (step 4 at a later start): ${plan.waiting.join(', ')}.`);
  }
  out.push('');
  if (widened > 0) {
    out.push('WIDENED MISSIONS — each now picks root; tighten on the account page if needed');
    for (const account of plan.accounts) {
      for (const p of account.picks) {
        out.push(`  - "${p.missionName}" on ${input.accountName(account.accountId)}`);
      }
    }
    out.push('');
  }
  if (reached.size > 0) {
    out.push(
      'WIDENED THROUGH A LABEL THEY PICK — a right of the label was copied or widened; tighten on the account page if needed',
    );
    for (const [mission, labels] of reached) {
      out.push(`  - ${mission} (${[...labels].sort().join(', ')})`);
    }
    out.push('');
  }
  for (const account of plan.accounts) {
    out.push(...accountLines(account, input));
    out.push('');
  }
  if (plan.accounts.length === 0) out.push('Nothing to change.');
  return out.join('\n');
}
