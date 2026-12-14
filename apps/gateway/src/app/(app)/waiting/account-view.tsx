/**
 * The page of a request for one more account (spec §3.3 bis): what the agent says, the
 * service it asked one more account of, and for each account of that service this validator
 * answers for, a yes with the label they pick, or one no. "No label" is not offered, nor is
 * "open": the mission is given a label of the account.
 */
import type { ReactNode } from 'react';
import Link from 'next/link';

import { Button, Callout, DecideBar, RequestStatement, Select } from '@/components/ui';
import { ANSWERS, ROUTES } from '@/lib/vocabulary';
import type { AccountView } from '@/server/requests';

import styles from './waiting.styles';

export function AccountBody({
  view,
  asking,
  state,
  notices,
}: {
  view: AccountView;
  asking: ReactNode;
  state: ReactNode;
  notices: ReactNode;
}) {
  const open = view.request.state === 'open';
  const action = `/api/requests/${view.request.id}/decide`;
  return (
    <article className={styles.request} data-testid="request-view" data-kind="account">
      <RequestStatement
        verb={
          <>
            {asking} asks for one more account on{' '}
            <Link href={`${ROUTES.missions}/${view.mission.id}`}>{view.mission.name}</Link>
          </>
        }
        status={state}
      >
        <span data-testid="account-asked">An account of {view.service.name}</span>
      </RequestStatement>
      {notices}
      {view.request.state === 'granted' && (
        <Callout tone="ok" testId="account-outcome">
          {view.accounts[0]?.name ?? 'The account'} was added to the mission: the agent’s next call
          reaches what its label holds.
        </Callout>
      )}
      <h3>The agent says</h3>
      <blockquote data-testid="permission-reason">{view.reason}</blockquote>
      <p data-testid="account-note">{view.note}</p>
      {open && (
        <DecideBar>
          {view.accounts.map((account) => (
            <form
              key={account.id}
              method="post"
              action={action}
              data-testid="action-grant"
              data-account={account.name}
            >
              <input type="hidden" name="resolution" value="grant" />
              <input type="hidden" name="account_id" value={account.id} />
              <Select
                name="label_id"
                aria-label={`The label ${account.name} is given with`}
                data-testid="account-label"
                defaultValue={account.labels[0]?.id}
              >
                {account.labels.map((label) => (
                  <option key={label.id} value={label.id}>
                    {label.name}
                  </option>
                ))}
              </Select>
              <Button
                type="submit"
                size="lg"
                variant="primary"
                disabled={account.labels.length === 0}
              >
                Add {account.name} to the mission
              </Button>
            </form>
          ))}
          <form method="post" action={action} data-testid="action-refuse">
            <input type="hidden" name="resolution" value="refuse" />
            <Button type="submit" size="lg" variant="secondary">
              {ANSWERS.refuse.label}
            </Button>
          </form>
        </DecideBar>
      )}
    </article>
  );
}
