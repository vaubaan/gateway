/**
 * The page of one account, as each of its users reads it (spec §0 "Account", "Label";
 * §4.2; §7.2; §7.3): its users, the items it holds in the service's own words
 * (`account-items.tsx`), which missions use it.
 *
 * `loadAccount` gathers what the page shows; `AccountView` draws it.
 *
 * A control shown here follows a rule the services state, read from what the
 * page already loads: `userActRefusal` (no user added and no reconnection on a
 * disconnected or a Vaubaan account), the last active user who cannot leave. The statuses
 * tested below only choose what is displayed.
 */
import Link from 'next/link';
import { Fragment } from 'react';

import shared from '@/components/accounts/account.styles';
import { AccountState, credentialKindLabel, NoticeBanner } from '@/components/accounts/parts';
import { RevokeAccount } from '@/components/accounts/RevokeAccount';
import { ValidationBadge } from '@/components/telemetry/ValidationBadge';
import {
  Avatar,
  ButtonLink,
  Callout,
  CodeBlock,
  DataTable,
  DetailScope,
  DetailToggle,
  Hint,
  KeyValue,
  Mono,
  PageHeader,
  Section,
  ServiceMark,
  type Column,
} from '@/components/ui';
import {
  DOC_PAGES,
  ACCOUNT_ACTIONS,
  ACCOUNT_PAGES,
  ACCOUNT_STATES,
  ACCOUNT_WORDS,
  ago,
  expiresOn,
  capitalize,
  CORRESPONDENT_WORDS,
  count,
  formatNumber,
  LABEL_WORDS,
  PAGES,
  ROUTES,
  SECTIONS,
  shortDate,
  TERMS,
  TOKEN_CONNECT,
  TOKEN_EXPIRY_NOTICE_DAYS,
  usedBy,
} from '@/lib/vocabulary';
import type { GatewayRoot } from '@/server/compose';
import {
  accountPath,
  addUserPath,
  leavePath,
  NEW_ACCOUNT_PATH,
  removeUserPath,
  userActRefusal,
  type Actor,
  type AccountDetail,
  type AccountUserView,
} from '@/server/accounts';
import type { Notice } from '@/server/notices';
import { serviceGrantForecast, serviceGrantReport } from '@/server/accounts/service-grant';
import type { MissionOnAccount } from '@/server/missions/mission-service';
import { toolTitleOf } from '@/server/services/tool-titles';
import { servicePath } from '@/lib/services/links';
import type { ValidationStatus } from '@/server/telemetry';

import { AddUserForm, LeaveAccount, RemoveUser } from './account-actions';
import {
  ITEM_PARAMS,
  ItemsSection,
  itemsByLabel,
  LabelItems,
  nounCount,
  UnreadNote,
  UpdatedLine,
} from './account-items';
import type { CorrespondentsView } from '@/server/accounts/correspondents';
import type { SortingView } from '@/server/accounts/sorting-service';
import { MissionsSection, type HeldWords } from './account-missions';
import { AccountTitle } from './account-title';
import { AccountNotRunning } from './not-served';
import { AccountSettingsSection, RenameForm } from './account-edit-forms';
import { CorrespondentsSection } from './correspondents-section';
import { SortingEditor } from './labels/sorting-editor';
import labelStyles from './labels/labels.styles';
import { BellsSection, type BellsChoice } from './bells-section';
import styles from '../accounts.styles';
import { MS_PER_DAY } from '@vaubaan/shared/time';

/** The query parameters that unfold one row of the page. */
export const ACCOUNT_PARAMS = { ...ITEM_PARAMS, rename: 'rename' } as const;
const USERS_ANCHOR = 'users';
const ACCESS_AND_CREDENTIAL = 'access';

