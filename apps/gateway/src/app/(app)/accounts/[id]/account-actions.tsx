'use client';

/**
 * The acts of the "Users" section (spec §2.3, §7.3): removing a user and leaving ask before
 * they happen, each in a dialog that states the consequence first, then submits a plain POST
 * form — the handler checks the origin and the session like every other mutation, and
 * answers with a redirect and a note. Adding a user is a plain form.
 */
import { useId } from 'react';

import { Button, ConfirmSubmit, Field, Input } from '@/components/ui';
import { ACCOUNT_ACTIONS, count, TERMS } from '@/lib/vocabulary';

import styles from '../accounts.styles';

/**
 * What a removal or a departure does to the missions of the person who goes: nothing to the
 * missions nor their keys (A3); the person no longer reaches them.
 */
function missionsConsequence(who: string, missions: number): string {
  const you = who === 'You';
  return missions === 0
    ? `none of ${you ? 'your' : 'their'} missions uses it today.`
    : `the ${count(missions, TERMS.mission)} ${you ? 'you' : 'they'} created on it ${missions === 1 ? 'keeps' : 'keep'} running with ${missions === 1 ? 'its' : 'their'} keys, out of ${you ? 'your' : 'their'} reach.`;
}

export function RemoveUser({
  action,
  who,
  missions,
}: {
  /** `POST /accounts/<id>/users/<userId>/remove`. */
  action: string;
  /** Who stops being a user, as the row names them. */
  who: string;
  /** How many of their running missions use the account. */
  missions: number;
}) {
  return (
    <ConfirmSubmit
      action={action}
      label={ACCOUNT_ACTIONS.removeUser}
      ariaLabel={`Remove ${who} from the users of this account`}
      variant="danger"
      title={`Remove ${who}?`}
      consequence={
        <>
          {who} can no longer use this account in their missions;{' '}
          {missionsConsequence(who, missions)} Adding them again gives them those missions back.
        </>
      }
      confirmLabel="Remove the user"
      tone="danger"
      hint="Recorded in the activity, like every change."
      testId="remove-user"
    />
  );
}

export function LeaveAccount({
  action,
  account,
  missions,
}: {
  /** `POST /accounts/<id>/leave`. */
  action: string;
  account: string;
  /** How many of the reader's running missions use the account. */
  missions: number;
}) {
  return (
    <ConfirmSubmit
      action={action}
      label={ACCOUNT_ACTIONS.leave}
      ariaLabel={`Leave ${account}`}
      variant="danger"
      title={`Leave ${account}?`}
      consequence={
        <>
          It stays with its other users, and you no longer see it;{' '}
          {missionsConsequence('You', missions)} One of its users can add you again.
        </>
      }
      confirmLabel="Leave the account"
      tone="danger"
      hint="Recorded in the activity, like every change."
      testId="leave-account"
    />
  );
}

export function AddUserForm({ action }: { action: string }) {
  const id = useId();
  return (
    <form method="post" action={action} className={styles.editor} data-testid="add-user-form">
      <Field label="Email" htmlFor={id} hint="A person who signed in to this gateway once.">
        <Input
          id={id}
          name="email"
          type="email"
          autoComplete="off"
          placeholder="colleague@example.com"
          required
        />
      </Field>
      <div className={styles.editorActions}>
        <Button type="submit" size="sm" variant="primary">
          {ACCOUNT_ACTIONS.addUser}
        </Button>
      </div>
    </form>
  );
}
