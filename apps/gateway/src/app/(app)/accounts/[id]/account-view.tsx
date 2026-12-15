/**
 * The page of one account, as its owner reads it (spec §0 "Account", "Label", "Share";
 * §4.2; §7.2; §7.3): who has access, the items it holds in the service's own words
 * (`account-items.tsx`), which missions use it.
 *
 * `loadAccount` gathers what the page shows; `AccountView` draws it. Both are
 * used by `/accounts/<id>` and by `/accounts/<id>/share`, which draws the same
 * page under the "Share" dialog.
 *
 * A control shown here follows a rule the services state, read from what the
 * page already loads: `ShareContext.unshareable` (no owner act on a
 * disconnected account or one without owner), `transferTargets` (the teams a
 * transfer accepts). The statuses tested below only choose what is displayed.
 */
import Link from 'next/link';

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
  DetailOnly,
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
  ACTIONS,
  ago,
  builtinLabelWord,
  expiresOn,
  capitalize,
  CORRESPONDENT_WORDS,
  count,
  formatNumber,
  LABEL_WORDS,
  ownedBy,
  PAGES,
  ROUTES,
  SECTIONS,
  shortDate,
  TERMS,
  TOKEN_CONNECT,
  TOKEN_EXPIRY_NOTICE_DAYS,
} from '@/lib/vocabulary';
import type { GatewayRoot } from '@/server/compose';
import { accountPath, NEW_ACCOUNT_PATH, type Actor, type AccountDetail } from '@/server/accounts';
import type { Notice } from '@/server/notices';
import { serviceGrantForecast, serviceGrantReport } from '@/server/accounts/service-grant';
import type { MissionOnAccount } from '@/server/missions/mission-service';
import { toolTitleOf } from '@/server/services/tool-titles';
import { servicePath } from '@/lib/services/links';
import {
  sharePath,
  type AccountHolders,
  type HeldShare,
  type HolderView,
  type ShareContext,
} from '@/server/shares';
import type { GroupRecord } from '@/server/store';
import type { ValidationStatus } from '@/server/telemetry';

import { RemoveAccess, TransferOwnership } from './account-actions';
import { ITEM_PARAMS, ItemsSection, nounCount } from './account-items';
import type { CorrespondentsView } from '@/server/accounts/correspondents';
import type { SortingView } from '@/server/accounts/sorting-service';
import { MissionsSection, type HeldWords } from './account-missions';
import { AccountTitle } from './account-title';
import { AccountNotRunning } from './not-served';
import { AccountSettingsSection, RenameForm } from './account-edit-forms';
import { CorrespondentsSection } from './correspondents-section';
import { SortingEditor } from './labels/sorting-editor';
import labelStyles from './labels/labels.styles';
import { ValidatorsSection, type ValidatorsChoice } from './validators-section';
import styles from '../accounts.styles';
import { MS_PER_DAY } from '@vaubaan/shared/time';

/** The query parameters that unfold one row of the page. */
export const ACCOUNT_PARAMS = { ...ITEM_PARAMS, rename: 'rename' } as const;
const ACCESS_ANCHOR = 'who-has-access';
const ACCESS_AND_CREDENTIAL = 'access';
/** A person who has not signed in for this long is worth a word beside their name. */
const QUIET_SIGN_IN_DAYS = 21;

export interface AccountData {
  readonly detail: AccountDetail;
  readonly context: ShareContext;
  /** Its rules and labels, where each item is (`AccountSortingService.view`). */
  readonly sorting: SortingView | null;
  readonly holders: AccountHolders;
  readonly missions: readonly MissionOnAccount[];
  /** Empty when the account takes no owner act. */
  readonly transferTargets: readonly GroupRecord[];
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
  /** Who answers its requests (spec §3.6), among its owners by name. */
  readonly validators: ValidatorsChoice;
  /** Its correspondent labels (Gmail's); `null` when its plugin declares none. */
  readonly correspondents: CorrespondentsView | null;
}

/** The account's owners by name, and who of them answers its requests (the page is an owner's). */
async function validatorsChoice(root: GatewayRoot, accountId: string): Promise<ValidatorsChoice> {
  const account = await root.store.accounts.getById(accountId);
  if (!account) return { owners: [], validators: [], named: false };
  const view = await root.authority.validators.viewOf(account);
  const owners = await Promise.all(
    view.owners.map(async (id) => {
      const user = await root.store.users.getById(id);
      return { id, name: user?.displayName ?? user?.email ?? id };
    }),
  );
  return { owners, validators: view.validators, named: view.named };
}

