/**
 * The report of the resource tree's start steps (handbook labels-migration, "After the move"):
 * the start log and `resource-tree-<UTC time>.txt` beside the store, and the dry run's output.
 * Plain text: every right copied or widened, every mission that now picks root with what root
 * adds it. Pure.
 */
import type { AccountTreePlan, TreePlan, TreeRight } from './plan';

const WHY: Readonly<Record<string, string>> = {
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

function accountLines(
  account: AccountTreePlan,
  nameOf: (accountId: string) => string,
  /** Root's rights after the plan, on this account: what a mission picking root now gets. */
  rootRights: readonly string[],
): string[] {
  const out = [`${nameOf(account.accountId)} (${account.service})`];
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
      `  ${c.before === null ? 'COPIED' : 'WIDENED'} ${c.labelName} · ${c.riskId}: ${rightText(c.after)} (${was}; ${WHY[c.why]}: ${c.from.join(', ')})`,
    );
  }
  for (const p of account.picks) {
    out.push(
      `  MISSION "${p.missionName}" now picks root (through ${p.through.join(', ')}); root adds: ${rootRights.length === 0 ? 'nothing yet' : rootRights.join(', ')}`,
    );
  }
  return out;
}

export function treeReport(
  plan: TreePlan,
  input: {
    readonly at: Date;
    readonly dryRun: boolean;
    readonly accountName: (accountId: string) => string;
    /** Root's rights on an account once the plan is written, as `<risk id>`. */
    readonly rootRightsOf: (accountId: string) => readonly string[];
  },
): string {
  const out = [
    `Resource tree start steps ${input.dryRun ? '(DRY RUN: nothing written)' : ''}`.trim(),
    `at ${input.at.toISOString()}`,
    '',
  ];
  const widened = plan.accounts.reduce((n, a) => n + a.picks.length, 0);
  out.push(
    `${plan.accounts.length} account(s) changed, ${plan.accounts.reduce((n, a) => n + a.rights.length, 0)} right(s) copied or widened, ${widened} mission pick(s) of root added.`,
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
  for (const account of plan.accounts) {
    out.push(...accountLines(account, input.accountName, input.rootRightsOf(account.accountId)));
    out.push('');
  }
  if (plan.accounts.length === 0) out.push('Nothing to change.');
  return out.join('\n');
}
