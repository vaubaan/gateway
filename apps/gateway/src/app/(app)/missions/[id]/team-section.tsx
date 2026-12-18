'use client';

/**
 * "Keys" of a mission (spec §4.2 "Missions", §7.9 bis): its keys, one row per name, and
 * what each key did in the current period. It comes before the permissions: it is short,
 * they are long.
 *
 * A key is a name (ADR a-mission-is-reached-through-its-accounts-and-a-token-is-a-name):
 * it does not belong to a person. Whoever reaches the mission adds a key under a new name
 * ("Add a key", in the heading), replaces one (same name) or revokes one, on the rows. Who
 * made a key is information, in the details.
 *
 * Each key shows its own expiry ("never expires" when it has none); a key past
 * it says so in place of its calls: the door refuses it, the others work.
 *
 * A key is never shown here beyond its masked form: it was shown once, to the person who
 * made it.
 */
import {
  Button,
  DataTable,
  DetailScope,
  DetailToggle,
  KeyHolder,
  KeyMark,
  Section,
  type Column,
} from '@/components/ui';
import {
  ACTIONS,
  agoSentence,
  count,
  expiresOn,
  KEY_WORDS,
  MISSION_WORDS,
  SECTIONS,
  shortDate,
  TERMS,
} from '@/lib/vocabulary';
import type { MissionTokens, TokenView } from '@/server/missions/token-service';

import { isKeyExpired } from '@/lib/missions/token-expiry';

import styles from '../missions.styles';
import { useMissionActs } from './mission-actions';

/** The calls of the current period made with the keys of one name. */
export interface HolderCalls {
  /** The key's name, as the calls were recorded under it. */
  readonly key: string;
  readonly allowed: number;
  readonly refused: number;
  readonly last_seen_at: string;
}

interface HolderRow {
  readonly id: string;
  readonly name: string;
  readonly token: TokenView;
  readonly calls: HolderCalls | null;
}

function masked(prefix: string): string {
  return `vbn_live_${prefix}_…`;
}

function rowsOf(team: MissionTokens, calls: readonly HolderCalls[]): HolderRow[] {
  return team.tokens.map((token) => ({
    id: token.id,
    name: token.name,
    token,
    calls: calls.find((c) => c.key === token.name) ?? null,
  }));
}

export function TeamSection({
  team,
  calls,
  period,
  now,
  addKeys = null,
}: {
  team: MissionTokens;
  calls: readonly HolderCalls[];
  /** "today", "this week": the period the calls are counted in. */
  period: string;
  /** The instant the page was rendered at, so that "2 min" reads the same on both sides. */
  now: string;
  /** "Add a key", for a mission that is not stopped. */
  addKeys?: React.ReactNode;
}) {
  const acts = useMissionActs();
  const at = new Date(now);
  const rows = rowsOf(team, calls);

  const columns: Column<HolderRow>[] = [
    {
      id: 'holder',
      header: 'Who',
      // The same place on every mission, whatever the names: the eye finds the second column.
      width: '34%',
      cell: (row) => <KeyHolder name={row.name} kind="machine" />,
    },
    {
      id: 'calls',
      header: 'Calls',
      width: '32%',
      cell: (row) => {
        if (isKeyExpired(row.token.expires_at, at)) {
          return (
            <span className={styles.quietText} data-testid="key-expired">
              key {expiresOn(row.token.expires_at, at)} · refused until replaced
            </span>
          );
        }
        if (row.calls) {
          const total = row.calls.allowed + row.calls.refused;
          return (
            <span className={styles.quietText}>
              {count(total, TERMS.call)} {period}
              {row.calls.refused > 0 && ` · ${row.calls.refused} refused`} · last call{' '}
              {agoSentence(row.calls.last_seen_at, at)}
            </span>
          );
        }
        return (
          <span className={styles.quietText}>
            {row.token.last_used_at
              ? `no call ${period} · last used ${agoSentence(row.token.last_used_at, at)}`
              : 'key never used'}
          </span>
        );
      },
    },
    {
      id: 'made',
      header: 'Made',
      detail: true,
      cell: (row) => (
        <>
          Made by {row.token.created_by}
          <span className={styles.sub}>{shortDate(row.token.created_at, at)}</span>
        </>
      ),
    },
    {
      id: 'key',
      header: 'Key',
      detail: true,
      nowrap: true,
      cell: (row) => (
        <>
          <KeyMark>{masked(row.token.prefix)}</KeyMark>
          <span className={styles.sub}>
            issued {shortDate(row.token.created_at, at)} ·{' '}
            <span data-testid="key-expiry">{expiresOn(row.token.expires_at, at)}</span> ·{' '}
            {KEY_WORDS.shownOnce.toLowerCase()}
          </span>
        </>
      ),
    },
  ];

  function actionsOf(row: HolderRow): React.ReactNode {
    const { token } = row;
    return (
      <span className={styles.rowActions}>
        {team.issuable && (
          <Button
            type="button"
            size="sm"
            aria-label={`Replace the key ${row.name}`}
            onClick={() => acts.open({ kind: 'replace-key', token })}
          >
            {ACTIONS.replaceKey}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="danger"
          aria-label={`Revoke the key ${row.name}`}
          onClick={() => acts.open({ kind: 'revoke-key', token })}
        >
          {ACTIONS.revokeKey}
        </Button>
      </span>
    );
  }

  return (
    <DetailScope id={`mission:${team.mission.id}:people`}>
      <Section
        id="keys"
        title={SECTIONS.keys}
        count={rows.length}
        note={
          <>
            <span className={styles.noteText}>{MISSION_WORDS.sameForEveryone}</span>
            <DetailToggle />
            {addKeys}
          </>
        }
        testId="team-section"
      >
        <DataTable
          caption="The keys of this mission"
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          actions={actionsOf}
          headless
          testId="team-table"
        />
        {team.tokens.length === 0 && (
          <p className={styles.quiet} data-testid="no-key-works">
            {MISSION_WORDS.noKeyWorks}
          </p>
        )}
      </Section>
    </DetailScope>
  );
}
