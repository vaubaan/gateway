/**
 * `/admin/users` — People: everyone who signed in, and the administrator's
 * deactivation of one (spec §2.3 "creator removed from the IdP"; ADR
 * operator-deactivates-a-user). The gateway stores no directory: a person is
 * listed once they have signed in. Deactivating is offboarding without the
 * identity provider: no sign-in, no session, no key, connected apps
 * disconnected; they reach no mission any more, and the missions and their keys keep
 * working (A3). The act is asked first, with what it stops.
 *
 * Each person says the sign-in provider they signed in through: one person
 * signing in through two sign-in providers is two people here, and the gateway never
 * joins them. Under the list, the invitations: the addresses administrators
 * allowed to sign in (spec §0 "Invitation"), with "Invite" and "Remove" (asked
 * first: it stops the next sign-ins, not an open session).
 *
 * The administrators live here (ADR administrators-live-in-the-instance): "Make
 * administrator" and "No longer administrator" on a person, and a section listing
 * every designation — people, addresses waiting for their first sign-in, groups of a
 * provider — with "Remove". An act that would leave no administrator a way in is
 * refused. When the configuration's admin rule changed since it was applied, the
 * section says so and offers to apply it: the configuration grants nothing by itself.
 */
import { GroupName } from '@/components/groups/GroupName';
import styles from '@/components/settings/settings.styles';
import { NoticeBanner } from '@/components/accounts/parts';
import {
  Avatar,
  Button,
  ConfirmSubmit,
  DataTable,
  EmptyState,
  Field,
  Hint,
  Input,
  Mono,
  PageHeader,
  Select,
  Section,
  type Column,
} from '@/components/ui';
import { requireOperator } from '@/lib/auth/session';
import { groupNaming, type GroupNaming } from '@/lib/groups/group-naming';
import { takeNotice, type PageSearchParams } from '@/lib/accounts/session';
import {
  DOC_PAGES,
  ago,
  NOTIFICATION_WORDS,
  qualifiers,
  ROLE_WORDS,
  SETTINGS_ACTIONS,
  SETTINGS_PAGES,
  shortDate,
} from '@/lib/vocabulary';
import { isOperator } from '@/server/auth';
import type { GatewayRoot } from '@/server/compose';
import { issuerKey } from '@/server/config';
import { entraSignInProviderIds } from '@/server/groups/group-names';
import type { Designation } from '@/server/store';
import { USERS_PAGE, type InvitationView, type UserView } from '@/server/users';
import { MS_PER_DAY } from '@vaubaan/shared/time';

export const dynamic = 'force-dynamic';

/** "now", "4 h", "yesterday", then the day: a sign-in of last month reads as a date. */
function lastSignIn(iso: string | null, now: Date): string {
  if (!iso) return 'never';
  return now.getTime() - new Date(iso).getTime() < 2 * MS_PER_DAY
    ? ago(iso, now)
    : shortDate(iso, now);
}

