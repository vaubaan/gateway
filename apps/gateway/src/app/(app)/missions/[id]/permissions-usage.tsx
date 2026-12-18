/**
 * "Permissions and usage" of a mission: the rights of the labels it picks, with what the
 * mission used in each right's current period and what is left — one group per label of each
 * account, one row per right. Each row says in words what it allows, prints its id as the
 * protocol spells it, and keeps "why?" one click away (the reason and the entry in the
 * reference). The rights are the labels', changed by the account's users: read-only here.
 */
import {
  LabelTag,
  Meter,
  meterState,
  PermissionGroup,
  PermissionRow,
  PermissionTable,
} from '@/components/ui';
import { formatNumber, gateWordOf, reachedOnAccount, usage, usedColumn } from '@/lib/vocabulary';
import type { MissionDetail } from '@/server/missions';
import type { CatalogRisk } from '@/lib/missions/model';
import { riskReferencePath } from '@/lib/services/links';

import styles from '../missions.styles';
import { perMinuteOf } from '../mission-view';

export function PermissionsUsage({
  detail,
  explain,
  periodSeconds,
}: {
  detail: Pick<MissionDetail, 'mission' | 'policy' | 'accounts'>;
  /** The catalog row behind an id: what the permission means, not only what it is called. */
  explain: (riskId: string) => CatalogRisk | null;
  /** The length of the mission log's current period, for the column head; `null`: none. */
  periodSeconds: number | null;
}) {
  const { mission, policy, accounts } = detail;
  // One group per label picked on each account.
  const groups = accounts
    .flatMap((account) =>
      account.labels.map((label) => ({
        key: `${account.id}:${label.id}`,
        title: `${account.service_label} · ${account.display_name} · ${label.word}`,
        note: reachedOnAccount(
          label.resources.map((r) => r.display_name || r.ref),
          [label.word],
        ),
        entries: policy.filter((entry) => entry.holding_id === label.id),
      })),
    )
    .filter((group) => group.entries.length > 0);
  const grouped = new Set(groups.flatMap((group) => group.entries));
  const ungrouped = policy.filter((entry) => !grouped.has(entry));

  const rowOf = (entry: (typeof policy)[number]) => {
    const risk = explain(entry.risk_id);
    const used = entry.remaining === null ? null : entry.quota - entry.remaining;
    return (
      <PermissionRow
        key={`${entry.holding_id ?? ''}:${entry.risk_id}`}
        label={entry.label}
        id={entry.risk_id}
        {...(entry.row !== null ? { row: entry.row } : {})}
        tag={risk?.env ? <LabelTag name={risk.env} /> : undefined}
        usage={
          used === null ? (
            <span className={styles.quietText}>limit {formatNumber(entry.quota)}</span>
          ) : meterState(used, entry.quota) === 'far' ? (
            // A bar only where a limit is near: far from it, the figure is enough.
            <span className={styles.figure}>{usage(used, entry.quota)}</span>
          ) : (
            <Meter used={used} limit={entry.quota} />
          )
        }
        perMinute={perMinuteOf(entry.rate_limit)}
        gate={gateWordOf(entry.gate)}
        why={
          risk
            ? {
                reason: risk.reason,
                referenceHref: riskReferencePath(entry.risk_id) ?? undefined,
              }
            : undefined
        }
      />
    );
  };

  return (
    <PermissionTable
      variant="usage"
      caption={`Permissions of ${mission.name}, with what was used`}
      labels={{ usage: usedColumn(periodSeconds) }}
      testId="permissions-table"
    >
      {groups.map(({ key, title, note, entries }) => (
        <PermissionGroup key={key} title={title} note={note}>
          {entries.map((entry) => rowOf(entry))}
        </PermissionGroup>
      ))}
      {ungrouped.length > 0 && (
        <PermissionGroup title="Other" note="no label of this mission carries them">
          {ungrouped.map((entry) => rowOf(entry))}
        </PermissionGroup>
      )}
    </PermissionTable>
  );
}
