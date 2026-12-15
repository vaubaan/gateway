/**
 * What "Waiting for you" says of one request, shared by the home (a row with
 * its answers) and the inbox (an item of the list): who asks, what, on which
 * mission, what is left. Server components and pure helpers; the sentences are
 * the vocabulary's.
 */
import { Avatar, breakable, InboxItem, InboxList, Mono } from '@/components/ui';
import {
  agoSentence,
  asker,
  ASKED_FIRST,
  limitReachedOn,
  missionReachedLimit,
  periodNow,
  REQUEST_WORDS,
  roomLeft,
  until,
  usedOf,
} from '@/lib/vocabulary';
import type { PlacementAsk } from '@/server/accounts/placement-asks';
import type { RequestAsker, RequestCall, RequestSummary, WaitingItem } from '@/server/requests';
import { inboxRequestPath } from '@/server/requests/url';

/** Who asks, as a page names them. */
export interface Who {
  /** What the mark is drawn from: the holder's name, else the agent's label, else "agent". */
  readonly name: string;
  readonly machine: boolean;
  readonly you: boolean;
  /** "codex, with Carol’s key", "codex, with your key", "An agent with the machine key nightly", "An agent". */
  readonly words: string;
  readonly holder: string | null;
  readonly agent: string | null;
}

export function whoOf(asked: RequestAsker | null, viewerId: string): Who {
  const machine = asked?.token_kind === 'named';
  const you = asked?.user_id === viewerId;
  const holder = asked?.holder ?? null;
  const agent = asked?.agent_label ?? null;
  return {
    name: holder ?? agent ?? 'agent',
    machine,
    you,
    holder,
    agent,
    words: asker({ holder, machine, you, agent }),
  };
}

export function WhoMark({ who, size = 'md' }: { who: Who; size?: 'xs' | 'sm' | 'md' }) {
  return <Avatar name={who.name} kind={who.machine ? 'machine' : 'person'} size={size} />;
}

/** The permissions a request is about, in words: "Merge to a protected branch", "A and 1 more". */
export function permissionsOf(request: RequestSummary): string {
  const [first, ...others] = request.risks.map((risk) => risk.label);
  if (first === undefined) return request.risk_label;
  if (others.length === 0) return first;
  return `${first} and ${others.length} more`;
}

/**
 * What the agent wants to do, as the head of an approval request: what the
 * tool does in a few words, then the resource the call resolves to — "Merge a
 * pull request · acme-org/app". Composed from what the gateway already knows
 * of the call, never written per request: the title is the plugin's
 * (`toolTitles`), and a tool without one is printed by its name, as the
 * protocol spells it. The permission the call needs is said right under it,
 * by the page.
 */
/**
 * The resource, a reference a person may quote (`acme-org/app`, a page id): whole on its line
 * when it fits, else broken between its words, and inside one only when a word alone is wider
 * than the column. Never `nowrap`: a long id would push the column it sits in (the inbox list)
 * over the item beside it.
 */
const RESOURCE = 'inline-block max-w-full [overflow-wrap:anywhere]';

export function CallHeadline({ call }: { call: RequestCall }) {
  return (
    <span data-testid="call-headline">
      {call.title ?? <Mono>{call.tool}</Mono>}
      {call.resource && (
        <>
          {' '}
          · <span className={RESOURCE}>{breakable(call.resource)}</span>
        </>
      )}
    </span>
  );
}

/**
 * What a permission request asks, in the words of the macro-actions: "“Set up” on Stripe",
 * "“Set up” on Stripe and 1 more"; its permissions when no macro-action holds them.
 */
export function askedOf(request: RequestSummary): string {
  const [first, ...others] = request.actions;
  if (first === undefined) return permissionsOf(request);
  const head = `“${first.label}” on ${first.service}`;
  return others.length === 0 ? head : `${head} and ${others.length} more`;
}

/** The head of a permission request: what it asks, then the resource the refused call named. */
export function PermissionHeadline({ request }: { request: RequestSummary }) {
  const resource = request.call?.resource;
  return (
    <span data-testid="permission-headline">
      Permission requested: {askedOf(request)}
      {resource && (
        <>
          {' '}
          · <span className={RESOURCE}>{breakable(resource)}</span>
        </>
      )}
    </span>
  );
}

/** "refused “List webhook endpoints”": the call a permission request comes from. */
function RefusedCall({ call }: { call: RequestCall }) {
  return <>refused “{call.title ?? <Mono>{call.tool}</Mono>}”</>;
}

/** The statement of a row: what the agent wants to do (an approval), or that a limit was reached. */
export function titleOf(item: WaitingItem): React.ReactNode {
  const { request } = item;
  if (request.kind === 'label') return labelAsked(request);
  if (request.kind === 'account') return accountAsked(request);
  if (request.kind === 'permission') return <PermissionHeadline request={request} />;
  if (request.kind !== 'approval') {
    return missionReachedLimit(request.mission.name, item.period_seconds);
  }
  return request.call ? <CallHeadline call={request.call} /> : permissionsOf(request);
}