export default async function PeoplePage({ searchParams }: { searchParams: PageSearchParams }) {
  const { root, principal } = await requireOperator();
  const lifetimeHours = (await root.auth.sessionLifetime.state()).hours;
  const params = await searchParams;
  const notice = await takeNotice(root, principal.sessionId, params);
  const [users, invitations, signInProviders, administrators, drift, channels] = await Promise.all([
    root.users.service.list(),
    root.users.invitations.list(),
    root.auth.signInProviders.views(),
    root.auth.administrators.current(),
    root.auth.administrators.configurationDrift(),
    // How many channels each person receives notifications on, never which (spec §4.2 bis).
    root.notifications.channelCounts(),
  ]);
  const emailOfUser = new Map(users.map((view) => [view.user.id, view.user.email]));
  const designatedGroups = await designatedGroupNamings(
    root,
    administrators.designations,
    entraSignInProviderIds(signInProviders),
  );
  const groupSignInProviders = signInProviders.filter((p) => p.kind !== 'local');
  const local = signInProviders.find((p) => p.kind === 'local') ?? null;
  const sendsMail = root.auth.sendsMail;
  const isLocal = (view: UserView): boolean =>
    local !== null &&
    view.user.issuer !== null &&
    issuerKey(view.user.issuer) === issuerKey(local.issuer);
  const signInProviderIdOf = (view: UserView): string | null => {
    const key = view.user.issuer === null ? null : issuerKey(view.user.issuer);
    return signInProviders.find((p) => issuerKey(p.issuer) === key)?.id ?? null;
  };
  const signInProviderOf = (view: UserView): string => {
    const key = view.user.issuer === null ? null : issuerKey(view.user.issuer);
    return (
      signInProviders.find((p) => issuerKey(p.issuer) === key)?.name ?? 'a removed sign-in provider'
    );
  };
  const self = principal.kind === 'user' ? principal.user.id : null;
  const now = new Date();
  const nameOf = (view: UserView) => view.user.displayName ?? view.user.email;

  const columns: readonly Column<UserView>[] = [
    {
      id: 'person',
      header: 'Person',
      cell: (view) => {
        const active = view.user.status === 'active';
        const administrator =
          active &&
          isOperator(
            {
              id: view.user.id,
              email: view.user.email,
              signInProviderId: signInProviderIdOf(view),
              groups: view.groupRecords,
            },
            administrators,
          );
        const words = qualifiers([
          view.user.id === self && ROLE_WORDS.you,
          administrator && ROLE_WORDS.admin,
        ]);
        return (
          <span className={styles.named}>
            <Avatar name={nameOf(view)} muted={!active} />
            <span className={styles.namedText}>
              <span>
                <span className={styles.name}>{nameOf(view)}</span>
                {words && <span className={styles.quiet}> {words}</span>}
              </span>
              {view.user.displayName && <span className={styles.sub}>{view.user.email}</span>}
              {(channels.get(view.user.id) ?? 0) > 0 && (
                <span className={styles.sub} data-testid="person-channels">
                  {NOTIFICATION_WORDS.receivesOn(channels.get(view.user.id) ?? 0)}
                </span>
              )}
            </span>
          </span>
        );
      },
    },
    {
      id: 'signInProvider',
      header: 'Signed in with',
      cell: (view) => <span className={styles.quiet}>{signInProviderOf(view)}</span>,
    },
    {
      id: 'teams',
      header: 'Teams',
      cell: (view) =>
        view.groups.length === 0 ? <span className={styles.quiet}>—</span> : view.groups.join(', '),
    },
    {
      id: 'sign-in',
      header: 'Last sign-in',
      nowrap: true,
      cell: (view) => (
        <span className={styles.quiet}>{lastSignIn(view.user.lastLoginAt, now)}</span>
      ),
    },
    {
      id: 'state',
      header: 'State',
      nowrap: true,
      cell: (view) =>
        view.user.status === 'active' ? (
          ''
        ) : (
          <span className={styles.quiet}>
            deactivated{view.user.removedAt ? ` ${shortDate(view.user.removedAt, now)}` : ''}
          </span>
        ),
    },
  ];

  const invitationColumns: readonly Column<InvitationView>[] = [
    { id: 'email', header: 'Address', cell: (invitation) => <Mono>{invitation.email}</Mono> },
    {
      id: 'by',
      header: 'Invited by',
      cell: (invitation) => <span className={styles.quiet}>{invitation.invitedBy ?? '—'}</span>,
    },
    {
      id: 'when',
      header: 'When',
      nowrap: true,
      cell: (invitation) => (
        <span className={styles.quiet}>{shortDate(invitation.createdAt, now)}</span>
      ),
    },
    {
      id: 'state',
      header: 'Signed in',
      nowrap: true,
      cell: (invitation) =>
        invitation.signedIn ? 'yes' : <span className={styles.quiet}>not yet</span>,
    },
  ];

  return (
    <>
      <PageHeader
        doc={DOC_PAGES.people}
        title={SETTINGS_PAGES.people.title}
        lede={SETTINGS_PAGES.people.lede}
      />
      <NoticeBanner notice={notice} />
      <Section first>
        {users.length === 0 ? (
          <EmptyState title="Nobody has signed in yet." testId="no-people" />
        ) : (
          <DataTable
            caption="Everyone who has signed in to this gateway"
            columns={columns}
            rows={users}
            rowKey={(view) => view.user.id}
            rowTone={(view) => (view.user.status === 'active' ? undefined : 'quiet')}
            actions={(view) => {
              const base = `${USERS_PAGE}/${encodeURIComponent(view.user.id)}`;
              if (view.user.status !== 'active') {
                return (
                  <form method="post" action={`${base}/reactivate`}>
                    <Button
                      type="submit"
                      size="sm"
                      aria-label={`Reactivate ${view.user.email}`}
                      title="They may sign in again. Teams from the identity provider return at that sign-in; local teams, connected apps and accounts given to someone else do not come back by themselves."
                    >
                      {SETTINGS_ACTIONS.reactivate}
                    </Button>
                  </form>
                );
              }
              const toggle = administrators.userIds.has(view.user.id) ? (
                <ConfirmSubmit
                  action={`${base}/unmake-administrator`}
                  label="No longer administrator"
                  ariaLabel={`${view.user.email} no longer administers`}
                  variant="ghost"
                  tone="danger"
                  title={`${nameOf(view)} no longer administers this gateway?`}
                  consequence="Their next page no longer shows Administration. Refused if nobody else would have a way in."
                  confirmLabel="Confirm"
                  testId={`unmake-administrator-${view.user.id}`}
                />
              ) : (
                <form method="post" action={`${base}/make-administrator`}>
                  <Button
                    type="submit"
                    size="sm"
                    variant="ghost"
                    aria-label={`Make ${view.user.email} administrator`}
                    data-testid={`make-administrator-${view.user.id}`}
                  >
                    Make administrator
                  </Button>
                </form>
              );
              // Nothing on your own row: another administrator unmakes or deactivates you.
              if (view.user.id === self) return null;
              return (
                <>
                  {toggle}
                  {isLocal(view) && (
                    <form method="post" action={`${USERS_PAGE}/local-link`}>
                      <input type="hidden" name="kind" value="reset" />
                      <input type="hidden" name="email" value={view.user.email} />
                      <Button
                        type="submit"
                        size="sm"
                        variant="ghost"
                        aria-label={`Reset the password of ${view.user.email}`}
                        title={
                          sendsMail
                            ? 'Sends them a link to choose a new password; it works once, for fifteen minutes.'
                            : 'Gives you a link to hand them to choose a new password; it works once, for fifteen minutes.'
                        }
                        data-testid={`reset-password-${view.user.id}`}
                      >
                        Password reset
                      </Button>
                    </form>
                  )}
                  <ConfirmSubmit
                    action={`${base}/reset-second-factor`}
                    label="Reset second factor"
                    ariaLabel={`Reset the second factor of ${view.user.email}`}
                    variant="ghost"
                    tone="danger"
                    title={`Reset the second factor of ${nameOf(view)}?`}
                    consequence="Their authenticator app and recovery codes stop working. Their next sign-in sets a new one up. Do it only for a person you have identified yourself."
                    confirmLabel="Reset"
                    testId={`reset-second-factor-${view.user.id}`}
                  />
                  <form method="post" action={`${base}/end-sessions`}>
                    <Button
                      type="submit"
                      size="sm"
                      variant="secondary"
                      aria-label={`Sign ${view.user.email} out everywhere`}
                      title="Every browser they are signed in with must sign in again. Their keys, connected apps and missions are unchanged."
                      data-testid={`end-sessions-${view.user.id}`}
                    >
                      {SETTINGS_ACTIONS.endSessions}
                    </Button>
                  </form>
                  <ConfirmSubmit
                    action={`${base}/deactivate`}
                    label={SETTINGS_ACTIONS.deactivate}
                    ariaLabel={`Deactivate ${view.user.email}`}
                    variant="danger"
                    tone="danger"
                    title={`Deactivate ${nameOf(view)}?`}
                    consequence={
                      <>
                        At once, without waiting for the identity provider: they can no longer sign
                        in, their open sessions end, the apps they connected lose their access, and
                        they leave every team. They no longer reach any mission; the missions and
                        the keys made on them keep working. An account they were the last user of is
                        listed under “{SETTINGS_PAGES.withoutUser.title}”, for you to give it a
                        user. Nothing on their accounts waits for you to deactivate them.
                      </>
                    }
                    confirmLabel={SETTINGS_ACTIONS.deactivate}
                    hint="You can reactivate them later; they then reach their missions again."
                    testId={`deactivate-${view.user.id}`}
                  />
                </>
              );
            }}
            testId="people"
          />
        )}
        <Hint>
          A person appears here once they have signed in. One person who signs in through two
          signInProviders is two people here: the gateway never joins accounts by email. You cannot
          deactivate yourself or stop administering: another administrator can.
        </Hint>
      </Section>

      <Section
        title="Administrators"
        note="Who administers this gateway: named here, by the setup, or once by the configuration of its first start — never by the configuration afterwards."
        testId="administrators"
      >
        {drift && (
          <div data-testid="admin-rule-drift">
            <Hint>
              The configuration names{' '}
              {[
                drift.configured.emails.length > 0 && drift.configured.emails.join(', '),
                drift.configured.group && `the group “${drift.configured.group}”`,
              ]
                .filter(Boolean)
                .join(' and ')}{' '}
              as administrators, which is not what was applied
              {drift.applied ? '' : ' (nothing was)'}. It does not apply by itself: apply it here if
              you mean it.
            </Hint>
            <Hint>
              Every address and group it names becomes an administrator, in your name. Nobody is
              removed.
            </Hint>
            <form method="post" action={`${USERS_PAGE}/administrators/apply-configuration`}>
              <Button
                type="submit"
                size="sm"
                aria-label="Apply the configuration’s admin rule"
                data-testid="apply-admin-rule"
              >
                Apply the configuration’s rule
              </Button>
            </form>
          </div>
        )}
        {administrators.designations.length === 0 ? (
          <Hint>Nobody yet: the setup names the first administrator.</Hint>
        ) : (
          <DataTable
            caption="Administrators of this gateway"
            columns={designationColumns(emailOfUser, designatedGroups)}
            rows={[...administrators.designations]}
            rowKey={(d) => d.id}
            actions={(d) =>
              d.kind === 'user' ? null : (
                <ConfirmSubmit
                  action={`${USERS_PAGE}/administrators/remove`}
                  fields={{ designation: d.id }}
                  label={SETTINGS_ACTIONS.remove}
                  ariaLabel="Remove this administrator"
                  variant="ghost"
                  tone="danger"
                  title="Remove this administrator?"
                  consequence="Nobody administers through it any more. Refused if nobody else would have a way in."
                  confirmLabel={SETTINGS_ACTIONS.remove}
                  testId={`remove-administrator-${d.id}`}
                />
              )
            }
            testId="administrator-list"
          />
        )}
        {groupSignInProviders.length > 0 && (
          <form
            method="post"
            action={`${USERS_PAGE}/administrators/group`}
            className={styles.lineForm}
          >
            <Field label="Sign-in provider" htmlFor="admin-group-sign-in-provider">
              <Select id="admin-group-sign-in-provider" name="sign_in_provider" required>
                {groupSignInProviders.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Group (GitHub: a team, org/team)" htmlFor="admin-group-name">
              <Input id="admin-group-name" name="group" required autoComplete="off" />
            </Field>
            <Button type="submit" variant="secondary">
              Name the group
            </Button>
          </form>
        )}
      </Section>

      <Section
        title="Invitations"
        note={
          local
            ? sendsMail
              ? 'Addresses allowed to sign in. With sign-in accounts, inviting sends the person a link to create theirs.'
              : 'Addresses allowed to sign in. With sign-in accounts, inviting gives you a link to hand to the person; this gateway sends no mail.'
            : 'Addresses allowed to sign in through any sign-in provider that verified them. Nothing is sent.'
        }
        testId="invitations"
      >
        <form method="post" action={`${USERS_PAGE}/invitations`} className={styles.lineForm}>
          <Field label="Email address" htmlFor="invite-email">
            <Input
              id="invite-email"
              name="email"
              type="email"
              required
              autoComplete="off"
              placeholder="name@example.com"
            />
          </Field>
          <Button type="submit">{SETTINGS_ACTIONS.invite}</Button>
        </form>
        {invitations.length === 0 ? (
          <Hint>
            Nobody is invited. Only allowed domains and the administrators are admitted on a
            signInProvider where anyone can open an account.
          </Hint>
        ) : (
          <DataTable
            caption="Invited addresses"
            columns={invitationColumns}
            rows={invitations}
            rowKey={(invitation) => invitation.email}
            actions={(invitation) => (
              <>
                {local && !invitation.signedIn && (
                  <form method="post" action={`${USERS_PAGE}/local-link`} className={styles.inline}>
                    <input type="hidden" name="kind" value="invite" />
                    <input type="hidden" name="email" value={invitation.email} />
                    <Button type="submit" size="sm" variant="ghost">
                      {sendsMail ? 'Send the account link again' : 'Account link'}
                    </Button>
                  </form>
                )}
                <ConfirmSubmit
                  action={`${USERS_PAGE}/invitations/remove`}
                  fields={{ email: invitation.email }}
                  label={SETTINGS_ACTIONS.remove}
                  ariaLabel={`Remove the invitation of ${invitation.email}`}
                  variant="danger"
                  tone="danger"
                  title={`Remove the invitation of ${invitation.email}?`}
                  consequence={
                    <>
                      Their next sign-in is refused unless an allowed domain of the sign-in provider
                      admits them. A session already open runs to its end, at most {lifetimeHours}{' '}
                      hours; their account, missions and keys stay. To stop them at once, deactivate
                      them above.
                    </>
                  }
                  confirmLabel={SETTINGS_ACTIONS.remove}
                  testId={`remove-invitation-${invitation.email}`}
                />
              </>
            )}
            testId="invitation-list"
          />
        )}
      </Section>
    </>
  );
}

/**
 * How each designated group is named (`root.groupNames`), by its designation's group
 * name: a group of the store, else, before any member signed in, by its sign-in provider
 * alone (an Entra ID tenant's says its name is not read yet).
 */
async function designatedGroupNamings(
  root: GatewayRoot,
  designations: readonly Designation[],
  entra: ReadonlySet<string>,
): Promise<ReadonlyMap<string, GroupNaming>> {
  const out = new Map<string, GroupNaming>();
  for (const d of designations) {
    if (d.kind !== 'group') continue;
    const group = await root.store.groups.getByName(d.groupName);
    if (group && (d.signInProvider === null || group.signInProvider === d.signInProvider)) {
      out.set(d.groupName, await root.groupNames.naming(group));
    } else {
      const fromEntra = d.signInProvider !== null && entra.has(d.signInProvider);
      out.set(d.groupName, groupNaming({ name: d.groupName }, fromEntra, new Date()));
    }
  }
  return out;
}

function DesignatedGroup({ name, naming }: { name: string; naming: GroupNaming | undefined }) {
  return naming ? <GroupName naming={naming} /> : <Mono>{name}</Mono>;
}

/** One designation per row: who, through what, since when. */
function designationColumns(
  emailOfUser: ReadonlyMap<string, string>,
  groupNamings: ReadonlyMap<string, GroupNaming>,
): readonly Column<Designation>[] {
  return [
    {
      id: 'who',
      header: 'Administrator',
      cell: (d) =>
        d.kind === 'user' ? (
          <span>{emailOfUser.get(d.userId) ?? d.userId}</span>
        ) : d.kind === 'email' ? (
          <span>
            <Mono>{d.email}</Mono>{' '}
            <span className={styles.quiet}>
              at their first sign-in{d.signInProvider ? ` through ${d.signInProvider}` : ''}
            </span>
          </span>
        ) : (
          <span>
            members of <DesignatedGroup name={d.groupName} naming={groupNamings.get(d.groupName)} />
            {d.signInProvider ? <span className={styles.quiet}> of {d.signInProvider}</span> : null}
          </span>
        ),
    },
    {
      id: 'origin',
      header: 'Named by',
      cell: (d) => <span className={styles.quiet}>{ORIGIN_WORDS[d.origin]}</span>,
    },
  ];
}

const ORIGIN_WORDS: Readonly<Record<Designation['origin'], string>> = {
  setup: 'the setup',
  granted: 'an administrator',
  configuration: 'the configuration, at its first start',
  recovered: 'a recovery with the master key',
};
