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
import { keyOf, REQUEST_STATES, REQUEST_WORDS, ROUTES, WAITING } from '@/lib/vocabulary';
import type { MissionLogEventLine, RequestAsker, RequestView as View } from '@/server/requests';

import { eventWords } from './event-words';
import { LocalTime } from './local-time';
import { whoOf } from './parts';
import styles from './waiting.styles';

/** How many events "What led here" shows before "Mission activity" takes over. */
const EVENTS_SHOWN = 6;

/** What the page says after an answer the server did not take, by its code. */
const PROBLEM_SENTENCES: Readonly<Record<string, string>> = {
  'invalid-decision': 'That is not an answer this request takes.',
  'invalid-amount':
    'The number of calls to give back is a whole number, at least 1 and at most what was used since the last reset.',
  'invalid-expiry': 'The new end must be later than the current one.',
  'mission-closed':
    'The mission cannot run any more: only a refusal can be recorded on it. If the access behind it comes back, the request can be answered then, until it expires.',
  'mission-expired': 'The mission has ended: extend it first.',
  'risk-not-in-policy': 'The mission no longer includes this permission.',
  'nothing-consumed': 'Nothing was used on this permission since the last reset.',
  'no-expiry': 'The mission has no end date; there is nothing to extend.',
  'limit-reached':
    'This gateway already holds as many active missions as its ceiling allows: a new end would add one. End another mission first, or ask an administrator to raise the ceiling.',
  'request-not-open': 'The request was already answered, or it expired.',
  'unsupported-kind': 'That answer does not apply to this kind of request.',
};

export function missionPath(id: string): string {
  return `${ROUTES.missions}/${id}`;
}

/** "codex using Carol’s key", "An agent using the machine key nightly", "An agent". */
export function Asking({ asker, viewerId }: { asker: RequestAsker | null; viewerId: string }) {
  const who = whoOf(asker, viewerId);
  const key = who.holder
    ? keyOf({ name: who.holder, you: who.you, machine: who.machine })
    : who.machine
      ? 'a machine key'
      : null;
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
  // A limit that was reached is answered or left, not approved.
  const label =
    request.kind === 'claim' && request.state !== 'expired'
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
            {closedMission === 'orphaned' && (
              <>
                The access behind the mission is missing, so every call is refused whatever you
                answer. If that access comes back before this request expires (
                <LocalDate ts={request.expires_at} />
                ), it can be answered then.
              </>
            )}
            {closedMission === 'expired' &&
              'The mission has ended: every call is refused until it is extended.'}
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

export function Context({ view, children }: { view: View; children: React.ReactNode }) {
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
export function AgentSees({
  code,
  riskId,
  urlField,
  url,
}: {
  code: string;
  riskId: string;
  urlField: string;
  url: string;
}) {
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
      {field(urlField, url, true)}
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