export interface AccountData {
  readonly detail: AccountDetail;
  /** Its rules and labels, where each item is (`AccountSortingService.view`). */
  readonly sorting: SortingView | null;
  readonly missions: readonly MissionOnAccount[];
  readonly validation: ValidationStatus | null;
  /** Refs of this account's resources that host this instance: never reachable by a mission. */
  readonly selfRefs: ReadonlySet<string>;
  /**
   * The tools of this service that cannot run on this account because it reaches a
   * resource hosting this instance (`ServicePlugin.unboundTools`), as titles; empty
   * when it reaches none (SEC 2026-10-15 re-check M-1).
   */
  readonly unboundTools: readonly string[];
  /**
   * The permissions of the service's guide the pasted token does not hold, as the
   * service said at connect time, with the titles of the tools that need each; empty
   * when it holds them all or the service could not say (`AccountView.token_lacks`).
   */
  readonly tokenLacks: readonly {
    readonly name: string;
    readonly write: boolean;
    readonly tools: readonly string[];
  }[];
  /**
   * Its last refresh is older than the staleness window: the page asks for one on open
   * (`AutoRefresh`) and reads "Refreshing…" meanwhile.
   */
  readonly stale: boolean;
  /** Its active users by name with their bells: who its requests ring (spec §2.3). */
  readonly bells: BellsChoice;
  /** Its correspondent labels (Gmail's); `null` when its plugin declares none. */
  readonly correspondents: CorrespondentsView | null;
}

/** The account's active users by name, with their bells (the page is a user's). */
async function bellsChoice(
  root: GatewayRoot,
  viewer: string,
  accountId: string,
): Promise<BellsChoice> {
  const account = await root.store.accounts.getById(accountId);
  if (!account) return { users: [] };
  const bells = await root.authority.bells.bellsOf(account);
  const users = await Promise.all(
    bells.map(async ({ userId, bell }) => {
      const user = await root.store.users.getById(userId);
      return {
        id: userId,
        name: user?.displayName ?? user?.email ?? userId,
        bell,
        self: userId === viewer,
      };
    }),
  );
  return { users };
}

/** Everything the page shows. Throws the services' "not found" for anyone but a user. */
export async function loadAccount(
  root: GatewayRoot,
  actor: Actor,
  accountId: string,
): Promise<AccountData> {
  const detail = await root.accounts.service.get(actor, accountId);
  const [missions, validation, sorting, bells, correspondents] = await Promise.all([
    root.missions.service.onAccount(actor.user, accountId),
    root.telemetry.stats.statusFor(detail.account.service),
    root.accounts.sorting.view(actor, accountId).then((r) => (r.ok ? r.value : null)),
    bellsChoice(root, actor.user.id, accountId),
    root.accounts.correspondents.view(actor, accountId),
  ]);
  const selfRefs = new Set(
    root.config.selfResources
      .filter((self) => self.service === detail.account.service)
      .map((self) => self.ref),
  );
  return {
    detail,
    sorting,
    missions,
    validation,
    selfRefs,
    unboundTools: detail.resources.some((resource) => selfRefs.has(resource.ref))
      ? Object.keys(root.registry.get(detail.account.service)?.plugin.unboundTools ?? {}).map(
          (tool) => toolTitleOf(root.registry, tool) ?? tool,
        )
      : [],
    tokenLacks: (detail.token_lacks ?? []).map((permission) => ({
      name: permission.name,
      write: permission.access === 'read-write',
      tools: permission.tools.map((tool) => toolTitleOf(root.registry, tool) ?? tool),
    })),
    stale: root.accounts.refresher.staleAmong([detail.account]).length > 0,
    bells,
    correspondents,
  };
}

// ── Users ────────────────────────────────────────────────────────────────────

/** One line of "Users": a user of the account, with what the page says beside them. */
interface UserRow {
  readonly user: AccountUserView;
  readonly you: boolean;
  /** Running missions on this account this user created. */
  readonly missions: number;
}

function userNote(row: UserRow): string {
  return [row.you ? 'you' : null, row.user.active ? null : 'deactivated']
    .filter(Boolean)
    .join(' · ');
}

function UserCell({ row }: { row: UserRow }) {
  const note = userNote(row);
  return (
    <span className={styles.holder}>
      <Avatar name={row.user.email} kind="person" muted={!row.user.active} />
      <span>
        <span className={styles.holderName}>{row.user.email}</span>
        {note && <span className={styles.holderNote}> · {note}</span>}
      </span>
    </span>
  );
}

// ── The page ─────────────────────────────────────────────────────────────────

