/**
 * The page of "reach this resource" (spec §3.4; ADR
 * a-refused-resource-raises-one-reach-request-telling-nothing-of-it): the type and the ref the
 * agent's call gave, and what the reader's own accounts of the service hold of it, read when
 * they open it. Nothing here says where the resource is on an account the reader does not use:
 * a resource they do not see reads exactly as one that does not exist.
 */
import type { ReactNode } from 'react';
import Link from 'next/link';

import {
  ArgList,
  Button,
  CallBox,
  Callout,
  DecideBar,
  FactColumns,
  Field,
  Hint,
  Mono,
  RequestStatement,
  Select,
} from '@/components/ui';
import { ANSWERS, REQUEST_WORDS, ROUTES } from '@/lib/vocabulary';
import type { ReachFound, ReachResourceView } from '@/server/requests';

import { AgentSays } from './label-view';
import { argumentsOf } from './request-parts';
import styles from './waiting.styles';

interface BodyProps {
  readonly asking: ReactNode;
  readonly state: ReactNode;
  readonly notices: ReactNode;
}

/** What one of the reader's accounts says of the resource. */
function foundSentence(finding: ReachFound): string {
  switch (finding.kind) {
    case 'reached':
      return `On ${finding.account.name}, already reached by this mission: a yes writes nothing.`;
    case 'label':
      return `On ${finding.account.name}, in “${finding.facts.placed?.name ?? ''}”, a label this mission does not hold: a yes adds that label to the mission.`;
    case 'unsorted':
      return `On ${finding.account.name}, in Unsorted: a yes puts it in a label of the account with a rule for it alone.`;
  }
}

/** What the reader's accounts say of the resource, one sentence per finding. */
function findingSentence(view: ReachResourceView): string {
  const { finding } = view;
  switch (finding.kind) {
    case 'instance':
      return 'A resource of this instance: it cannot be granted.';
    case 'not-found':
      return 'Not found on your accounts.';
    case 'choose':
      return 'On several of your accounts this mission does not hold: pick the one a yes touches; the others stay as they are.';
    default:
      return foundSentence(finding);
  }
}

function Refuse({ id }: { id: string }) {
  return (
    <form method="post" action={`/api/requests/${id}/decide`} data-testid="action-refuse">
      <input type="hidden" name="resolution" value="refuse" />
      <Button type="submit" size="lg" variant="secondary">
        {ANSWERS.refuse.label}
      </Button>
    </form>
  );
}

/** The yes the finding offers; none when only a refusal answers it. */
function Grant({ view }: { view: ReachResourceView }) {
  const { finding, request } = view;
  if (!view.can_grant) return null;
  if (finding.kind === 'choose') {
    return (
      <div className={styles.choices} data-testid="reach-candidates">
        {finding.candidates.map((candidate) => (
          <div key={candidate.account.id} data-testid="reach-candidate">
            <p>{foundSentence(candidate)}</p>
            {candidate.kind !== 'label' || view.can_add_label ? (
              <GrantOn requestId={request.id} found={candidate} />
            ) : (
              <p className={styles.quiet}>
                Only a user of every account of the mission may add a label to it.
              </p>
            )}
          </div>
        ))}
      </div>
    );
  }
  if (!('facts' in finding)) return null;
  return <GrantOn requestId={request.id} found={finding} />;
}

