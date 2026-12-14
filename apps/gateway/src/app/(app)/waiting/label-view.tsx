/**
 * The page of a request for one more label (spec §3.3 bis): what the agent says, the refused
 * call in clear while the request is open, the label it would add and what that means, and a
 * validator's two answers. The pieces every request page shares come from `request-parts.tsx`.
 */
import type { ReactNode } from 'react';
import Link from 'next/link';

import {
  ArgList,
  Button,
  CallBox,
  Callout,
  DecideBar,
  Mono,
  RequestStatement,
  type ArgItem,
} from '@/components/ui';
import { ANSWERS, REQUEST_WORDS, ROUTES } from '@/lib/vocabulary';
import type { LabelView } from '@/server/requests';

import styles from './waiting.styles';

export function LabelBody({
  view,
  asking,
  state,
  notices,
  args,
}: {
  view: LabelView;
  asking: ReactNode;
  state: ReactNode;
  notices: ReactNode;
  args: ArgItem[];
}) {
  const name = view.request.label?.name ?? null;
  return (
    <article className={styles.request} data-testid="request-view" data-kind="label">
      <RequestStatement
        verb={
          <>
            {asking} asks for one more label on{' '}
            <Link href={`${ROUTES.missions}/${view.mission.id}`}>{view.mission.name}</Link>
          </>
        }
        status={state}
      >
        <span data-testid="label-asked">
          {name ? `“${name}”` : 'A label since deleted'} of {view.account.name}
        </span>
      </RequestStatement>
      {notices}
      {view.request.state === 'granted' && (
        <Callout tone="ok" testId="label-outcome">
          The label was added to the mission: the agent’s next call reaches what it holds.
        </Callout>
      )}
      <h3>The agent says</h3>
      <blockquote data-testid="permission-reason">{view.reason}</blockquote>
      <CallBox
        label={REQUEST_WORDS.exactlySent}
        aside={
          <span data-testid="approval-tool">
            {REQUEST_WORDS.tool} <Mono>{view.call.tool}</Mono>
          </span>
        }
      >
        {view.call.arguments_erased ? (
          <p className={styles.erased} data-testid="approval-arguments-erased">
            {REQUEST_WORDS.erased}
          </p>
        ) : (
          <ArgList items={args} testId="approval-arguments" />
        )}
      </CallBox>
      <p data-testid="label-note">{view.note}</p>
      {view.request.state === 'open' && name && (
        <YesOrNo requestId={view.request.id} yes={`Add “${name}” to the mission`} />
      )}
    </article>
  );
}

/** A validator's two answers: the yes says what it does. */
function YesOrNo({ requestId, yes }: { requestId: string; yes: string }) {
  return (
    <DecideBar>
      <form method="post" action={`/api/requests/${requestId}/decide`} data-testid="action-grant">
        <input type="hidden" name="resolution" value="grant" />
        <Button type="submit" size="lg" variant="primary">
          {yes}
        </Button>
      </form>
      <form method="post" action={`/api/requests/${requestId}/decide`} data-testid="action-refuse">
        <input type="hidden" name="resolution" value="refuse" />
        <Button type="submit" size="lg" variant="secondary">
          {ANSWERS.refuse.label}
        </Button>
      </form>
    </DecideBar>
  );
}
