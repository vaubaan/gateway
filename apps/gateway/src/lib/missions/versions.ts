/**
 * The versions of a mission's configuration (spec §4.2 "History"), as pure functions:
 * the configuration a version keeps (`MissionVersionConfig`), whether two are the same,
 * what moved between two of them, in the words of an edit, and the draft that restores
 * one under the creator's authority now.
 *
 * A version keeps what an edit may move — name, end, accounts and the labels picked on
 * each, by id. Keys, teammates and counters are no configuration: a rollback resets no usage
 * and rotates no key. The labels' rights are the account's, never a mission's version.
 *
 * Browser-safe, no IO: the store writes the configuration and its changes with it, the
 * mission page words them, and the restore is judged by `judgeEdit`, issuance's own
 * check on what moves.
 */
import type { MissionChangedEventDetails } from '@vaubaan/shared';

import type { IssuanceAccount, MissionDraft } from './model';
import {
  changeSummaryOf,
  diffSnapshots,
  draftOfSnapshot,
  judgeEdit,
  type EditJudgement,
  type MissionChanges,
  type MissionSnapshot,
  type MissionSnapshotAccount,
  type MissionSnapshotLabel,
} from './mission-edit';
import type { PreviewContext } from './preview';

/**
 * Why a version was written; `before-versions` is the one the migration wrote. Nothing
 * writes `permission-request` any more (a request now approves one call and never edits
 * the mission): it stays so the versions written before still read.
 */
export const MISSION_VERSION_CAUSES = [
  'issued',
  'before-versions',
  'edit',
  'permission-request',
  'resource-created',
  'resources-discovered',
  'claim-granted',
  'rollback',
] as const;
export type MissionVersionCause = (typeof MISSION_VERSION_CAUSES)[number];

/** Who wrote a version: a person, a mission through its `vaubaan` account, or the gateway. */
export const MISSION_VERSION_AUTHOR_KINDS = ['person', 'mission', 'gateway'] as const;
export type MissionVersionAuthorKind = (typeof MISSION_VERSION_AUTHOR_KINDS)[number];

export interface MissionVersionAccount {
  readonly account_id: string;
  /** The labels picked on it, by id. */
  readonly label_ids: readonly string[];
}

/** A mission's configuration, whole (`mission_versions.config_json`). */
export interface MissionVersionConfig {
  readonly name: string;
  readonly expires_at: string | null;
  readonly accounts: readonly MissionVersionAccount[];
}

/**
 * The configuration in one string, whatever the order of its rows: two configurations are
 * the same when their canonical strings are.
 */
export function canonicalConfig(config: MissionVersionConfig): string {
  const at = config.expires_at === null ? null : Date.parse(config.expires_at);
  return JSON.stringify([
    config.name,
    at,
    [...config.accounts]
      .sort((a, b) => a.account_id.localeCompare(b.account_id))
      .map((c) => [c.account_id, [...c.label_ids].sort()]),
  ]);
}

export function sameConfig(a: MissionVersionConfig, b: MissionVersionConfig): boolean {
  return canonicalConfig(a) === canonicalConfig(b);
}

/** What the words of a change name an account and its labels by; absent, their ids. */
export interface ConfigNames {
  readonly account: (
    accountId: string,
  ) => { readonly service: string; readonly display_name: string } | undefined;
  /** A label by id, as it reads now; absent: it was removed from the account since. */
  readonly label: (
    accountId: string,
    labelId: string,
  ) => { readonly name: string; readonly word: string } | undefined;
}

const NO_NAMES: ConfigNames = { account: () => undefined, label: () => undefined };

/** The configuration as the edit's snapshot, so that `diffSnapshots` reads it. */
export function snapshotOfConfig(
  config: MissionVersionConfig,
  names: ConfigNames = NO_NAMES,
): MissionSnapshot {
  return {
    name: config.name,
    expires_at: config.expires_at,
    accounts: config.accounts.map((c): MissionSnapshotAccount => {
      const account = names.account(c.account_id);
      return {
        account_id: c.account_id,
        service: account?.service ?? '',
        display_name: account?.display_name ?? c.account_id,
        labels: c.label_ids.map((id): MissionSnapshotLabel => {
          const label = names.label(c.account_id, id);
          return { id, name: label?.name ?? id, word: label?.word ?? 'a label since removed' };
        }),
      };
    }),
  };
}

/** What moved from one version to the next, with the accounts and labels named. */
export function changesBetween(
  before: MissionVersionConfig,
  after: MissionVersionConfig,
  names?: ConfigNames,
): MissionChanges {
  return diffSnapshots(snapshotOfConfig(before, names), snapshotOfConfig(after, names));
}