export function AccountView({
  data,
  actor,
  notice,
  unfolded,
  note,
  connecting = false,
}: {
  data: AccountData;
  actor: Actor;
  notice: Notice | null;
  /** What the query string asks to unfold: an item's settings, the rename form. */
  unfolded: {
    readonly item: string | null;
    readonly rename: boolean;
  };
  /** The connect flow's last step (`?connect=labels`): the labels, ending on a note, no button. */
  connecting?: boolean;
  /** One more note above the lists (why the dialog did not open). */
  note?: React.ReactNode;
}) {
  const { detail, missions, selfRefs } = data;
  const { account } = detail;
  const now = new Date();
  const base = accountPath(account.id);
  const revoked = account.status === 'revoked';
  // Add a user, reconnect: the rule is the services' (`userActRefusal`, spec §2.3). Every user
  // of the account is its equal: the key and the users are anyone's of them.
  const refusal = userActRefusal(account);
  const userActs = refusal === null;
  // The Vaubaan account: its person's own, never given another user; it offers the platform mission.
  const personal = refusal === 'account-personal';
  // The missions this account still serves: a disconnection would take it from them.
  const running = missions.filter(
    (mission) => mission.state === 'active' && mission.part_lost === null,
  );
  // The built-in label reads as its plugin's root word ("account", "team"), a user's label
  // as its name.
  const labelsByName = new Map((data.sorting?.labels ?? []).map((l) => [l.name, l] as const));
  const rootWord = detail.root_word;
  // A mission names the built-in label by its stored name (`*root`) or by its word, whether or
  // not the viewer reads the account's labels.
  const builtins = new Set([
    rootWord,
    ...(data.sorting?.labels ?? []).flatMap((l) => (l.builtin ? [l.name] : [])),
  ]);
  const held: HeldWords = {
    noun: detail.resource_noun,
    wordOf: (name) => (labelsByName.get(name)?.builtin ? rootWord : name),
    countOf: (name) =>
      builtins.has(name) || name.startsWith('*') ? null : (labelsByName.get(name)?.resources ?? 0),
  };

  // What became of the access granted at the service: kept on the page for as long as the
  // account is listed. The note of the act itself says it once; it is not said twice.
  const grant = revoked
    ? serviceGrantReport(detail.service_label, account.serviceGrant, detail.service_grant.byHand)
    : null;
  const grantSaid =
    grant !== null && (notice?.lines.some((line) => line.includes(grant.text)) ?? false);

  const activeUsers = detail.users.filter((user) => user.active);
  const userRows: UserRow[] = detail.users.map((user) => ({
    user,
    you: user.user_id === actor.user.id,
    missions: missions.filter(
      (mission) => mission.state === 'active' && mission.creator.id === user.user_id,
    ).length,
  }));
  // The last active user cannot leave nor be left alone: they add someone first (D10).
  const lastUser = activeUsers.length <= 1;

  const userColumns: readonly Column<UserRow>[] = [
    {
      id: 'who',
      header: ACCOUNT_WORDS.who,
      cell: (row) => <UserCell row={row} />,
    },
    {
      id: 'missions',
      header: ACCOUNT_WORDS.missions,
      cell: (row) => formatNumber(row.missions),
    },
    {
      id: 'added',
      header: ACCOUNT_WORDS.added,
      detail: true,
      nowrap: true,
      cell: (row) => shortDate(row.user.added_at, now),
    },
  ];

  const lede = [
    detail.service_label,
    // The account's top level in the service's word ("team acme"), else the kind of key.
    detail.top ? `${detail.top.word} ${detail.top.name}` : detail.credential_word,
    personal
      ? null
      : usedBy(
          activeUsers.map((user) => ({ name: user.email, you: user.user_id === actor.user.id })),
        ),
    `connected ${shortDate(account.createdAt, now)}`,
    !revoked && detail.discovery ? `updated ${agoWords(detail.discovery.at, now)}` : null,
    // A pasted token's expiry is said ahead of it, on the first line of the page.
    !revoked && detail.token_expires_at ? expiresOn(detail.token_expires_at, now) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const tokenExpiresSoon =
    !revoked &&
    account.status !== 'expired' &&
    detail.token_expires_at !== null &&
    Date.parse(detail.token_expires_at) - now.getTime() <= TOKEN_EXPIRY_NOTICE_DAYS * MS_PER_DAY;

  const details = <DetailToggle key="details" />;
  const toAccess = (
    <Link key="access" href={`#${ACCESS_AND_CREDENTIAL}`} className={shared.reveal}>
      {ACCOUNT_WORDS.accessAndCredential}
    </Link>
  );
  const renaming = unfolded.rename && !revoked;
  const renameHref = revoked ? null : `${base}?${ACCOUNT_PARAMS.rename}=1`;
  const reconnect = (
    <ButtonLink
      href={`${NEW_ACCOUNT_PATH}/${encodeURIComponent(account.service)}?account=${encodeURIComponent(account.id)}`}
    >
      {ACCOUNT_ACTIONS.reconnect}
    </ButtonLink>
  );

  return (
    <DetailScope id="account:details">
      <PageHeader
        doc={DOC_PAGES.account}
        crumbs={[
          { label: PAGES.accounts.title, href: ROUTES.accounts },
          { label: account.displayName },
        ]}
        mark={<ServiceMark name={detail.service_label} icon={detail.service_icon} size="lg" />}
        titleText={account.displayName}
        title={<AccountTitle name={account.displayName} renameHref={renameHref} />}
        status={
          ACCOUNT_STATES[account.status].tone !== null || revoked ? (
            <AccountState status={account.status} />
          ) : undefined
        }
        lede={lede}
        secondary={userActs ? [toAccess, reconnect] : [toAccess]}
        primary={
          userActs ? (
            <ButtonLink href={`#${USERS_ANCHOR}`} variant="primary" external>
              {ACCOUNT_ACTIONS.addUser}
            </ButtonLink>
          ) : personal && !revoked ? (
            <ButtonLink
              href={`${ROUTES.newMission}?platform=${encodeURIComponent(account.id)}`}
              variant="primary"
            >
              {ACCOUNT_ACTIONS.createPlatformMission}
            </ButtonLink>
          ) : undefined
        }
      />
      <NoticeBanner notice={notice} />
      {renaming && (
        <RenameForm action={`${base}/rename`} current={account.displayName} cancelHref={base} />
      )}

      {(note ||
        (personal && !revoked) ||
        account.status === 'expired' ||
        revoked ||
        tokenExpiresSoon ||
        (data.tokenLacks.length > 0 && !revoked) ||
        (detail.discovery && !detail.discovery.ok && !revoked)) && (
        <div className={styles.notes}>
          {note}
          {personal && !revoked && (
            <Callout
              tone="neutral"
              title="Your own account on this gateway"
              testId="account-personal"
            >
              It holds no secret and is yours alone: it takes no other user. A mission on it lets an
              agent read your accounts and missions and prepare, re-key or stop missions in your
              name, within what you hold and what the mission allows. Disconnecting it stops every
              mission that uses it.
            </Callout>
          )}
          {tokenExpiresSoon && detail.token_expires_at && (
            <Callout
              tone="warn"
              title={TOKEN_CONNECT.expiresSoonTitle(shortDate(detail.token_expires_at, now))}
              testId="token-expires-soon"
            >
              {TOKEN_CONNECT.expiresSoonBody}
            </Callout>
          )}
          {data.tokenLacks.length > 0 && !revoked && (
            <Callout
              tone="warn"
              title={TOKEN_CONNECT.lacksTitle(data.tokenLacks.length)}
              testId="token-lacks"
            >
              <p>{TOKEN_CONNECT.lacksBody(detail.service_label)}</p>
              <ul>
                {data.tokenLacks.map((permission) => (
                  <li key={permission.name}>
                    <strong>{permission.name}</strong> (
                    {permission.write ? TOKEN_CONNECT.writeAccess : TOKEN_CONNECT.readAccess}){' '}
                    {TOKEN_CONNECT.usedBy(permission.tools.join(', '))}
                  </li>
                ))}
              </ul>
            </Callout>
          )}
          {account.status === 'expired' && (
            <Callout tone="bad" title="This account needs reconnecting" testId="account-expired">
              {detail.service_label} rejected the stored credential and it could not be renewed.
              Every call of the missions that use this account is refused until one of its users
              reconnects it.
            </Callout>
          )}
          <AccountNotRunning detail={detail} revoked={revoked} />
          {revoked && grant && !grantSaid && (
            <Callout
              tone={grant.actionNeeded ? 'warn' : 'neutral'}
              title={`Disconnected${account.revokedAt ? ` on ${shortDate(account.revokedAt, now)}` : ''}`}
              testId="account-disconnected"
            >
              <p>Its credential is erased; this cannot be undone.</p>
              {!grantSaid && (
                <p data-testid="service-grant">
                  <strong>{grant.title}.</strong> {grant.text}
                </p>
              )}
            </Callout>
          )}
          {data.unboundTools.length > 0 && !revoked && (
            <Callout
              tone="warn"
              title="This account can reach the project that hosts this gateway"
              testId="account-hosts-instance"
            >
              That project never goes in a mission, and these tools are unavailable on this account,
              because they act beyond one {detail.resource_noun.one}: {data.unboundTools.join(', ')}
              . Prefer connecting a separate workspace that does not hold the gateway.
            </Callout>
          )}
          {detail.discovery && !detail.discovery.ok && !revoked && (
            <Callout tone="warn" title="The last check failed" testId="check-failed">
              {detail.discovery.error ?? `${detail.service_label} gave no reason.`} What was found
              before is kept.
            </Callout>
          )}
        </div>
      )}

      {data.sorting && !revoked && (
        <SortingEditor
          view={data.sorting}
          sortingUrl={`/api/accounts/${encodeURIComponent(account.id)}/sorting`}
          noun={detail.resource_noun}
          unread={[...new Set((detail.discovery?.unread ?? []).map((u) => u.type))].map(
            (type) =>
              data.sorting?.account.levels.find((level) => level.name === type)?.other ?? type,
          )}
          labelItems={Object.fromEntries(
            [...itemsByLabel(detail.resources, data.sorting)].map(([label, items]) => [
              label,
              <LabelItems
                key={label}
                items={items}
                detail={detail}
                selfRefs={selfRefs}
                unfolded={{ item: unfolded.item }}
                base={base}
                now={now}
              />,
            ]),
          )}
          labelsHead={<UpdatedLine detail={detail} stale={data.stale} base={base} now={now} />}
          labelsNote={<UnreadNote detail={detail} />}
        >
          {connecting ? (
            <div className={labelStyles.foot} data-testid="connect-labels">
              <span className={labelStyles.footNote}>{LABEL_WORDS.later}</span>
              {data.correspondents ? (
                <span className={labelStyles.footNote} data-testid="connect-correspondents">
                  {CORRESPONDENT_WORDS.atConnectSorted(
                    data.correspondents.parts.map((part) => part.word.other).join(' and '),
                  )}{' '}
                  {data.correspondents.parts.map((part, i, parts) => (
                    <Fragment key={part.type}>
                      {i > 0 ? ', ' : null}
                      <a
                        href={`#${parts.length === 1 ? CORRESPONDENT_WORDS.anchor : CORRESPONDENT_WORDS.partAnchor(part.type)}`}
                      >
                        {CORRESPONDENT_WORDS.title(part.word.other)}
                      </a>
                    </Fragment>
                  ))}
                </span>
              ) : null}
            </div>
          ) : null}
        </SortingEditor>
      )}

      <MissionsSection
        missions={missions}
        held={held}
        youId={actor.user.id}
        accountId={revoked ? null : account.id}
      />

      {/* The labels' cards list the resources; without them (revoked, not served), the list. */}
      {!(data.sorting && !revoked) && (
        <ItemsSection
          detail={detail}
          sorting={data.sorting}
          running={running}
          selfRefs={selfRefs}
          stale={data.stale}
          unfolded={{ item: unfolded.item }}
          base={base}
          revoked={revoked}
          now={now}
        />
      )}

      <Section
        title={ACCOUNT_WORDS.accessAndCredential}
        id={ACCESS_AND_CREDENTIAL}
        note={details}
        testId="access-and-credential"
      >
        <div className={styles.facts} data-testid="account-facts">
          <KeyValue
            items={[
              {
                term: capitalize(TERMS.service.one),
                value: (
                  <>
                    {detail.service_label} ·{' '}
                    <Link href={servicePath(account.service)} className={shared.reveal}>
                      what an agent can do on it
                    </Link>{' '}
                    <ValidationBadge status={data.validation} />
                  </>
                ),
              },
              {
                term: 'Credential',
                value: `${credentialKindLabel(detail.credential_kind, detail.way_retired)} · encrypted at rest, never shown`,
              },
              ...(detail.credential_kind === 'api-key' &&
              (detail.token_account || detail.token_expires_at)
                ? [
                    {
                      term: TOKEN_CONNECT.tokenFacts,
                      value: [
                        detail.token_account ? TOKEN_CONNECT.actsAs(detail.token_account) : null,
                        detail.token_expires_at
                          ? expiresOn(detail.token_expires_at, now)
                          : TOKEN_CONNECT.tokenNoExpiry,
                      ]
                        .filter(Boolean)
                        .join(' · '),
                    },
                  ]
                : []),
              ...(detail.oauth_broker
                ? [
                    {
                      term: 'OAuth broker',
                      value: oauthBrokerFact(detail.oauth_broker),
                    },
                  ]
                : []),
              ...Object.entries(detail.fields).map(([name, value]) => ({
                term: capitalize(name.replace(/_/g, ' ')),
                value: <Mono>{value}</Mono>,
              })),
              {
                term: ACCOUNT_WORDS.lastChecked,
                value: detail.discovery
                  ? `${shortDate(detail.discovery.at, now)} · ${
                      detail.discovery.ok
                        ? `${nounCount(detail.discovery.count, detail.resource_noun)} found`
                        : `failed: ${detail.discovery.error ?? 'no reason given'}`
                    }${
                      detail.discovery.afterCall
                        ? ` · ${ACCOUNT_WORDS.afterCallOf} ${detail.discovery.afterCall.tool}`
                        : ''
                    }`
                  : ACCOUNT_WORDS.neverChecked,
              },
            ]}
          />
        </div>
      </Section>

      {detail.public_key && !revoked && (
        <Section title="Public key to install">
          <div className={styles.key}>
            <CodeBlock label="Public key" wrap>
              {detail.public_key}
            </CodeBlock>
          </div>
          <Hint>
            Append this line to <code>~/.ssh/authorized_keys</code> of the login user on the host,
            then use “{ACCOUNT_ACTIONS.refresh}” below to check the access. The private key never
            leaves this gateway.
          </Hint>
        </Section>
      )}

      <Section
        title={SECTIONS.users}
        count={activeUsers.length}
        note={ACCOUNT_PAGES.users}
        id={USERS_ANCHOR}
        testId="account-users"
      >
        <DataTable
          caption={`The users of ${account.displayName}`}
          columns={userColumns}
          rows={userRows}
          rowKey={(row) => row.user.user_id}
          actions={(row) => {
            if (revoked || personal) return null;
            if (row.you) {
              return lastUser ? null : (
                <LeaveAccount
                  action={leavePath(account.id)}
                  account={account.displayName}
                  missions={row.missions}
                />
              );
            }
            return (
              <RemoveUser
                action={removeUserPath(account.id, row.user.user_id)}
                who={row.user.email}
                missions={row.missions}
              />
            );
          }}
          testId="users-table"
        />
        {userActs && lastUser && <Hint>You are its last user: add someone before you leave.</Hint>}
        {userActs && <AddUserForm action={addUserPath(account.id)} />}
      </Section>

      {!revoked && <BellsSection action={`${base}/bells`} choice={data.bells} />}

      {!revoked && data.correspondents && (
        <CorrespondentsSection
          url={`/api/accounts/${encodeURIComponent(account.id)}/correspondents`}
          service={detail.service_label}
          view={data.correspondents}
        />
      )}

      {!revoked && detail.settings.length > 0 && (
        <AccountSettingsSection action={`${base}/settings`} settings={detail.settings} />
      )}

      {!revoked && (
        <div className={styles.closing}>
          <span>
            Disconnecting destroys the credential
            {running.length > 0
              ? ` and stops the ${count(running.length, TERMS.mission)} that ${running.length === 1 ? 'runs' : 'run'} on it, for good.`
              : '; no mission runs on it today.'}
          </span>
          <RevokeAccount
            action={`${base}/revoke`}
            name={account.displayName}
            running={running.length}
            atService={serviceGrantForecast(detail.service_label, detail.service_grant)}
          />
        </div>
      )}
    </DetailScope>
  );
}

/** "2 min ago", "now", "yesterday": `ago` gives a duration, a sentence wants the word after it. */
function agoWords(iso: string, now: Date): string {
  const words = ago(iso, now);
  return words === 'now' || words === 'yesterday' ? words : `${words} ago`;
}

/** Which broker a brokered account renews through, and whether the gateway checks the code it runs. */
function oauthBrokerFact(broker: NonNullable<AccountDetail['oauth_broker']>): string {
  if (broker.installed) {
    return 'through Vaubaan’s client on this computer: no broker, the tokens stay here';
  }
  if (broker.attested === null) return `${broker.name} · no longer configured`;
  return broker.attested
    ? `${broker.name} · attested: the gateway checks the code it runs before each use`
    : `${broker.name} · not attested (attestation: none): the gateway does not check the code it runs`;
}
