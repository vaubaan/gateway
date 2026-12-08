/**
 * `/accounts` — the accounts a person can use (spec §4.2 "Accounts",
 * "Shared with you"): the ones they own, alone or through a team, the ones a
 * colleague shared with them, and the services they can connect.
 *
 * What was a page of its own ("Shares received") is the second region here: one
 * place answers "which accounts can my missions use". A shared account is
 * shared whole. For an administrator, the
 * accounts whose owners all left are the last region, when there are any
 * (docs/handbook/web-app.md).
 *
 * A disconnected account is never deleted: the activity and the missions that
 * ran on it still name it. It leaves the table of yours for a closed list
 * under it, one click away.
 */
import Link from 'next/link';

import { NeedsUser } from '@/components/auth/NeedsUser';
import styles from '@/components/accounts/account.styles';
import { AutoRefresh } from '@/components/accounts/AutoRefresh';
import { OwnerlessAccounts } from '@/components/accounts/OwnerlessAccounts';
import { AccountState, NoticeBanner } from '@/components/accounts/parts';
import { ServicePicker } from '@/components/accounts/ServicePicker';
import {
  ButtonLink,
  DataTable,
  Disclosure,
  EmptyState,
  Hint,
  PageHeader,
  Section,
  ServiceMark,
  StatusMark,
  type Column,
} from '@/components/ui';
import { currentActor, takeNotice, type PageSearchParams } from '@/lib/accounts/session';
import {
  DOC_PAGES,
  ACCOUNT_PAGES,
  ACCOUNT_STATES,
  ACCOUNT_WORDS,
  ACTIONS,
  ago,
  besidesOwners,
  count,
  formatNumber,
  holderWords,
  ownership,
  PAGES,
  SECTIONS,
  shortDate,
  TERMS,
} from '@/lib/vocabulary';
import type { GatewayRoot } from '@/server/compose';
import { accountPath, type Actor, type AccountView } from '@/server/accounts';
import type { MissionOnAccount } from '@/server/missions/mission-service';
import { SERVICES_PATH } from '@/lib/services/links';
import { needsServiceLabels } from '@/lib/services/reference';
import { sharePath, SHARED_WITH_YOU, unshareableReason, type ReceivedShare } from '@/server/shares';

export const dynamic = 'force-dynamic';

const CONNECT_ANCHOR = 'connect';
const SHARED_ANCHOR = SHARED_WITH_YOU;

/** One account the person owns, with what the list says about it. */
interface OwnedRow {
  readonly view: AccountView;
  readonly ownership: string;
  /** Resources discovery still returns. */
  readonly resources: number;
  /** Among them, the ones that need a service label and have none. */
  readonly unlabelled: number;
  readonly holders: number;
  readonly teamOwned: boolean;
  readonly missions: readonly MissionOnAccount[];
}