/** The yes on one account: it names that account, read anew when it is sent. */
function GrantOn({ requestId, found }: { requestId: string; found: ReachFound }) {
  const finding = found;
  const labels = finding.facts.labels;
  if (finding.kind === 'unsorted' && labels.length === 0) {
    return (
      <p className={styles.empty} data-testid="reach-no-label">
        The account has no label of this type yet: create one on its{' '}
        <Link href={finding.facts.rules_href}>labels and rules page</Link>.
      </p>
    );
  }
  return (
    <form method="post" action={`/api/requests/${requestId}/decide`} data-testid="action-grant">
      <input type="hidden" name="resolution" value="grant" />
      <input type="hidden" name="account_id" value={finding.account.id} />
      {finding.kind === 'unsorted' && (
        <div className={styles.choices}>
          <Field label="Label" htmlFor={`reach-label-${finding.account.id}`}>
            <Select id={`reach-label-${finding.account.id}`} name="label_id" required>
              {labels.map((label) => (
                <option key={label.id} value={label.id}>
                  {label.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      )}
      <DecideBar>
        <Button type="submit" size="lg" variant="primary">
          {finding.kind === 'label'
            ? 'Add this label to the mission'
            : finding.kind === 'unsorted'
              ? 'Put it in this label'
              : 'Mark it granted'}
        </Button>
      </DecideBar>
    </form>
  );
}

export function ReachResourceBody({
  view,
  asking,
  state,
  notices,
}: BodyProps & { view: ReachResourceView }) {
  const { request, cited, finding } = view;
  const open = request.state === 'open';
  return (
    <article className={styles.request} data-testid="request-view" data-kind="reach-resource">
      <RequestStatement
        verb={
          <>
            {asking} asks to reach a resource on{' '}
            <Link href={`${ROUTES.missions}/${view.mission.id}`}>{view.mission.name}</Link>
          </>
        }
        status={state}
      >
        <span data-testid="resource-asked">
          {cited.type} <Mono>{cited.ref}</Mono>
        </span>
      </RequestStatement>
      {notices}
      <AgentSays reason={view.reason} />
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
          <ArgList items={argumentsOf(view.call.arguments)} testId="approval-arguments" />
        )}
      </CallBox>
      {open && (
        <Callout
          tone={finding.kind === 'not-found' || finding.kind === 'instance' ? 'warn' : 'neutral'}
          testId="reach-finding"
        >
          {findingSentence(view)}
        </Callout>
      )}
      {open && 'facts' in finding && (
        <FactColumns
          items={[
            {
              label: 'Resource',
              testId: 'reach-resource',
              value: (
                <>
                  {finding.facts.resource.name}
                  <div>
                    <Mono quiet>{finding.facts.resource.ref}</Mono>
                  </div>
                </>
              ),
            },
            { label: 'Account', testId: 'reach-account', value: finding.account.name },
          ]}
        />
      )}
      {open && finding.kind === 'unsorted' && finding.facts.undecided && (
        <Callout tone="warn" testId="sort-undecided">
          Rule {finding.facts.undecided.position}
          {finding.facts.undecided.label === null
            ? ''
            : `, into “${finding.facts.undecided.label}”,`}{' '}
          tests “{finding.facts.undecided.field}”, which the gateway cannot read on this resource:
          that rule cannot decide, so every later rule waits and the resource stays in Unsorted. Put
          it in a label here, or change that rule on the{' '}
          <Link href={finding.facts.rules_href}>labels and rules page</Link>.
        </Callout>
      )}
      {open && (
        <section aria-labelledby="your-answer" className={styles.answer}>
          <h3 id="your-answer" className={styles.answerTitle}>
            Your answer
          </h3>
          <Grant view={view} />
          <Refuse id={request.id} />
          {finding.kind === 'reached' && view.accounts.length > 0 && (
            <div className={styles.choices} data-testid="reach-rediscover">
              <p className={styles.quiet}>
                If the agent was refused though the mission reaches it, this account’s list may be
                out of date: rediscover it.
              </p>
              {view.accounts.map((account) => (
                <form key={account.id} method="post" action={`/accounts/${account.id}/discover`}>
                  <Button type="submit" variant="secondary">
                    Rediscover {account.name}
                  </Button>
                </form>
              ))}
            </div>
          )}
          <Hint>
            The gateway looks for the resource on your own accounts only. A refusal changes nothing;
            either way the agent’s call runs only when it is sent again.
          </Hint>
        </section>
      )}
    </article>
  );
}
