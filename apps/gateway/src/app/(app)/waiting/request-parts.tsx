/**
 * The parts every request page shares: who asks, the state of the request, the notes that
 * interrupt, what led here and what the agent sees, and a call's arguments as sent.
 */
import Link from 'next/link';

import { LocalDate } from '@/components/LocalDate';
import {
  AgentLabel,
  Callout,
  CodeBlock,
  CodeTone,
  ContextColumns,
  Feed,
  FeedEvent,
  Hint,
  Mono,
  SectionHeading,
  StatusMark,
  type ArgItem,
} from '@/components/ui';
import { REQUEST_STATES, REQUEST_WORDS, ROUTES, theKey, WAITING } from '@/lib/vocabulary';
import type {
  ApprovalView,
  ClaimView,
  MissionLogEventLine,
  RequestAsker,
  RequestView as View,
} from '@/server/requests';

import { eventWords } from './event-words';
import { LocalTime } from './local-time';
import { whoOf } from './parts';
import { PROBLEM_SENTENCES } from './problem-sentences';
import styles from './waiting.styles';

/** How many events "What led here" shows before "Mission activity" takes over. */
const EVENTS_SHOWN = 6;

export function missionPath(id: string): string {
  return `${ROUTES.missions}/${id}`;
}

/** "codex using the key nightly", "An agent using the key of ada@example.com", "An agent". */
export function Asking({ asker }: { asker: RequestAsker | null }) {
  const who = whoOf(asker);
  const key = who.holder ? theKey(who.holder) : null;
  return (
    <>
      {who.agent ? <AgentLabel>{who.agent}</AgentLabel> : 'An agent'}
      {key && (
        <>
          {' '}
          using <b>{key}</b>
        </>
      )}
    </>
  );
}

export function StateMark({ request }: { request: View['request'] }) {
  if (request.state === 'open') return null;
  // A limit that was reached is answered or left, not approved; a moot request was not refused.
  const label =
    request.decision?.resolution === 'moot'
      ? REQUEST_WORDS.moot
      : request.sort === 'reset-counter' && request.state !== 'expired'
        ? request.state === 'granted'
          ? REQUEST_WORDS.limitAnswered
          : REQUEST_WORDS.limitLeft
        : REQUEST_STATES[request.state].label;
  return <StatusMark testId="request-state">{label}</StatusMark>;
}

/** The notes that interrupt: the answer just given, an answer not taken, a mission that cannot run. */
export function Notices({
  view,
  decided,
  problem,
}: {
  readonly view: View;
  /** The person just answered (`?decided=1`). */
  readonly decided: boolean;
  /** Why the last answer was not taken (`?problem=<code>`); `null` otherwise. */
  readonly problem: string | null;
}) {
  const { request, mission } = view;
  const closedMission =
    request.state === 'open' && mission.state !== 'active' ? mission.state : null;
  return (
    <>
      {decided && request.state !== 'open' && (
        <div className={styles.notice}>
          <Callout tone="ok" title="Answer recorded" testId="request-decided">
            {request.state === 'granted'
              ? 'The key does not change: the agent retries its call on its own.'
              : request.decision?.resolution === 'moot'
                ? `${REQUEST_WORDS.mootSentence} Nothing was added; the agent retries its call on its own.`
                : 'Nothing changed for the agent.'}{' '}
            {WAITING.recorded}
          </Callout>
        </div>
      )}
      {problem && (
        <div className={styles.notice}>
          <Callout tone="bad" title="Nothing was changed" testId="request-problem">
            {PROBLEM_SENTENCES[problem] ?? 'The answer was not taken.'}
          </Callout>
        </div>
      )}
      {closedMission && (
        <div className={styles.notice}>
          <Callout tone="bad" title="This mission cannot run" testId="request-mission-closed">
            {closedMission === 'revoked' &&
              'The mission was stopped: every call is refused whatever you answer. You can only dismiss this request.'}
          </Callout>
        </div>
      )}
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// What led here, and what the agent sees
// ─────────────────────────────────────────────────────────────────────────────

function EventLine({ event }: { event: MissionLogEventLine }) {
  const words = eventWords(event);
  return (
    <FeedEvent time={<LocalTime ts={event.at} />} tone={words.tone}>
      {words.call && <>{words.agent ? <AgentLabel>{words.agent}</AgentLabel> : 'An agent'} </>}
      {words.text}
      {words.tool && (
        <>
          {' '}
          <Mono>{words.tool}</Mono>
        </>
      )}
      {words.until && (
        <>
          {words.tool ? ', ' : ' '}
          {words.untilWords} <LocalDate ts={words.until} />
        </>
      )}
      {words.code && (
        <>
          {' '}
          · <Mono quiet>{words.code}</Mono>
        </>
      )}
    </FeedEvent>
  );
}

export function Context({
  view,
  children,
}: {
  view: ClaimView | ApprovalView;
  children: React.ReactNode;
}) {
  const events = view.events.slice(0, EVENTS_SHOWN);
  return (
    <ContextColumns>
      <section aria-labelledby="led-here">
        <SectionHeading
          title={REQUEST_WORDS.whatLedHere}
          id="led-here"
          note={
            <Link href={`${missionPath(view.mission.id)}/activity`}>
              {REQUEST_WORDS.missionActivity}
            </Link>
          }
        />
        {events.length === 0 ? (
          <Hint>Nothing was recorded on this mission yet.</Hint>
        ) : (
          <Feed label={REQUEST_WORDS.whatLedHere} testId="request-events">
            {events.map((event) => (
              <EventLine key={event.id} event={event} />
            ))}
          </Feed>
        )}
      </section>
      {view.request.state === 'open' && (
        <section aria-labelledby="agent-sees">
          <SectionHeading title={REQUEST_WORDS.agentSees} id="agent-sees" />
          {children}
        </section>
      )}
    </ContextColumns>
  );
}

/** The refusal the agent got, as the protocol spells it: the code, the permission, the link. */
export function AgentSees({ code, riskId, url }: { code: string; riskId: string; url: string }) {
  const field = (name: string, value: string, last = false) => (
    <>
      {'  '}
      <CodeTone tone="key">&quot;{name}&quot;</CodeTone>:{' '}
      <CodeTone tone="string">&quot;{value}&quot;</CodeTone>
      {last ? '\n' : ',\n'}
    </>
  );
  return (
    <CodeBlock copy={false} wrap label="The refusal the agent received" testId="agent-sees">
      {'{\n'}
      {field('code', code)}
      {field('risk_id', riskId)}
      {field('request_url', url, true)}
      {'}'}
    </CodeBlock>
  );
}

/** A value as it was sent: a string as it is, anything else as JSON. */
function printed(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

export function argumentsOf(args: unknown): ArgItem[] {
  if (typeof args === 'object' && args !== null && !Array.isArray(args)) {
    const entries = Object.entries(args as Record<string, unknown>);
    if (entries.length > 0)
      return entries.map(([name, value]) => ({ name, value: printed(value) }));
  }
  return [{ name: 'arguments', value: printed(args) }];
}