/** Everything the page shows. Throws the services' "not found" for anyone but an owner. */
export async function loadAccount(
  root: GatewayRoot,
  actor: Actor,
  accountId: string,
): Promise<AccountData> {
  const detail = await root.accounts.service.get(actor, accountId);
  const [context, holders, missions, validation, sorting, validators, correspondents] =
    await Promise.all([
      root.shares.service.contextFor(actor, accountId),
      root.shares.service.holders(actor, accountId),
      root.missions.service.onAccount(actor.user, accountId),
      root.telemetry.stats.statusFor(detail.account.service),
      root.accounts.sorting.view(actor, accountId).then((r) => (r.ok ? r.value : null)),
      validatorsChoice(root, accountId),
      root.accounts.service.correspondents.view(actor, accountId),
    ]);
  const selfRefs = new Set(
    root.config.selfResources
      .filter((self) => self.service === detail.account.service)
      .map((self) => self.ref),
  );
  return {
    detail,
    context,
    sorting,
    holders,
    missions,
    transferTargets: root.accounts.service.transferTargets(actor, detail.account),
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
    validators,
    correspondents,
  };
}

// ── Who has access ───────────────────────────────────────────────────────────

/** One line of "Who has access": the owner, or a share. */
interface AccessRow {
  readonly key: string;
  readonly holder: HolderView;
  readonly share: HeldShare | null;
  /** Running missions on this account written by one of the people behind the row. */
  readonly missions: number;
}

function runningBy(missions: readonly MissionOnAccount[], holder: HolderView): number {
  const people = new Set(holder.people.map((person) => person.id));
  return missions.filter((mission) => mission.state === 'active' && people.has(mission.creator.id))
    .length;
}

function holderNote(holder: HolderView, owner: boolean, now: Date): string {
  const words: string[] = [];
  if (owner) words.push('owner');
  if (holder.kind === 'group') {
    words.push(
      owner
        ? holder.people.map((person) => (person.you ? 'you' : person.name)).join(', ') ||
            'no member left'
        : count(holder.people.length, TERMS.user),
    );
  } else {
    if (holder.you) words.push('you');
    if (holder.inactive) words.push('deactivated');
    else if (
      holder.lastLoginAt &&
      now.getTime() - new Date(holder.lastLoginAt).getTime() > QUIET_SIGN_IN_DAYS * MS_PER_DAY
    ) {
      words.push(`no sign-in since ${shortDate(holder.lastLoginAt, now)}`);
    }
  }
  return words.filter(Boolean).join(' · ');
}

