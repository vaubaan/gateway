/**
 * A permission request, as its creator reads it (spec §3.3 bis): an agent asked for one call
 * no label of its mission gives. On one screen, in this order: who asks and what it wants to
 * do, what is not given (its macro-action and service), the agent's words, then the answers —
 * before the arguments and any detail. A yes lets that exact call run once; neither the
 * mission nor its labels change, so no table of permissions is shown here. For a lasting
 * answer, "Edit mission" picks the label that gives it. Until batch 5 of the labels refactor
 * the mission's creator answers, not the account's validators.
 */
import Link from 'next/link';

import {
  ArgList,
  Button,
  CallBox,
  DecideBar,
  Disclosure,
  Hint,
  Mono,
  RequestStatement,
} from '@/components/ui';
import { ANSWERS, delay, MISSION_ACTIONS, REQUEST_WORDS } from '@/lib/vocabulary';
import type { PermissionView } from '@/server/requests';

import { askedOf, CallHeadline } from './parts';
import {
  AgentSees,
  argumentsOf,
  Asking,
  Context,
  missionPath,
  Notices,
  StateMark,
} from './request-parts';
import styles from './waiting.styles';

export function PermissionBody({
  view,
  viewerId,
  decided,
  problem,
}: {
  readonly view: PermissionView;
  readonly viewerId: string;
  readonly decided: boolean;
  readonly problem: string | null;
}) {
  const { request, mission, call } = view;
  const open = request.state === 'open';
  return (
    <>
      <RequestStatement
        testId="request-statement"
        verb={
          <>
            <Asking asker={view.asker} viewerId={viewerId} /> on{' '}
            <b>
              <Link href={missionPath(mission.id)}>{mission.name}</Link>
            </b>{' '}
            {REQUEST_WORDS.wantsTo}
          </>
        }
        status={<StateMark request={request} />}
      >
        {request.call ? <CallHeadline call={request.call} /> : <Mono>{call.tool}</Mono>}
      </RequestStatement>
      <p data-testid="permission-missing">
        No label of the mission gives {askedOf(request)}, so this call was refused.
      </p>
      <Notices view={view} decided={decided} problem={problem} />

      <section aria-labelledby="agent-says" data-testid="permission-reason">
        <h3 id="agent-says" className={styles.answerTitle}>
          The agent says
        </h3>
        <blockquote>{view.reason}</blockquote>
      </section>

      {open && (
        <section aria-labelledby="your-answer" className={styles.answer}>
          <h3 id="your-answer" className={styles.answerTitle}>
            {REQUEST_WORDS.yourAnswer}
          </h3>
          <dl className={styles.consequences}>
            <div data-testid="consequence-grant">
              <dt>{ANSWERS.grant.label}</dt>
              <dd>
                This exact call runs once, if the agent sends it again within{' '}
                {delay(view.approval_valid_seconds)}. Neither the mission nor its labels change: the
                same call with other arguments is refused again.
              </dd>
            </div>
            <div data-testid="consequence-refuse">
              <dt>{ANSWERS.refuse.label}</dt>
              <dd>Nothing changes: the call stays refused.</dd>
            </div>
          </dl>
          <DecideBar>
            {(['grant', 'refuse'] as const).map((resolution) => (
              <form
                key={resolution}
                method="post"
                action={`/api/requests/${request.id}/decide`}
                data-testid={`action-${resolution}`}
              >
                <input type="hidden" name="resolution" value={resolution} />
                <Button
                  type="submit"
                  size="lg"
                  variant={resolution === 'grant' ? 'primary' : 'secondary'}
                >
                  {ANSWERS[resolution].label}
                </Button>
              </form>
            ))}
          </DecideBar>
          <Hint>{REQUEST_WORDS.eitherAnswer}</Hint>
          <p data-testid="permission-lasting">
            To let such calls run on every key, pick the label that gives it:{' '}
            <Link href={`${missionPath(mission.id)}/edit`}>{MISSION_ACTIONS.editMission}</Link>
          </p>
        </section>
      )}

      <CallBox
        label={REQUEST_WORDS.exactlySent}
        aside={
          <span data-testid="approval-tool">
            {REQUEST_WORDS.tool} <Mono>{call.tool}</Mono>
          </span>
        }
      >
        {call.arguments_erased ? (
          <p className={styles.erased} data-testid="approval-arguments-erased">
            {open
              ? 'This request was asked before its arguments were kept: only their fingerprint is known.'
              : REQUEST_WORDS.erased}
          </p>
        ) : (
          <ArgList items={argumentsOf(call.arguments)} testId="approval-arguments" />
        )}
      </CallBox>

      <div className={styles.more}>
        <Disclosure
          id="waiting:permission"
          show="Show the permissions this call needs"
          hide="Hide the permissions this call needs"
          testId="permission-details"
        >
          <ul>
            {request.risks.map((risk) => (
              <li key={risk.risk_id}>
                {risk.label} <Mono quiet>{risk.risk_id}</Mono>
              </li>
            ))}
          </ul>
          <p>
            Fingerprint <Mono>{call.fingerprint}</Mono>
          </p>
        </Disclosure>
      </div>

      <Context view={view}>
        <AgentSees
          code="risk-not-accepted"
          riskId={request.risk_id}
          urlField="request_url"
          url={request.url}
        />
        <Hint>
          A yes changes neither the mission nor its labels. To let such calls run without asking,{' '}
          <Link href={`${missionPath(mission.id)}/edit`}>edit the mission</Link> to pick the label
          that gives it.
        </Hint>
      </Context>
    </>
  );
}
