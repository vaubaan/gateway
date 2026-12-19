/**
 * The pages of "grant this action" and "sort this resource" (spec §3.4): what the gateway read
 * off the refused part, what a yes changes on the account — a right on the label, for every
 * mission holding it; an exact rule placing the resource — and a user's two answers. The yes
 * is a user's edit of the account's sorting, as on its labels and rules page, which the page
 * links to for anything broader.
 */
import type { ReactNode } from 'react';
import Link from 'next/link';

import {
  Button,
  Callout,
  DecideBar,
  FactColumns,
  Field,
  Hint,
  Mono,
  NumberInput,
  RequestStatement,
  Select,
} from '@/components/ui';
import { ANSWERS, formatNumber, ROUTES, SORTING_WORDS } from '@/lib/vocabulary';
import type { GrantActionView, SortResourceView } from '@/server/requests';

import { AgentSays } from './label-view';
import styles from './waiting.styles';

interface BodyProps {
  readonly asking: ReactNode;
  readonly state: ReactNode;
  readonly notices: ReactNode;
}

function missionLink(mission: { readonly id: string; readonly name: string }) {
  return <Link href={`${ROUTES.missions}/${mission.id}`}>{mission.name}</Link>;
}

function periodWord(seconds: number): string {
  return SORTING_WORDS.perPeriod[seconds] ?? SORTING_WORDS.perSeconds(seconds);
}

/** "3 / day, asks first": a right as the label holds it. */
function rightWords(right: { quota: number; periodSeconds: number; gate: string }): string {
  const ask = right.gate === 'approval' ? SORTING_WORDS.asksFirst : SORTING_WORDS.runsFreely;
  return `${formatNumber(right.quota)} ${periodWord(right.periodSeconds)}, ${ask.toLowerCase()}`;
}

/** The right as the yes set it, read off the request's answer. */
function grantedRight(decision: Readonly<Record<string, unknown>> | null): string | null {
  const quota = decision?.quota;
  const period = decision?.period_seconds;
  const gate = decision?.gate;
  if (typeof quota !== 'number' || typeof period !== 'number' || typeof gate !== 'string') {
    return null;
  }
  return rightWords({ quota, periodSeconds: period, gate });
}

