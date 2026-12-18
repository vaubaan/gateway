/**
 * The three-line summary of a mission (spec §4.2): what it can do, what it cannot do, in
 * what quantity — read from the labels it picks, whose rights are the account users'.
 *
 * Pure and browser-safe. The same text is returned by the preview and shown live by the
 * creation form.
 */
import { ratePerMinute, ROW_WORDS } from '@vaubaan/policy-engine';

import { hardestToRepair } from './catalog-view';
import type {
  AccountPreview,
  CatalogRisk,
  IssuanceAccount,
  LabelRight,
  MissionSummaryLines,
} from './model';

/** Longest risk label a summary line quotes in full; the rest is cut with an ellipsis. */
const LABEL_MAX = 44;

const SECONDS = { hour: 3600, day: 86_400, week: 604_800 } as const;

export interface SummaryInput {
  /** The issuance accounts, index-aligned with `previews`. */
  readonly accounts: readonly IssuanceAccount[];
  readonly previews: readonly AccountPreview[];
  readonly expires_at: string | null;
}

/** A risk label short enough for a one-line summary. */
export function shortLabel(label: string): string {
  if (label.length <= LABEL_MAX) return label;
  return `${label.slice(0, LABEL_MAX - 1).trimEnd()}…`;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** "per day", "per hour", "every 90 minutes": a quota's period in words. */
export function periodPhrase(seconds: number): string {
  if (seconds === SECONDS.hour) return 'per hour';
  if (seconds === SECONDS.day) return 'per day';
  if (seconds === SECONDS.week) return 'per week';
  if (seconds % SECONDS.day === 0) return `every ${seconds / SECONDS.day} days`;
  if (seconds % SECONDS.hour === 0) return `every ${seconds / SECONDS.hour} hours`;
  return `every ${Math.round(seconds / 60)} minutes`;
}

export function expiryPhrase(expiresAt: string | null): string {
  if (expiresAt === null) return 'never expires';
  const at = new Date(expiresAt);
  if (Number.isNaN(at.getTime())) return 'expiry not set';
  return `expires ${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

/** How a person reads a label's name: "account" for the built-in one. */
export function labelWord(label: { readonly word: string }): string {
  return `"${label.word}"`;
}

function rightsOf(preview: AccountPreview): LabelRight[] {
  return preview.labels.flatMap((l) => l.rights);
}

function canLine(account: IssuanceAccount, preview: AccountPreview): string | null {
  const rights = rightsOf(preview);
  if (preview.labels.length === 0) return null;
  const byId = new Map(account.risks.map((r) => [r.risk_id, r]));
  const accepted = [...new Set(rights.map((p) => p.risk_id))].flatMap((id) => byId.get(id) ?? []);
  const top = hardestToRepair<CatalogRisk>(accepted);
  const upTo = top
    ? `, up to "${shortLabel(top.label)}" (${ROW_WORDS[top.row].toLowerCase()})`
    : '';
  return `${account.service_label} "${account.display_name}": ${plural(
    accepted.length,
    'risk',
  )} on ${preview.labels.map(labelWord).join(', ')} (${preview.reached.length} ${
    preview.reached.length === 1 ? account.resource_noun.one : account.resource_noun.other
  })${upTo}`;
}

function cannotLine(account: IssuanceAccount, preview: AccountPreview): string {
  const picked = new Set(preview.labels.map((l) => l.id));
  const left = account.labels.filter((l) => !picked.has(l.id));
  return left.length === 0
    ? `${account.service_label}: every label of the account is picked`
    : `${account.service_label}: ${left.map(labelWord).join(', ')} left out`;
}

function quantitiesLine(input: SummaryInput): string {
  const entries = input.previews.flatMap(rightsOf);
  const expiry = expiryPhrase(input.expires_at);
  if (entries.length === 0) return `No right opened yet on the labels picked · ${expiry}.`;
  const labels = new Map(
    input.accounts.flatMap((c) => c.risks.map((r) => [r.risk_id, r.label] as const)),
  );
  let largest = entries[0]!;
  let fastest = entries[0]!;
  let approvals = 0;
  for (const entry of entries) {
    if (entry.quota > largest.quota) largest = entry;
    if (ratePerMinute(entry.rate_limit) > ratePerMinute(fastest.rate_limit)) fastest = entry;
    if (entry.gate === 'approval') approvals += 1;
  }
  const parts = [
    `At most ${largest.quota} actions ${periodPhrase(largest.period_seconds)} on the widest right ("${shortLabel(
      labels.get(largest.risk_id) ?? largest.risk_id,
    )}")`,
    `fastest ${fastest.rate_limit.max} per ${fastest.rate_limit.window_seconds}s`,
    approvals === 0
      ? 'no approval gate'
      : `${plural(approvals, 'right')} ask${approvals === 1 ? 's' : ''} a user of the account before each action`,
    expiry,
  ];
  return `${parts.join(' · ')}.`;
}

export function summarize(input: SummaryInput): MissionSummaryLines {
  const can: string[] = [];
  const cannot: string[] = [];
  input.previews.forEach((preview, i) => {
    const account = input.accounts[i];
    if (!account) return;
    const line = canLine(account, preview);
    if (line) can.push(line);
    cannot.push(cannotLine(account, preview));
  });
  return {
    can:
      can.length === 0
        ? 'Nothing yet — include an account and pick its labels.'
        : `${can.join(' · ')}.`,
    cannot:
      cannot.length === 0
        ? 'Everything: no account is included.'
        : `${cannot.join(' · ')}. Anything outside the labels picked, and every action a label does not grant, is refused.`,
    quantities: quantitiesLine(input),
  };
}
