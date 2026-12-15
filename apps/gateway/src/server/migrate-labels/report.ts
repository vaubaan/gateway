/**
 * The report of a `migrate-labels` run, as the operator reads it: what was checked, what
 * the move left open, then the rules, labels and rights of each account and the labels
 * each mission picks (intent decide-once-what-an-agent-may-risk-on-my-account, "Read what
 * the move to labels left open"). Plain text, one gateway per report. Pure.
 */
import type { Plan } from './plan.ts';

export interface ReportHead {
  /** The file the command read. */
  readonly store: string;
  readonly dryRun: boolean;
  readonly at: string;
  /** Where the copy made before writing lies; `null` on a dry run. */
  readonly copy: string | null;
}

export function renderReport(plan: Plan, head: ReportHead): string {
  const out: string[] = [];
  const { checked } = plan.report;
  out.push(`Labels migration — ${head.store}`);
  out.push(
    `${head.at} · ${head.dryRun ? 'dry run: nothing written' : `written${head.copy ? `, copy before writing: ${head.copy}` : ''}`}`,
  );
  out.push('');
  if (plan.problems.length > 0) {
    out.push(
      `STOPPED: ${plan.problems.length} line(s) would work less well than today. Nothing written.`,
    );
    for (const p of plan.problems) out.push(`  - ${p}`);
    out.push('');
  } else {
    out.push(
      `Checked: ${checked.missions} active mission(s); ${checked.reached} resource(s) reached today, each with every line of its holding (${checked.lines}), and ${checked.accountWide} line(s) on calls naming no resource${checked.pullRequests > 0 ? `, and ${checked.pullRequests} pull request(s) from a branch reached into the default branch or a branch reached, on both branches` : ''}: all still pass, at least as freely.`,
    );
  }
  if (plan.report.skipped.length > 0) {
    out.push(
      `Not moved (not active): ${plan.report.skipped.map((m) => `${m.name} (${m.status})`).join(', ')}.`,
    );
  }
  out.push('');

  out.push('LEFT OPEN — to tighten by hand');
  let any = false;
  for (const account of plan.report.accounts) {
    if (account.open.length === 0) continue;
    any = true;
    out.push(`  ${account.name} (${account.service})`);
    for (const line of account.open) out.push(`    - ${line}`);
  }
  for (const mission of plan.report.missions) {
    if (mission.widened.length === 0) continue;
    any = true;
    out.push(`  Mission "${mission.name}"`);
    for (const line of mission.widened) out.push(`    - ${line}`);
  }
  if (!any) out.push('  nothing');
  out.push('');

  out.push('ACCOUNTS');
  for (const account of plan.report.accounts) {
    out.push(`  ${account.name} (${account.service})`);
    out.push('    Rules:');
    if (account.rules.length === 0) out.push('      none: every resource is in no label');
    for (const rule of account.rules) out.push(`      ${rule}`);
    out.push('    Labels:');
    for (const label of account.labels) {
      out.push(`      ${label.name}${label.rights.length === 0 ? ': grants nothing' : ''}`);
      for (const right of label.rights) out.push(`        ${right}`);
    }
  }
  out.push('');

  out.push('MISSIONS');
  for (const mission of plan.report.missions) {
    out.push(`  ${mission.name}`);
    if (mission.picks.length === 0) out.push('    picks nothing');
    for (const pick of mission.picks) out.push(`    ${pick}`);
    for (const line of mission.narrowed) out.push(`    now needs a label: ${line}`);
  }
  out.push('');
  return out.join('\n');
}
