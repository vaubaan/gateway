/**
 * "Missions using this account" on an account's page: the missions that hold it, running
 * then ended, and, while none does, "New mission" on the blank form with this account
 * picked (`/missions/new?account=<id>`).
 */
import Link from 'next/link';

import { CloseOrphanedMission } from '@/components/accounts/CloseOrphanedMission';
import { Disclosure, Hint, Row, Rows, Section, StatusMark } from '@/components/ui';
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

import { nounCount } from './account-items';

/** How a mission's row names what it holds here: what a person reads on the account. */
export interface HeldWords {
  readonly refs: ReadonlyMap<string, string>;
  readonly noun: ServiceWord;
  /** A label's word (the service's, else its name). */
  readonly wordOf: (name: string) => string;
}

function missionFacts(
  mission: MissionOnAccount,
  held: HeldWords,
  youId: string,
  now: Date,
): string {
  const reached = mission.resource_ids.flatMap((id) => held.refs.get(id) ?? []);
  const named =
    reached.length === 0
      ? []
      : [reached.length <= 2 ? reached.join(', ') : nounCount(reached.length, held.noun)];
  const labelled = mission.labels.map((name) =>
    LABEL_WORDS.everyLabel(held.wordOf(name), held.noun.one).toLowerCase(),
  );
  const facts = [
    mission.creator.id === youId ? 'you' : mission.creator.label,
    [...labelled, ...named].join(', ') || `no ${held.noun.one} of this account`,
  ];
  if (mission.state === 'orphaned' && mission.orphan_cause) {
    facts.push(ORPHAN_WORDS[mission.orphan_cause]);
  } else if (mission.part_lost) {
    facts.push(PART_LOSS_WORDS[mission.part_lost]);
  }
  if (mission.state === 'expired' && mission.expires_at) {
    facts.push(`expired ${shortDate(mission.expires_at, now)}`);
  }
  return facts.join(' · ');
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
