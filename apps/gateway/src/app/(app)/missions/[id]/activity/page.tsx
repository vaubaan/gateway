/**
 * `/missions/<id>/activity` — the activity of one mission (spec §4.2, §3.3):
 * what waits for an answer, who called in the current period — per key holder
 * and per agent label —, then, one click away, what each permission used and
 * the counters of the earlier periods.
 *
 * Its calls, changes and events are the Activity's Record filtered on the
 * mission (`/activity/record?mission=<id>`, and `&holder=` / `&agent=` /
 * `&unlabelled=1` from the rows of who called). What a row says of an event
 * is `eventWords` (`event-words.ts`).
 *
 * A key holder is authenticated: it is whose key the call presented (spec
 * §8). An agent label is what a caller said about itself (spec §0, §7.9): the
 * page says so where it lists them. Both tables count calls; neither is a
 * limit: a mission has one set of limits, however many keys or agents.
 *
 * Whoever reaches the mission reads this page (spec §2.2); only a user of the account
 * a request touches is given the link that answers it.
 */
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { lineKeyOf } from '@vaubaan/shared/domain';

import { LocalDate } from '@/components/LocalDate';
import { NeedsUser } from '@/components/auth/NeedsUser';
import {
  AgentLabel,
  AnswerList,
  AnswerRow,
  Avatar,
  ButtonLink,
  DataTable,
  Disclosure,
  Hint,
  KeyHolder,
  Mono,
  PageHeader,
  Section,
  StatusMark,
  type Column,
} from '@/components/ui';
import { currentUser } from '@/lib/auth/session';
import {
  DOC_PAGES,
  agoSentence,
  count,
  periodWord,
  ROUTES,
  SECTIONS,
  TERMS,
  usage,
  waitingFor,
} from '@/lib/vocabulary';
import { holderParam, type MissionLogView, type MissionLogHolderView } from '@/server/audit';
import { riskExplainer } from '@/lib/services/reference';
import { catalogOfPlugin } from '@/server/accounts/actions-catalog';

import styles from '../../missions.styles';
import { missionMark, periodSecondsOf } from '../../mission-view';
import { PermissionsUsage } from '../permissions-usage';
import { missionRecordHref, type RecordNarrowing } from './record-links';

export const dynamic = 'force-dynamic';

interface Props {
  params: Promise<{ id: string }>;
}

type HolderActivity = MissionLogView['holder_activity'][number];
type LabelActivity = MissionLogView['label_activity'][number];
type PeriodRow = MissionLogView['periods'][number];

/** A key by its name; `null`: not attributed. */
function HolderName({ holder }: { holder: MissionLogHolderView | null }) {
  if (!holder) return <span className={styles.quietText}>not attributed (an earlier version)</span>;
  return <KeyHolder name={holder.label} kind="machine" />;
}