/** "Label requested: “scratch”": a request for one more label, by the label's name. */
function labelAsked(request: WaitingItem['request']): string {
  const name = request.label?.name;
  return name ? `Label requested: “${name}”` : 'Label requested: a label since deleted';
}

/** "Account requested: GitHub": a request for one more account, by its service. */
function accountAsked(request: WaitingItem['request']): string {
  return `Account requested: ${request.service?.name ?? 'a service'}`;
}

/** The shorter statement of an inbox item. */
export function shortTitleOf(item: WaitingItem): React.ReactNode {
  const { request } = item;
  if (request.kind === 'permission') return <PermissionHeadline request={request} />;
  if (request.kind === 'label') return labelAsked(request);
  if (request.kind === 'account') return accountAsked(request);
  if (request.kind !== 'approval') return limitReachedOn(request.risk_label, item.period_seconds);
  return request.call ? <CallHeadline call={request.call} /> : permissionsOf(request);
}

/** "resets in 13 h"; `null` for a mission whose limits never reset. */
export function resetWords(periodEnd: string | null, now: Date): string | null {
  return periodEnd ? `resets ${until(periodEnd, now)}` : null;
}

/**
 * The line under the statement, on the home: who and where, the permission
 * the call needs (the statement above says what the agent wants to do), why
 * it is asked, the room left.
 */
export function WaitingDescription({ item, who, now }: { item: WaitingItem; who: Who; now: Date }) {
  const { request, budget, period, period_seconds: periodSeconds } = item;
  const [line] = budget;
  if (request.kind === 'permission')
    return (
      <>
        {who.words}, on {request.mission.name}
        {request.call && (
          <>
            {' '}
            · <RefusedCall call={request.call} />
          </>
        )}
      </>
    );
  if (request.kind === 'label')
    return (
      <>
        {who.words}, on {request.mission.name} · asks for one more label
      </>
    );
  if (request.kind === 'account')
    return (
      <>
        {who.words}, on {request.mission.name} · asks for one more account
      </>
    );
  if (request.kind === 'approval') {
    return (
      <>
        {who.words}, on {request.mission.name} · needs “{permissionsOf(request)}” · {ASKED_FIRST}
        {line && <> · {roomLeft(line.remaining, line.quota, periodNow(periodSeconds))}</>}
      </>
    );
  }
  const reset = resetWords(period.end, now);
  return (
    <>
      {request.risk_label}
      {line && <> · {usedOf(line.consumed, line.quota)}</>} · {who.words} · stopped on it until{' '}
      {reset ? `the limit ${reset} or your answer` : 'your answer'}
    </>
  );
}

/** The list of the inbox: one item per open request, the one beside it marked. */
export function WaitingList({
  items,
  placements = [],
  currentId,
  viewerId,
  now,
  footer,
}: {
  items: readonly WaitingItem[];
  /** New resources a rule asked a validator about: answered on the account's rules page. */
  placements?: readonly PlacementAsk[];
  currentId: string | null;
  viewerId: string;
  now: Date;
  footer?: React.ReactNode;
}) {
  return (
    <InboxList label="Open requests" footer={footer} testId="waiting-list">
      {items.map((item) => {
        const who = whoOf(item.asker, viewerId);
        const { request } = item;
        const reset = resetWords(item.period.end, now);
        return (
          <InboxItem
            key={request.id}
            href={inboxRequestPath(request.id)}
            current={request.id === currentId}
            who={<WhoMark who={who} size="sm" />}
            title={shortTitleOf(item)}
            context={
              <>
                {/* The head says what the agent wants to do; the permission it needs is the second line. */}
                {request.kind === 'permission' && request.call && (
                  <>
                    <RefusedCall call={request.call} /> ·{' '}
                  </>
                )}
                {request.kind === 'approval' && request.call && (
                  <>needs “{permissionsOf(request)}” · </>
                )}
                {request.mission.name} · {who.words}
              </>
            }
            meta={
              request.kind !== 'claim'
                ? `${agoSentence(request.created_at, now)} · expires ${until(request.expires_at, now)}`
                : `${agoSentence(request.created_at, now)}${reset ? ` · ${reset} anyway` : ''}`
            }
            testId={`waiting-item-${request.id}`}
          />
        );
      })}
      {placements.map((ask) => (
        <InboxItem
          key={`${ask.account_id}:${ask.resource_ref}`}
          href={ask.href}
          who={<Avatar name={ask.account_name} kind="machine" size="sm" />}
          title={REQUEST_WORDS.placementTitle(ask.resource_name, ask.label)}
          context={REQUEST_WORDS.placementContext(ask.account_name, ask.rule)}
          meta={agoSentence(ask.since, now)}
          testId={`waiting-placement-${ask.resource_ref}`}
        />
      ))}
    </InboxList>
  );
}

/** "In the last 24 hours: 3 approved, 1 refused." */
export function answeredWords(answered: readonly RequestSummary[]): string {
  const by = (state: RequestSummary['state']): number =>
    answered.filter((request) => request.state === state).length;
  return REQUEST_WORDS.answeredLastDay(by('granted'), by('refused'), by('expired'));
}