/**
 * The compact summary a version is listed with (`mission_versions.changes_json`): the
 * shape of a `mission-changed` mission log event, so that `missionChangeClauses` words it.
 * `null` for a first version, which has nothing before it.
 */
export function versionChanges(
  before: MissionVersionConfig | null,
  after: MissionVersionConfig,
): MissionChangedEventDetails | null {
  if (before === null) return null;
  return changeSummaryOf(changesBetween(before, after), 0);
}

/**
 * What a version changed, one line per change, for its expanded row on the mission page:
 * the name, the end, the accounts, the labels picked on each.
 */
export function versionDetailLines(changes: MissionChanges): string[] {
  const lines: string[] = [];
  if (changes.name) lines.push(`Renamed from “${changes.name.before}” to “${changes.name.after}”`);
  if (changes.expires_at) {
    const day = (at: string | null) => (at === null ? 'never' : at.slice(0, 10));
    lines.push(`Ends: ${day(changes.expires_at.before)} → ${day(changes.expires_at.after)}`);
  }
  for (const c of changes.accounts_added) lines.push(`Account added: ${c.display_name}`);
  for (const c of changes.accounts_removed) lines.push(`Account removed: ${c.display_name}`);
  for (const c of changes.labels) {
    for (const l of c.added) lines.push(`${c.display_name}: picks “${l.word}”`);
    for (const l of c.removed) lines.push(`${c.display_name}: no longer picks “${l.word}”`);
  }
  return lines;
}

// ─────────────────────────────────────────────────────────────────────────────
// Restoring a version
// ─────────────────────────────────────────────────────────────────────────────

/** What a restore leaves out of the version, and why. */
export interface RestoreDropped {
  /** Accounts the creator no longer holds authority on, or revoked. */
  readonly accounts: readonly string[];
  /** Labels removed from their account since. */
  readonly labels: readonly { readonly account_id: string; readonly label_id: string }[];
  /** The version's end has passed: the mission keeps its current one. */
  readonly expiry_kept: boolean;
}

export interface RestoreJudgement {
  readonly draft: MissionDraft;
  readonly judgement: EditJudgement;
  readonly dropped: RestoreDropped;
}

/**
 * The draft that brings `config` back, bounded by the creator's authority now
 * (`context.accounts`, the issuance context): an account they no longer hold or that is
 * revoked is left out, a label removed from its account since is left out — each said in
 * `dropped`. An end already past keeps the current one. An account the mission carries now
 * and that no longer serves it (lost) is kept as it stands, whatever the version holds of
 * it: a restore neither removes a lost account nor brings one back. Then judged as an edit.
 */
export function judgeRestore(
  context: PreviewContext,
  current: MissionSnapshot,
  config: MissionVersionConfig,
): RestoreJudgement {
  const droppedAccounts: string[] = [];
  const droppedLabels: { account_id: string; label_id: string }[] = [];
  const usableNow = (id: string): IssuanceAccount | undefined =>
    context.accounts.find((c) => c.id === id && c.status !== 'revoked');
  const carried = current.accounts.filter((c) => !usableNow(c.account_id));
  const accounts = config.accounts.flatMap((account) => {
    const ctx = usableNow(account.account_id);
    if (!ctx) {
      if (!carried.some((c) => c.account_id === account.account_id)) {
        droppedAccounts.push(account.account_id);
      }
      return [];
    }
    const labels = account.label_ids.flatMap((id) => {
      const label = ctx.labels.find((l) => l.id === id);
      if (label) return [label.name];
      droppedLabels.push({ account_id: account.account_id, label_id: id });
      return [];
    });
    return [{ account_id: account.account_id, labels }];
  });
  const expires_at = expiryOf(config, current, context.now);
  const draft: MissionDraft = {
    name: config.name,
    expires_at,
    accounts: [...accounts, ...draftOfSnapshot({ ...current, accounts: carried }).accounts],
  };
  return {
    draft,
    judgement: judgeEdit(context, current, draft),
    dropped: {
      accounts: droppedAccounts,
      labels: droppedLabels,
      expiry_kept: expires_at !== config.expires_at,
    },
  };
}

/** The version's end, unless it has passed: then the mission's current one. */
function expiryOf(
  config: MissionVersionConfig,
  current: MissionSnapshot,
  now: Date,
): string | null {
  if (config.expires_at === null) return null;
  return Date.parse(config.expires_at) > now.getTime() ? config.expires_at : current.expires_at;
}