export function GrantActionBody({
  view,
  asking,
  state,
  notices,
}: BodyProps & { view: GrantActionView }) {
  const { facts, action, request } = view;
  const label = facts?.label.name ?? request.label?.name ?? null;
  const granted = request.state === 'granted' ? grantedRight(request.decision) : null;
  return (
    <article className={styles.request} data-testid="request-view" data-kind="grant-action">
      <RequestStatement
        verb={
          <>
            {asking} asks for one more action on {missionLink(view.mission)}
          </>
        }
        status={state}
      >
        <span data-testid="action-asked">
          “{action.label}” in {label ? `“${label}”` : 'a label since deleted'} of{' '}
          {view.account.name}
        </span>
      </RequestStatement>
      {notices}
      {request.state === 'granted' && (
        <Callout tone="ok" testId="grant-outcome">
          The label {label ? `“${label}”` : ''} now allows “{action.label}”
          {granted ? `, ${granted}` : ''}: the agent’s next call may pass, and so may every mission
          holding the label.
        </Callout>
      )}
      <AgentSays reason={view.reason} />
      {facts === null ? (
        <Callout tone="warn" testId="grant-label-gone">
          The label was deleted since: there is nothing to grant.
        </Callout>
      ) : (
        <FactColumns
          items={[
            {
              label: 'Action',
              testId: 'grant-action',
              value: (
                <>
                  {action.label}
                  <div>
                    <Mono quiet>{action.risk_id}</Mono>
                  </div>
                </>
              ),
            },
            {
              label: 'Label',
              testId: 'grant-label',
              value: (
                <>
                  {facts.label.name} · {view.account.name}
                  {facts.right_now && (
                    <div className={styles.quiet}>allows it now: {rightWords(facts.right_now)}</div>
                  )}
                </>
              ),
            },
            {
              label: 'Other missions holding the label',
              testId: 'grant-other-missions',
              value:
                facts.other_missions.length === 0
                  ? 'None: the right reaches this mission only.'
                  : facts.other_missions.map((m) => (
                      <div key={m.id}>
                        <Link href={`${ROUTES.missions}/${m.id}`}>{m.name}</Link>
                      </div>
                    )),
            },
          ]}
        />
      )}
      {request.state === 'open' && facts && (
        <section aria-labelledby="your-answer" className={styles.answer}>
          <h3 id="your-answer" className={styles.answerTitle}>
            The right you give the label
          </h3>
          <form
            method="post"
            action={`/api/requests/${request.id}/decide`}
            data-testid="action-grant"
          >
            <input type="hidden" name="resolution" value="grant" />
            <div className={styles.choices}>
              <Field label="Limit" htmlFor="grant-quota" shape="calls, 1 or more">
                <NumberInput
                  id="grant-quota"
                  name="quota"
                  min={1}
                  required
                  defaultValue={facts.defaults.quota}
                />
              </Field>
              <Field label="Period" htmlFor="grant-period">
                <Select
                  id="grant-period"
                  name="period_seconds"
                  defaultValue={String(facts.defaults.periodSeconds)}
                >
                  {facts.periods.map((seconds) => (
                    <option key={seconds} value={seconds}>
                      {periodWord(seconds)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Ask" htmlFor="grant-gate">
                <Select id="grant-gate" name="gate" defaultValue={facts.defaults.gate}>
                  <option value="auto">{SORTING_WORDS.runsFreely}</option>
                  <option value="approval">{SORTING_WORDS.asksFirst}</option>
                </Select>
              </Field>
            </div>
            <DecideBar>
              <Button type="submit" size="lg" variant="primary">
                Grant “{action.label}” to “{facts.label.name}”
              </Button>
            </DecideBar>
          </form>
          <form
            method="post"
            action={`/api/requests/${request.id}/decide`}
            data-testid="action-refuse"
          >
            <input type="hidden" name="resolution" value="refuse" />
            <Button type="submit" size="lg" variant="secondary">
              {ANSWERS.refuse.label}
            </Button>
          </form>
          <Hint>
            The right is the label’s: every mission holding it reads it from its next call. A user
            of the account changes or removes it on the account’s labels and rules page. A refusal
            changes nothing.
          </Hint>
        </section>
      )}
    </article>
  );
}

/** Where the resource is after the yes, and whether that brings it into the mission. */
function sortOutcome(view: SortResourceView): string {
  const placed = view.facts?.placed ?? null;
  if (placed === null) {
    return 'The rule was written, but the account’s rules still leave the resource in Unsorted.';
  }
  return view.in_mission
    ? `The resource is now in “${placed.name}”, a label this mission holds: the agent’s next call reaches it.`
    : `The resource is now in “${placed.name}”, which this mission does not hold: the agent’s next call is refused and raises a request to add that label.`;
}

export function SortResourceBody({
  view,
  asking,
  state,
  notices,
}: BodyProps & { view: SortResourceView }) {
  const { facts, request } = view;
  const name = facts?.resource.name ?? request.resource?.name ?? null;
  return (
    <article className={styles.request} data-testid="request-view" data-kind="sort-resource">
      <RequestStatement
        verb={
          <>
            {asking} asks to sort a resource on {missionLink(view.mission)}
          </>
        }
        status={state}
      >
        <span data-testid="resource-asked">
          {name ?? 'A resource since gone'} of {view.account.name}, in Unsorted
        </span>
      </RequestStatement>
      {notices}
      {request.state === 'granted' && (
        <Callout tone="ok" testId="sort-outcome">
          {sortOutcome(view)}
        </Callout>
      )}
      <AgentSays reason={view.reason} />
      {facts === null ? (
        <Callout tone="warn" testId="sort-resource-gone">
          The resource left the account since: there is nothing to sort.
        </Callout>
      ) : (
        <FactColumns
          items={[
            {
              label: 'Resource',
              testId: 'sort-resource',
              value: (
                <>
                  {facts.resource.name}
                  <div>
                    <Mono quiet>{facts.resource.ref}</Mono>
                  </div>
                </>
              ),
            },
            {
              label: 'Account',
              testId: 'sort-account',
              value: (
                <>
                  {view.account.name}
                  {facts.resource.type && (
                    <div className={styles.quiet}>type: {facts.resource.type}</div>
                  )}
                </>
              ),
            },
          ]}
        />
      )}
      {request.state === 'open' && facts?.undecided && (
        <Callout tone="warn" testId="sort-undecided">
          Rule {facts.undecided.position}
          {facts.undecided.label === null ? '' : `, into “${facts.undecided.label}”,`} tests “
          {facts.undecided.field}”, which the gateway cannot read on this resource: that rule cannot
          decide, so every later rule waits and the resource stays in Unsorted. Put it in a label
          here, or change that rule on the{' '}
          <Link href={facts.rules_href}>labels and rules page</Link>.
        </Callout>
      )}
      {request.state === 'open' && facts && (
        <section aria-labelledby="your-answer" className={styles.answer}>
          <h3 id="your-answer" className={styles.answerTitle}>
            The label it goes to
          </h3>
          {facts.labels.length === 0 ? (
            <p className={styles.empty} data-testid="sort-no-label">
              The account has no label of this type yet: create one on its{' '}
              <Link href={facts.rules_href}>labels and rules page</Link>.
            </p>
          ) : (
            <form
              method="post"
              action={`/api/requests/${request.id}/decide`}
              data-testid="action-grant"
            >
              <input type="hidden" name="resolution" value="grant" />
              <div className={styles.choices}>
                <Field label="Label" htmlFor="sort-label">
                  <Select id="sort-label" name="label_id" required>
                    {facts.labels.map((label) => (
                      <option key={label.id} value={label.id}>
                        {label.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <DecideBar>
                <Button type="submit" size="lg" variant="primary">
                  Put it in this label
                </Button>
              </DecideBar>
            </form>
          )}
          <form
            method="post"
            action={`/api/requests/${request.id}/decide`}
            data-testid="action-refuse"
          >
            <input type="hidden" name="resolution" value="refuse" />
            <Button type="submit" size="lg" variant="secondary">
              {ANSWERS.refuse.label}
            </Button>
          </form>
          <Hint>
            A yes writes a rule for this resource alone, at the top of the account’s rules. For a
            broader rule, write it on the account’s{' '}
            <Link href={facts.rules_href} data-testid="sort-rules-link">
              labels and rules page
            </Link>{' '}
            instead. The resource lands where the rules put it, which may still not be a label of
            this mission. A refusal changes nothing.
          </Hint>
        </section>
      )}
    </article>
  );
}