export default async function MissionLogPage({ params }: Props) {
  const session = await currentUser();
  if (!session) return <NeedsUser />;
  const { id } = await params;
  const { root, user } = session;
  const [view, detail] = await Promise.all([
    root.audit.missionLogs.get(user, id),
    root.missions.service.get(user, id),
  ]);
  if (!view || !detail) notFound();
  const { mission, state } = view;
  const now = new Date();
  const base = `${ROUTES.missions}/${encodeURIComponent(mission.id)}`;
  const recordOfMission = missionRecordHref(mission.id);
  // The reader answers the requests of the accounts they validate (spec §3.6): those carry a link.
  const answersSome = view.open_requests.some((request) => request.path !== null);
  const mark = missionMark(
    state,
    view.open_requests.length,
    answersSome ? null : 'a user of the account',
  );
  const periodSeconds = periodSecondsOf(state);
  const period = periodWord(periodSeconds);
  const labels = new Map(view.risks.map((risk) => [risk.risk_id, risk.label]));
  /** The lines of one holder or one label, in the Record of the mission. */
  const showLinks = (narrowing: RecordNarrowing) => (
    <span className={styles.rowLinks}>
      <Link href={missionRecordHref(mission.id, narrowing)}>in the record</Link>
    </span>
  );

  const holderColumns: Column<HolderActivity>[] = [
    { id: 'holder', header: 'Who', cell: (a) => <HolderName holder={a.holder} /> },
    { id: 'allowed', header: 'Allowed', align: 'right', cell: (a) => a.allowed },
    { id: 'refused', header: 'Refused', align: 'right', cell: (a) => a.refused },
    {
      id: 'last',
      header: 'Last call',
      nowrap: true,
      cell: (a) => <span title={a.last_seen_at}>{agoSentence(a.last_seen_at, now)}</span>,
    },
    {
      id: 'show',
      header: 'Show',
      cell: (a) => (a.holder ? showLinks({ holder: a.holder }) : '—'),
    },
  ];
  const labelColumns: Column<LabelActivity>[] = [
    {
      id: 'label',
      header: 'Agent',
      cell: (a) =>
        a.label === null ? (
          <span className={styles.quietText}>no label</span>
        ) : (
          <AgentLabel>{a.label}</AgentLabel>
        ),
    },
    { id: 'allowed', header: 'Allowed', align: 'right', cell: (a) => a.allowed },
    { id: 'refused', header: 'Refused', align: 'right', cell: (a) => a.refused },
    {
      id: 'last',
      header: 'Last call',
      nowrap: true,
      cell: (a) => <span title={a.last_seen_at}>{agoSentence(a.last_seen_at, now)}</span>,
    },
    {
      id: 'show',
      header: 'Show',
      cell: (a) => showLinks({ agent: a.label }),
    },
  ];
  const periodColumns: Column<PeriodRow>[] = [
    {
      id: 'period',
      header: 'Period',
      nowrap: true,
      cell: (row) => (
        <>
          <LocalDate ts={row.start} />
          {row.end ? (
            <>
              {' → '}
              <LocalDate ts={row.end} />
            </>
          ) : (
            ' → no reset'
          )}
          {row.current && <span className={styles.quietText}> · current</span>}
        </>
      ),
    },
    {
      id: 'counted',
      header: 'Counted',
      cell: (row) => {
        const counted = view.risks.filter((risk) => (row.consumed[lineKeyOf(risk)] ?? 0) > 0);
        if (counted.length === 0) return <span className={styles.quietText}>nothing</span>;
        return counted.map((risk) => (
          <span key={risk.risk_id} className={styles.permissionLine}>
            {risk.label} · {usage(row.consumed[lineKeyOf(risk)] ?? 0, risk.quota)}
            <span className={styles.sub}>
              <Mono quiet>{risk.risk_id}</Mono>
            </span>
          </span>
        ));
      },
    },
  ];

  const noPeriod = (
    <p className={styles.quiet}>No current period: the mission is {mark.label.toLowerCase()}.</p>
  );
  const noCall = <p className={styles.quiet}>No call {period} yet.</p>;

  return (
    <>
      <PageHeader
        doc={DOC_PAGES.missionActivity}
        width="wide"
        crumbs={[
          { label: 'Missions', href: ROUTES.missions },
          { label: mission.name, href: base },
          { label: 'Activity' },
        ]}
        title={`Activity of ${mission.name}`}
        status={
          mark.tone || mark.over ? (
            <StatusMark tone={mark.tone ?? 'neutral'} testId="mission-state">
              {mark.label}
            </StatusMark>
          ) : undefined
        }
        lede={
          <span data-testid="activity-retention">
            Every call made with a key of this mission and every change to it, kept{' '}
            {root.config.retentionDays} days.
          </span>
        }
        secondary={[
          <ButtonLink key="record" href={recordOfMission}>
            Full record
          </ButtonLink>,
        ]}
      />

      {view.open_requests.length > 0 && (
        <Section
          first
          title={answersSome ? SECTIONS.waiting : 'Waiting for a user of the account'}
          count={view.open_requests.length}
          testId="open-requests"
        >
          {!answersSome && (
            <p className={styles.quiet} data-testid="requests-go-to-users">
              What the agents of this mission ask is answered by the users of the account it
              touches. You see that it waits; you cannot answer it.
            </p>
          )}
          <AnswerList label="Requests of this mission">
            {view.open_requests.map((request) => (
              <AnswerRow
                key={request.id}
                who={<Avatar name="agent" kind="machine" size="md" />}
                title={
                  <>
                    {request.risk_id === null
                      ? 'One more label'
                      : (labels.get(request.risk_id) ?? request.risk_id)}{' '}
                    ·{' '}
                    {request.sort === 'reset-counter'
                      ? 'asks for more room'
                      : waitingFor(request.path !== null)}
                  </>
                }
                description={
                  <>
                    {request.risk_id && (
                      <>
                        <Mono quiet>{request.risk_id}</Mono> ·{' '}
                      </>
                    )}
                    asked {agoSentence(request.created_at, now)} · expires{' '}
                    <LocalDate ts={request.expires_at} />
                  </>
                }
                answers={
                  request.path ? (
                    <ButtonLink href={request.path} variant="primary" data-request={request.sort}>
                      Review and answer
                    </ButtonLink>
                  ) : undefined
                }
              />
            ))}
          </AnswerList>
        </Section>
      )}

      <Section
        first={view.open_requests.length === 0}
        title={`Who called ${period}`}
        note="Whose key each call presented. Counts, not limits: every key draws on the same limits."
        testId="holder-activity"
      >
        {state.kind !== 'active' ? (
          noPeriod
        ) : (
          <DataTable
            caption={`Calls ${period} per key holder`}
            columns={holderColumns}
            rows={view.holder_activity}
            rowKey={(a) => (a.holder ? holderParam(a.holder) : 'unattributed')}
            empty={noCall}
          />
        )}
      </Section>

      <Section
        title={`Agents ${period}`}
        note="A label is what a caller said about itself: not verified, and it decides nothing."
        testId="label-activity"
      >
        {state.kind !== 'active' ? (
          noPeriod
        ) : (
          <DataTable
            caption={`Calls ${period} per agent label`}
            columns={labelColumns}
            rows={view.label_activity}
            rowKey={(a) => a.label ?? 'unlabelled'}
            empty={noCall}
          />
        )}
        {view.agent_labels.length > 0 && (
          <Hint>
            Seen since the record began:{' '}
            {view.agent_labels.map((seen, index) => (
              <span key={seen.label} data-testid="label-seen">
                {index > 0 && ', '}
                <AgentLabel>{seen.label}</AgentLabel> {count(seen.calls, TERMS.call)}
              </span>
            ))}
            .
          </Hint>
        )}
      </Section>

      <Section
        title={SECTIONS.permissionsAndUsage}
        count={view.risks.length}
        note="Each right restarts with its own period; a count given back shows in the record."
        testId="session-permissions"
      >
        <Disclosure
          id={`mission:${mission.id}:session-permissions`}
          show={`All ${count(view.risks.length, TERMS.risk)}, with what was used`}
          hide="Hide the permissions"
        >
          <PermissionsUsage
            detail={detail}
            explain={riskExplainer(root.registry, catalogOfPlugin)}
            periodSeconds={periodSeconds}
          />
        </Disclosure>
      </Section>

      <Section title="Earlier periods" count={view.periods.length} testId="session-periods">
        <Disclosure
          id={`mission:${mission.id}:session-periods`}
          show="Show what each period counted"
          hide="Hide the periods"
        >
          <DataTable
            caption="What was counted, per period"
            columns={periodColumns}
            rows={view.periods}
            rowKey={(row) => row.start}
            empty={<p className={styles.quiet}>Nothing counted yet.</p>}
          />
        </Disclosure>
      </Section>
    </>
  );
}
