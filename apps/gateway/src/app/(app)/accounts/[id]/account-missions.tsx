/**
 * "Missions using this account" on an account's page: the missions that hold it, running
 * then ended, and, while none does, "New mission" on the blank form with this account
 * picked (`/missions/new?account=<id>`).
 */
import Link from 'next/link';

import { CloseOrphanedMission } from '@/components/accounts/CloseOrphanedMission';
import { Disclosure, Hint, LabelTag, Row, Rows, Section, StatusMark } from '@/components/ui';
import {
  ACCOUNT_PAGES,
  ACTIONS,
  formatNumber,
  LABEL_WORDS,
  MISSION_STATES,
  ORPHAN_WORDS,
  PART_LOSS_WORDS,
  ROUTES,
  shortDate,
} from '@/lib/vocabulary';
import type { ServiceWord } from '@vaubaan/plugin-sdk';
import type { MissionOnAccount } from '@/server/missions/mission-service';

/** How a mission's row names what it holds here: what a person reads on the account. */
export interface HeldWords {
  readonly noun: ServiceWord;
  /** A label's word (the service's, else its name). */
  readonly wordOf: (name: string) => string;
  /** How many resources the label holds now; `null` for a built-in label. */
  readonly countOf: (name: string) => number | null;
}

/**
 * The labels a mission picks here, as chips with what each holds ("prod · 1 project"). The
 * built-in "account" and "open" are left out: every mission picking a label holds them.
 */
export function pickedLabels(
  labels: readonly string[],
  held: HeldWords,
): { readonly word: string; readonly holds: string }[] {
  return labels.flatMap((name) => {
    const count = held.countOf(name);
    if (count === null) return [];
    return [
      {
        word: held.wordOf(name),
        holds: `${formatNumber(count)} ${count === 1 ? held.noun.one : held.noun.other}`,
      },
    ];
  });
}

function missionFacts(
  mission: MissionOnAccount,
  held: HeldWords,
  youId: string,
  now: Date,
): React.ReactNode {
  const picked = pickedLabels(mission.labels, held);
  const notes = [mission.creator.id === youId ? 'you' : mission.creator.label];
  if (mission.state === 'orphaned' && mission.orphan_cause) {
    notes.push(ORPHAN_WORDS[mission.orphan_cause]);
  } else if (mission.part_lost) {
    notes.push(PART_LOSS_WORDS[mission.part_lost]);
  }
  if (mission.state === 'expired' && mission.expires_at) {
    notes.push(`expired ${shortDate(mission.expires_at, now)}`);
  }
  return (
    <span data-testid="mission-labels">
      {notes.join(' · ')} ·{' '}
      {picked.length === 0
        ? LABEL_WORDS.noLabelHere
        : picked.map((label, i) => (
            <span key={label.word}>
              {i > 0 && ', '}
              <LabelTag name={label.word} /> {label.holds}
            </span>
          ))}
    </span>
  );
}

function MissionRow({
  mission,
  held,
  youId,
  now,
}: {
  mission: MissionOnAccount;
  held: HeldWords;
  youId: string;
  now: Date;
}) {
  const stopped = mission.state === 'orphaned';
  const ended = mission.state === 'expired' || mission.state === 'revoked';
  // Still running on its other accounts, not on this one.
  const lostHere = !stopped && !ended && mission.part_lost !== null;
  return (
    <Row
      title={mission.name}
      href={mission.readable ? `${ROUTES.missions}/${encodeURIComponent(mission.id)}` : undefined}
      description={missionFacts(mission, held, youId, now)}
      muted={ended}
      aside={
        stopped ? (
          <StatusMark tone={MISSION_STATES.orphaned.tone}>
            {MISSION_STATES.orphaned.label}
          </StatusMark>
        ) : lostHere ? (
          <StatusMark tone={MISSION_STATES.accountLost.tone}>
            {MISSION_STATES.accountLost.label}
          </StatusMark>
        ) : mission.exhausted > 0 ? (
          <StatusMark tone={MISSION_STATES.limitReached.tone}>
            {MISSION_STATES.limitReached.label}
          </StatusMark>
        ) : undefined
      }
      end={
        stopped ? (
          <CloseOrphanedMission missionId={mission.id} name={mission.name} />
        ) : ended ? (
          MISSION_STATES[mission.state === 'expired' ? 'expired' : 'revoked'].label
        ) : undefined
      }
      testId={stopped ? `orphaned-${mission.id}` : `mission-${mission.id}`}
    />
  );
}

export function MissionsSection({
  missions,
  held,
  youId,
  now,
  accountId,
}: {
  missions: readonly MissionOnAccount[];
  held: HeldWords;
  youId: string;
  now: Date;
  /** The account "New mission" opens the form on; `null` when it cannot join one (revoked). */
  accountId: string | null;
}) {
  const live = missions.filter(
    (mission) => mission.state === 'active' || mission.state === 'orphaned',
  );
  const ended = missions.filter(
    (mission) => mission.state === 'expired' || mission.state === 'revoked',
  );
  return (
    <Section
      title="Missions using this account"
      count={live.length}
      note={ACCOUNT_PAGES.missions}
      id="missions"
      testId="account-missions"
    >
      {missions.length === 0 ? (
        <Hint>
          No mission uses this account yet.
          {/* The blank form with this account picked, as "+ Add an account" would. */}
          {accountId !== null && (
            <>
              {' '}
              <Link
                href={`${ROUTES.newMission}?account=${encodeURIComponent(accountId)}`}
                data-testid="account-new-mission"
              >
                {ACTIONS.newMission}
              </Link>
            </>
          )}
        </Hint>
      ) : (
        <>
          {live.length > 0 && (
            <Rows>
              {live.map((mission) => (
                <MissionRow
                  key={mission.id}
                  mission={mission}
                  held={held}
                  youId={youId}
                  now={now}
                />
              ))}
            </Rows>
          )}
          {ended.length > 0 && (
            <Disclosure
              id="account:ended-missions"
              show={`Show the ${formatNumber(ended.length)} that ended`}
              hide="Hide the ones that ended"
            >
              <Rows>
                {ended.map((mission) => (
                  <MissionRow
                    key={mission.id}
                    mission={mission}
                    held={held}
                    youId={youId}
                    now={now}
                  />
                ))}
              </Rows>
            </Disclosure>
          )}
        </>
      )}
    </Section>
  );
}