export default async function AccountsPage({ searchParams }: { searchParams: PageSearchParams }) {
  const session = await currentActor();
  if (!session) return <NeedsUser />;
  const { root, principal, actor } = session;
  const params = await searchParams;
  const notice = await takeNotice(root, principal.sessionId, params);
  const now = new Date();

  const [owned, received, services, mine, ownerless, ownerTeams] = await Promise.all([
    root.accounts.service.listFor(actor),
    root.shares.service.received(actor),
    root.accounts.service.services(),
    root.missions.service.list(actor.user),
    // The administrator's only act on an account: name an owner where none is left.
    principal.isOperator ? root.accounts.service.listOwnerless() : [],
    principal.isOperator ? root.accounts.service.reassignTargets() : [],
  ]);
  const rows = await Promise.all(owned.map((view) => ownedRow(root, actor, view)));
  const yours = rows.filter((row) => row.view.account.status !== 'revoked');
  const disconnected = rows.filter((row) => row.view.account.status === 'revoked');
  const shared = sharedRows(
    received,
    (accountId) =>
      mine.filter(
        (overview) =>
          overview.role === 'creator' &&
          overview.state.kind === 'active' &&
          overview.mission.accounts.some((c) => c.accountId === accountId),
      ).length,
  );
  // Shown at once with what is stored; the stale ones refresh themselves (AutoRefresh).
  const stale = await root.accounts.refresher.staleIds([
    ...yours.map((row) => row.view.account.id),
    ...shared.map((row) => row.account.id),
  ]);
  const stopped = shared.filter((row) => row.account.status !== 'active');

  const yourColumns: readonly Column<OwnedRow>[] = [
    {
      id: 'account',
      header: ACCOUNT_WORDS.account,
      cell: ({ view, ownership: owns }) => (
        <span className={styles.named}>
          <ServiceMark name={view.service_label} icon={view.service_icon} />
          <span className={styles.namedText}>
            <Link href={accountPath(view.account.id)} className={styles.name}>
              {view.account.displayName}
            </Link>
            <span className={styles.sub}>
              {view.service_label} · {owns}
            </span>
          </span>
        </span>
      ),
    },
    {
      id: 'resources',
      header: ACCOUNT_WORDS.resources,
      cell: (row) =>
        row.resources === 0 ? (
          <span className={styles.quiet}>none found</span>
        ) : (
          <Fact
            value={`${formatNumber(row.resources)} ${row.resources === 1 ? row.view.resource_noun.one : row.view.resource_noun.other}`}
            note={
              row.unlabelled > 0
                ? `${formatNumber(row.unlabelled)} ${ACCOUNT_WORDS.noLabel}`
                : undefined
            }
          />
        ),
    },
    {
      id: 'access',
      header: SECTIONS.whoHasAccess,
      nowrap: true,
      cell: (row) =>
        row.teamOwned ? (
          besidesOwners(row.holders)
        ) : row.holders === 0 ? (
          <span className={styles.quiet}>only you</span>
        ) : (
          `${formatNumber(row.holders)} besides you`
        ),
    },
    {
      id: 'missions',
      header: ACCOUNT_WORDS.missions,
      cell: (row) => missionsFact(row.missions),
    },
    {
      id: 'checked',
      header: ACCOUNT_WORDS.lastChecked,
      align: 'right',
      nowrap: true,
      cell: (row) => lastChecked(row.view, now),
    },
  ];

  // A disconnected account reaches nothing and runs nothing: its name and when it ended.
  const disconnectedColumns: readonly Column<OwnedRow>[] = [
    yourColumns[0]!,
    {
      id: 'checked',
      header: ACCOUNT_WORDS.status,
      align: 'right',
      nowrap: true,
      cell: (row) => <AccountState status={row.view.account.status} />,
    },
  ];

  const sharedColumns: readonly Column<SharedRow>[] = [
    {
      id: 'account',
      header: ACCOUNT_WORDS.account,
      cell: (row) => (
        <span className={styles.named}>
          <ServiceMark name={row.serviceLabel} icon={row.serviceIcon} />
          <span className={styles.namedText}>
            <span className={styles.name}>{row.account.displayName}</span>
            <span className={styles.sub}>{row.serviceLabel}</span>
          </span>
        </span>
      ),
    },
    {
      id: 'given',
      header: ACCOUNT_WORDS.givenBy,
      cell: (row) => (
        <Fact
          value={row.givenBy}
          note={[shortDate(row.since, now), ...row.through.map((team) => `through ${team}`)].join(
            ' · ',
          )}
        />
      ),
    },
    {
      id: 'missions',
      header: ACCOUNT_WORDS.missions,
      cell: (row) => formatNumber(row.missions),
    },
    {
      id: 'status',
      header: ACCOUNT_WORDS.status,
      align: 'right',
      nowrap: true,
      cell: (row) => <AccountState status={row.account.status} />,
    },
    {
      // Holding the account is enough to share it on: one level of rights.
      id: 'share',
      header: <span className="vbn-sr-only">{ACTIONS.share}</span>,
      label: null,
      align: 'right',
      nowrap: true,
      cell: (row) =>
        unshareableReason(row.account) ? null : (
          <ButtonLink href={sharePath(row.account.id)} size="sm" data-testid="share-on">
            {ACTIONS.share}
          </ButtonLink>
        ),
    },
  ];

  return (
    <>
      <PageHeader
        doc={DOC_PAGES.accounts}
        title={PAGES.accounts.title}
        lede={PAGES.accounts.lede}
        primary={
          <ButtonLink href={`#${CONNECT_ANCHOR}`} variant="primary" external>
            {ACTIONS.connectAccount}
          </ButtonLink>
        }
      />
      <NoticeBanner notice={notice} />

      {rows.length === 0 && shared.length === 0 ? (
        <EmptyState title={ACCOUNT_PAGES.empty} testId="accounts-empty" />
      ) : (
        <Section
          title={SECTIONS.yours}
          count={yours.length}
          note={
            <>
              <span>{ACCOUNT_PAGES.yours}</span> <AutoRefresh accountIds={stale} />
            </>
          }
          id="yours"
          first
        >
          <DataTable
            caption="The accounts you own"
            columns={yourColumns}
            rows={yours}
            rowKey={(row) => row.view.account.id}
            empty={
              <Hint>
                {disconnected.length === 0
                  ? 'You own no account yet. Connect one below.'
                  : 'None of your accounts is connected. Connect one below.'}
              </Hint>
            }
            testId="accounts-yours"
          />
          {disconnected.length > 0 && (
            <Disclosure
              id="accounts:disconnected"
              show={`Show the ${count(disconnected.length, TERMS.disconnectedAccount)}`}
              hide="Hide the disconnected ones"
              testId="accounts-disconnected"
            >
              <DataTable
                caption="Your disconnected accounts"
                columns={disconnectedColumns}
                rows={disconnected}
                rowKey={(row) => row.view.account.id}
                rowTone={() => 'quiet'}
              />
            </Disclosure>
          )}
        </Section>
      )}

      {shared.length > 0 && (
        <Section
          title={SECTIONS.sharedWithYou}
          count={shared.length}
          note={ACCOUNT_PAGES.shared}
          id={SHARED_ANCHOR}
          testId="shared-with-you"
        >
          <DataTable
            caption="The accounts a colleague shared with you"
            columns={sharedColumns}
            rows={shared}
            rowKey={(row) => row.account.id}
          />
          {stopped.length > 0 && (
            <Hint>
              {stopped.map((row) => row.account.displayName).join(', ')}{' '}
              {stopped.length === 1 ? 'does' : 'do'} not answer any more; only an owner can
              reconnect {stopped.length === 1 ? 'it' : 'them'}. Your missions on{' '}
              {stopped.length === 1 ? 'it' : 'them'} are refused meanwhile.
            </Hint>
          )}
        </Section>
      )}

      <Section
        title={ACCOUNT_PAGES.connect.title}
        note={ACCOUNT_PAGES.connect.lede}
        id={CONNECT_ANCHOR}
      >
        <ServicePicker services={services} available={root.pluginInstall.service.catalogOffer()} />
        <Hint>
          What an agent can then do on each service, permission by permission, is in the{' '}
          <Link href={SERVICES_PATH}>{PAGES.reference.title}</Link>.
        </Hint>
      </Section>

      {principal.isOperator && <OwnerlessAccounts ownerless={ownerless} teams={ownerTeams} />}
    </>
  );
}

