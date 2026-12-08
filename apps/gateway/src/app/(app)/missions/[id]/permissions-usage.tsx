/**
 * "Permissions and usage" of a mission: the explicit list a key carries, with
 * what was used in the current period and what is left — one row per
 * permission, grouped by account. Each row says in words what it allows,
 * prints its id as the protocol spells it, and keeps "why?" one click away
 * (the reason and the entry in the reference).
 *
 * The creator changes "ask me first" on a row here, when the server would
 * take the change (`MissionDetail.gates_editable`); anyone else reads it.
 */
import { LocalDate } from '@/components/LocalDate';
import {
  LabelTag,
  Meter,
  meterState,
  PermissionGroup,
  PermissionRow,
  PermissionTable,
} from '@/components/ui';
import {
  formatNumber,
  gateWordOf,
  reachedOnAccount,
  HOLDING_CARD_WORDS,
  usage,
  usedColumn,
} from '@/lib/vocabulary';
import type { MissionDetail } from '@/server/missions';
import type { CatalogRisk } from '@/lib/missions/model';
import { riskReferencePath } from '@/lib/services/links';
import { parseRiskId } from '@vaubaan/shared';

import styles from '../missions.styles';
import { perMinuteOf } from '../mission-view';
import { GateControl } from './gate-control';

export function PermissionsUsage({
  detail,
  explain,
  periodSeconds,
  editable,
}: {
  detail: Pick<MissionDetail, 'mission' | 'policy' | 'accounts'>;
  /** The catalog row behind an id: what the permission means, not only what it is called. */
  explain: (riskId: string) => CatalogRisk | null;
  /** The length of the mission's period; `null` for limits that never reset. */
  periodSeconds: number | null;
  /** The reader may change "ask me first" now. */
  editable: boolean;
}) {
  const { mission, policy, accounts } = detail;
  // One group per account; per holding when an account has several (risk model §4.7).
  const groups = accounts
    .flatMap((account) => {
      const several = account.holdings.length > 1;
      const sets = several ? account.holdings : [null];
      return sets.map((set) => ({
        key: set ? `${account.id}:${set.id}` : account.id,
        title: set
          ? `${account.service_label} · ${account.display_name} · ${HOLDING_CARD_WORDS.title(set.position, set.label_word)}`
          : `${account.service_label} · ${account.display_name}`,
        note: set
          ? reachedOnAccount(
              set.resources.map((r) => r.display_name || r.ref),
              set.label_word === null ? [] : [set.label_word],
            )
          : reachedOnAccount(
              account.resources.map((r) => r.display_name || r.ref),
              account.holdings.flatMap((h) => (h.label_word === null ? [] : [h.label_word])),
            ),
        suffix: set && set.position > 1 ? `-set${set.position}` : '',
        entries: policy.filter((entry) =>
          set
            ? entry.holding_id === set.id
            : parseRiskId(entry.risk_id)?.service === account.service,
        ),
      }));
    })
    .filter((group) => group.entries.length > 0);
  const grouped = new Set(groups.flatMap((group) => group.entries));
  const orphans = policy.filter((entry) => !grouped.has(entry));

  const rowOf = (entry: (typeof policy)[number], suffix = '') => {
    const risk = explain(entry.risk_id);
    const used = entry.remaining === null ? null : entry.quota - entry.remaining;
    return (
      <PermissionRow
        key={`${entry.holding_id ?? ''}:${entry.risk_id}`}
        label={entry.label}
        id={entry.risk_id}
        {...(entry.row !== null ? { row: entry.row } : {})}
        tag={
          risk?.env || entry.gate_open_until ? (
            <>
              {risk?.env && <LabelTag name={risk.env} />}
              {entry.gate_open_until && (
                <span
                  className={styles.openUntil}
                  data-testid={`gate-open-${entry.risk_id}${suffix}`}
                >
                  runs freely until <LocalDate ts={entry.gate_open_until} />
                </span>
              )}
            </>
          ) : undefined
        }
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
        gateControl={
          editable ? (
            <GateControl
              missionId={mission.id}
              riskId={entry.risk_id}
              {...(entry.holding_id ? { holdingId: entry.holding_id } : {})}
              setSuffix={suffix}
              label={entry.label}
              gate={entry.gate}
            />
          ) : undefined
        }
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
      {groups.map(({ key, title, note, suffix, entries }) => (
        <PermissionGroup key={key} title={title} note={note}>
          {entries.map((entry) => rowOf(entry, suffix))}
        </PermissionGroup>
      ))}
      {orphans.length > 0 && (
        <PermissionGroup title="Other" note="no account of this mission carries them">
          {orphans.map((entry) => rowOf(entry))}
        </PermissionGroup>
      )}
    </PermissionTable>
  );
}