function HolderCell({ row, now }: { row: AccessRow; now: Date }) {
  const { holder } = row;
  const note = holderNote(holder, row.share === null, now);
  return (
    <span className={styles.holder}>
      <Avatar
        name={holder.name}
        kind={holder.kind === 'group' ? 'team' : 'person'}
        muted={holder.inactive}
      />
      <span>
        <span className={styles.holderName} title={holder.email ?? undefined}>
          {holder.kind === 'group' ? `${holder.name} team` : holder.name}
        </span>
        {note && <span className={styles.holderNote}> · {note}</span>}
        {holder.email && holder.email !== holder.name && (
          <DetailOnly>
            <span className={shared.sub}>{holder.email}</span>
          </DetailOnly>
        )}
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
  overlay,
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
  /** The connect flow's last step (`?connect=labels`): the labels, then "Connect". */
  connecting?: boolean;
  /** One more note above the lists (why the dialog did not open). */
  note?: React.ReactNode;
  /** The dialog drawn over the page ("Share"). */
  overlay?: React.ReactNode;
}) {
  const { detail, context, holders, missions, transferTargets, selfRefs } = data;
  const { account } = detail;
  const now = new Date();
  const base = accountPath(account.id);
  const revoked = account.status === 'revoked';
  // Share, reconnect: the rule is the services' (`ownerActRefusal`, spec §2.3).
  const ownerActs = context.unshareable === null;
  // Reconnect, transfer, disconnect: the account's identity and key, its holder's alone (owner
  // or owning-group member); a co-owner through a share opens the page and never sees them.
  const holder = context.basis === 'owner';
  // The Vaubaan account: its person's own, never shared; it offers the platform mission.
  const personal = context.unshareable === 'account-personal';
  // The missions this account still serves: a disconnection would take it from them.
  const running = missions.filter(
    (mission) => mission.state === 'active' && mission.part_lost === null,
  );
  // A built-in label reads as its word ("account"), an owner's label as its name.
  const labelsByName = new Map((data.sorting?.labels ?? []).map((l) => [l.name, l] as const));
  // A mission names a built-in label by its stored name (`*account`) or by its word (`account`),
  // whether or not the viewer reads the account's labels.
  const builtins = new Set([
    'account',
    'open',
    builtinLabelWord('account', detail.account.service),
    ...(data.sorting?.labels ?? []).flatMap((l) => (l.builtin ? [l.name] : [])),
  ]);
  const held: HeldWords = {
    noun: detail.resource_noun,
    wordOf: (name) => {
      const builtin = labelsByName.get(name)?.builtin;
      return builtin ? builtinLabelWord(builtin, detail.account.service) : name;
    },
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

  const accessRows: AccessRow[] = [
    {
      key: 'owner',
      holder: holders.owner,
      share: null,
      missions: runningBy(missions, holders.owner),
    },
    ...holders.shares.map((share) => ({
      key: share.share.id,
      holder: share.holder,
      share,
      missions: runningBy(missions, share.holder),
    })),
  ];

  const accessColumns: readonly Column<AccessRow>[] = [
    {
      id: 'who',
      header: ACCOUNT_WORDS.who,
      cell: (row) => <HolderCell row={row} now={now} />,
    },
    {
      id: 'missions',
      header: ACCOUNT_WORDS.missions,
      cell: (row) => formatNumber(row.missions),
    },
    {
      id: 'given',
      header: ACCOUNT_WORDS.givenBy,
      detail: true,
      cell: (row) => (row.share ? row.share.givenBy : <span className={shared.quiet}>—</span>),
    },
    {
      id: 'since',
      header: ACCOUNT_WORDS.since,
      detail: true,
      nowrap: true,
      cell: (row) => shortDate(row.share ? row.share.share.createdAt : account.createdAt, now),
    },
  ];

  const lede = [
    detail.service_label,
    // The account's top level in the service's word ("team acme"), else the kind of key.
    detail.top ? `${detail.top.word} ${detail.top.name}` : detail.credential_word,
    ownedBy({
      team: holders.owner.kind === 'group',
      name: holders.owner.name,
      you: holders.owner.you,
      people: holders.owner.people,
    }),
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
        secondary={ownerActs && holder ? [toAccess, reconnect] : [toAccess]}
        primary={
          ownerActs ? (
            <ButtonLink href={sharePath(account.id)} variant="primary">
              {ACTIONS.share}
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
        account.status === 'unowned' ||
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
              It holds no secret and is yours alone: it cannot be shared. A mission on it lets an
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
              Every call of the missions that use this account is refused until an owner reconnects
              it.
            </Callout>
          )}
          <AccountNotRunning detail={detail} revoked={revoked} />
          {account.status === 'unowned' && (
            <Callout tone="warn" title="This account has no owner" testId="account-unowned">
              Nobody can reconnect or share it until an administrator names a new owner. The
              missions that use it keep running meanwhile.
            </Callout>
          )}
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
        >
          {connecting ? (
            <div className={labelStyles.foot} data-testid="connect-labels">
              <span className={labelStyles.footNote}>{LABEL_WORDS.later}</span>
              {data.correspondents ? (
                <span className={labelStyles.footNote} data-testid="connect-correspondents">
                  {CORRESPONDENT_WORDS.atConnect(data.correspondents.word.other)}{' '}
                  <a href={`#${CORRESPONDENT_WORDS.anchor}`}>
                    {CORRESPONDENT_WORDS.title(data.correspondents.word.other)}
                  </a>
                </span>
              ) : null}
              <ButtonLink href={base} variant="primary">
                {LABEL_WORDS.connect}
              </ButtonLink>
            </div>
          ) : null}
        </SortingEditor>
      )}

      <MissionsSection
        missions={missions}
        held={held}
        youId={actor.user.id}
        now={now}
        accountId={revoked ? null : account.id}
      />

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
        title={SECTIONS.whoHasAccess}
        count={accessRows.length}
        note={`${ACCOUNT_PAGES.whoHasAccess} Owners also share it.`}
        id={ACCESS_ANCHOR}
        testId="who-has-access"
      >
        <DataTable
          caption={`Who has access to ${account.displayName}`}
          columns={accessColumns}
          rows={accessRows}
          rowKey={(row) => row.key}
          actions={(row) => {
            if (!row.share) {
              return holder && transferTargets.length > 0 ? (
                <TransferOwnership
                  action={`${base}/transfer`}
                  account={account.displayName}
                  teams={transferTargets.map((team) => ({ id: team.id, name: team.name }))}
                />
              ) : null;
            }
            const { share } = row.share;
            const who =
              row.holder.kind === 'group' ? `the ${row.holder.name} team` : row.holder.name;
            return (
              <RemoveAccess
                action={`${base}/shares/${encodeURIComponent(share.id)}/revoke`}
                who={who}
                missions={row.missions}
              />
            );
          }}
          testId="access-table"
        />
      </Section>

      {!revoked && <ValidatorsSection action={`${base}/validators`} choice={data.validators} />}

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

      {!revoked && holder && (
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
      {overlay}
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