async function ownedRow(root: GatewayRoot, actor: Actor, view: AccountView): Promise<OwnedRow> {
  const { account } = view;
  const [detail, context, missions] = await Promise.all([
    root.accounts.service.get(actor, account.id),
    root.shares.service.contextFor(actor, account.id),
    root.missions.service.onAccount(actor.user, account.id),
  ]);
  const team =
    account.owner.kind === 'group'
      ? actor.groups.find((group) => group.id === account.owner.id)?.name
      : undefined;
  const reachable = detail.resources.filter((resource) => resource.staleSince === null);
  // A label matters only where a permission depends on one and the plugin does not read it from the call.
  const needsLabels = needsServiceLabels(root.registry, account.service);
  return {
    view,
    ownership: ownership({ you: true, team }),
    resources: reachable.length,
    unlabelled: needsLabels
      ? reachable.filter((resource) => resource.labels.length === 0).length
      : 0,
    holders: context.shares.length,
    teamOwned: account.owner.kind === 'group',
    missions,
  };
}

/** One account shared with the person, however many shares reach them. */
interface SharedRow {
  readonly account: ReceivedShare['account'];
  readonly serviceLabel: string;
  readonly serviceIcon: ReceivedShare['serviceIcon'];
  readonly givenBy: string;
  /** Through which teams the account reaches the person; empty when it was shared with them. */
  readonly through: readonly string[];
  readonly since: string;
  /** The person's own missions on this account that still run. */
  readonly missions: number;
}

function sharedRows(
  received: readonly ReceivedShare[],
  missionsOn: (accountId: string) => number,
): SharedRow[] {
  const rows = new Map<string, SharedRow>();
  for (const item of received) {
    const known = rows.get(item.account.id);
    const through = item.via === 'you' ? [] : [holderWords(item.via)];
    if (!known) {
      rows.set(item.account.id, {
        account: item.account,
        serviceLabel: item.serviceLabel,
        serviceIcon: item.serviceIcon,
        givenBy: holderWords(item.ownerLabel),
        through,
        since: item.share.createdAt,
        missions: missionsOn(item.account.id),
      });
      continue;
    }
    rows.set(item.account.id, {
      ...known,
      through: [...new Set([...known.through, ...through])],
      since: item.share.createdAt < known.since ? item.share.createdAt : known.since,
    });
  }
  return [...rows.values()];
}

function Fact({ value, note }: { value: React.ReactNode; note?: React.ReactNode }) {
  return (
    <span className={styles.fact}>
      {value}
      {note && <span className={styles.factNote}>{note}</span>}
    </span>
  );
}

function missionsFact(missions: readonly MissionOnAccount[]): React.ReactNode {
  const running = missions.filter((mission) => mission.state === 'active');
  const atLimit = running.filter((mission) => mission.exhausted > 0).length;
  const orphaned = missions.filter((mission) => mission.state === 'orphaned').length;
  const notes = [
    atLimit > 0 ? `${formatNumber(atLimit)} at its limit` : null,
    orphaned > 0 ? `${formatNumber(orphaned)} stopped` : null,
  ].filter(Boolean);
  return <Fact value={formatNumber(running.length)} note={notes.join(' · ') || undefined} />;
}

function lastChecked({ account, discovery }: AccountView, now: Date): React.ReactNode {
  if (ACCOUNT_STATES[account.status].tone !== null || account.status === 'revoked') {
    return <AccountState status={account.status} />;
  }
  if (!discovery) return <span className={styles.quiet}>{ACCOUNT_WORDS.neverChecked}</span>;
  if (!discovery.ok) return <StatusMark tone="warn">{ACCOUNT_WORDS.checkFailed}</StatusMark>;
  return <span className={styles.quiet}>{ago(discovery.at, now)}</span>;
}
