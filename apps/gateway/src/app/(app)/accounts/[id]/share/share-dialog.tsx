'use client';

/**
 * "Share" (spec §4.2, §7.3), as a dialog over the account page: a person by
 * email, or a team. A share gives the whole account (ADR
 * a-share-gives-the-whole-connection): the person or the team uses it in their
 * missions and shares it on as its owner does, and each mission still holds only
 * what is written in it. The dialog opens for whoever holds the account.
 *
 * When the share would bring stopped missions back (spec §2.3), the dialog
 * comes back from the first post with their names: the account is shared by a
 * second post that carries exactly the missions the person sharing was shown.
 */
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';

import { Button, Dialog, Field, Input, Select } from '@/components/ui';
import { ACTIONS, formatNumber } from '@/lib/vocabulary';

import styles from '../../accounts.styles';

/** The link beside the teams when one of them shows its id instead of a name. */
const TEAM_WITHOUT_NAME = 'Why a team shows an id';

export interface ShareInitial {
  readonly targetKind: 'user' | 'group';
  readonly email: string;
  readonly groupId: string;
}

/** What the first post found the share would bring back; confirmed by the second. */
export interface ShareRestore {
  readonly holder: string;
  readonly missions: readonly {
    readonly id: string;
    readonly name: string;
    readonly creator: string;
  }[];
}

/** The names of the form fields; the server reads these (`SHARE_FIELDS`). */
export interface ShareFields {
  readonly targetKind: string;
  readonly email: string;
  readonly group: string;
  readonly restore: string;
}

export function ShareDialog({
  action,
  closeHref,
  account,
  fields,
  teams,
  teamsHelp,
  initial,
  restore,
}: {
  /** `POST /accounts/<id>/shares`. */
  action: string;
  /** The account page, without the dialog. */
  closeHref: string;
  account: string;
  fields: ShareFields;
  /** Each team as one line (`groupNamingText`): an option holds no link. */
  teams: readonly { readonly id: string; readonly name: string }[];
  /**
   * Where the handbook explains a team shown by its id (Entra ID, `GroupNaming.help`);
   * `null` when every team shows a name.
   */
  teamsHelp: string | null;
  initial: ShareInitial;
  restore: ShareRestore | null;
}) {
  const router = useRouter();
  const formId = useId();
  const [confirming, setConfirming] = useState(restore !== null);
  const [targetKind, setTargetKind] = useState(initial.targetKind);
  const close = () => router.push(closeHref);

  if (confirming && restore) {
    const n = restore.missions.length;
    const one = n === 1;
    return (
      <Dialog
        open
        onClose={close}
        testId="share-confirm"
        title={`Share and bring ${one ? 'a stopped mission' : `${formatNumber(n)} stopped missions`} back?`}
        description={
          <>
            {one ? 'This mission was' : 'These missions were'} written on this account by someone
            who lost it since, and {one ? 'refuses' : 'refuse'} every call today. Once{' '}
            {restore.holder} holds this account, {one ? 'it serves' : 'they serve'} calls again at
            once, with the key {one ? 'its agent already holds' : 'their agents already hold'} and{' '}
            {one ? 'its' : 'their'} limits as they were.
          </>
        }
        footer={
          <>
            <Button type="submit" form={formId} variant="primary">
              Share and bring {one ? 'it' : 'them'} back
            </Button>
            <Button type="button" onClick={() => setConfirming(false)}>
              Change who
            </Button>
            <Button type="button" variant="ghost" onClick={close}>
              {ACTIONS.cancel}
            </Button>
          </>
        }
      >
        <ul className={styles.restores} data-testid="share-restores">
          {restore.missions.map((mission) => (
            <li key={mission.id}>
              <strong>{mission.name}</strong> — written by {mission.creator}
            </li>
          ))}
        </ul>
        <form id={formId} method="post" action={action}>
          <input type="hidden" name={fields.targetKind} value={initial.targetKind} />
          {initial.targetKind === 'user' ? (
            <input type="hidden" name={fields.email} value={initial.email} />
          ) : (
            <input type="hidden" name={fields.group} value={initial.groupId} />
          )}
          {restore.missions.map((mission) => (
            <input key={mission.id} type="hidden" name={fields.restore} value={mission.id} />
          ))}
        </form>
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      onClose={close}
      testId="share-dialog"
      title={`Share ${account}`}
      description={
        <>
          They will be able to use the whole account in their missions and share it on, as you do;
          each mission holds only what is written in it.
        </>
      }
      footer={
        <>
          <Button type="submit" form={formId} variant="primary">
            {ACTIONS.share}
          </Button>
          <Button type="button" variant="ghost" onClick={close}>
            {ACTIONS.cancel}
          </Button>
        </>
      }
      hint="Remove it at any time; the missions that depend on it stop."
    >
      <form id={formId} method="post" action={action}>
        <div className={styles.target}>
          <Field label="With" htmlFor={`${formId}-kind`}>
            <Select
              id={`${formId}-kind`}
              name={fields.targetKind}
              value={targetKind}
              onChange={(event) => setTargetKind(event.target.value === 'group' ? 'group' : 'user')}
            >
              <option value="user">A person</option>
              <option value="group" disabled={teams.length === 0}>
                A team{teams.length === 0 ? ' (none yet)' : ''}
              </option>
            </Select>
          </Field>
          {targetKind === 'user' ? (
            <Field
              label="Email"
              shape="the one they sign in with"
              htmlFor={`${formId}-email`}
              hint="They must have signed in to this gateway once."
            >
              <Input
                id={`${formId}-email`}
                name={fields.email}
                type="email"
                required
                autoComplete="off"
                defaultValue={initial.email}
                placeholder="colleague@example.com"
              />
            </Field>
          ) : (
            <Field
              label="Team"
              htmlFor={`${formId}-team`}
              hint={
                <>
                  Every member of the team, now and later, holds this account.
                  {teamsHelp !== null && (
                    <>
                      {' '}
                      <a href={teamsHelp} rel="noreferrer noopener" target="_blank">
                        {TEAM_WITHOUT_NAME}
                      </a>
                    </>
                  )}
                </>
              }
            >
              <Select id={`${formId}-team`} name={fields.group} defaultValue={initial.groupId}>
                {teams.map((team) => (
                  <option key={team.id} value={team.id}>
                    {team.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </div>
      </form>
    </Dialog>
  );
}
