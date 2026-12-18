/**
 * `/accounts` — the accounts a person is a user of (spec §4.2 "Accounts"), each with its
 * other users, and the services they can connect. Every user of an account is its equal:
 * one list answers "which accounts can my missions use". The accounts left without user are
 * the administrator's, on the admin page (docs/handbook/web-app.md).
 *
 * A disconnected account is never deleted: the activity and the missions that
 * ran on it still name it. It leaves the table of yours for a closed list
 * under it, one click away.
 */
import Link from 'next/link';

import { NeedsUser } from '@/components/auth/NeedsUser';
import styles from '@/components/accounts/account.styles';
import { AutoRefresh } from '@/components/accounts/AutoRefresh';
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
  count,
  formatNumber,
  PAGES,
  SECTIONS,
  TERMS,
  usedBy,
} from '@/lib/vocabulary';
import type { GatewayRoot } from '@/server/compose';
import { accountPath, type Actor, type AccountView } from '@/server/accounts';
import type { MissionOnAccount } from '@/server/missions/mission-service';
import { SERVICES_PATH } from '@/lib/services/links';
import { needsServiceLabels } from '@/lib/services/reference';

export const dynamic = 'force-dynamic';

const CONNECT_ANCHOR = 'connect';

/** One account the person is a user of, with what the list says about it. */
interface OwnedRow {
  readonly view: AccountView;
  /** "used by you and Bob". */
  readonly users: string;
  /** Resources discovery still returns. */
  readonly resources: number;
  /** Among them, the ones that need a service label and have none. */
  readonly unlabelled: number;
  /** Its active users other than the reader. */
  readonly others: number;
  readonly missions: readonly MissionOnAccount[];
}

export default async function AccountsPage({ searchParams }: { searchParams: PageSearchParams }) {
  const session = await currentActor();
  if (!session) return <NeedsUser />;
  const { root, principal, actor } = session;
  const params = await searchParams;
  const notice = await takeNotice(root, principal.sessionId, params);
  const now = new Date();

  const [owned, services] = await Promise.all([
    root.accounts.service.listFor(actor),
    root.accounts.service.services(),
  ]);
  const rows = await Promise.all(owned.map((view) => ownedRow(root, actor, view)));
  const yours = rows.filter((row) => row.view.account.status !== 'revoked');
  const disconnected = rows.filter((row) => row.view.account.status === 'revoked');
  // Shown at once with what is stored; the stale ones refresh themselves (AutoRefresh).
  const stale = await root.accounts.refresher.staleIds(yours.map((row) => row.view.account.id));

  const yourColumns: readonly Column<OwnedRow>[] = [
    {
      id: 'account',
      header: ACCOUNT_WORDS.account,
      cell: ({ view, users }) => (
        <span className={styles.named}>
          <ServiceMark name={view.service_label} icon={view.service_icon} />
          <span className={styles.namedText}>
            <Link href={accountPath(view.account.id)} className={styles.name}>
              {view.account.displayName}
            </Link>
            <span className={styles.sub}>
              {view.service_label} · {users}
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
      id: 'users',
      header: SECTIONS.users,
      nowrap: true,
      cell: (row) =>
        row.others === 0 ? (
          <span className={styles.quiet}>only you</span>
        ) : (
          `${formatNumber(row.others)} besides you`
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

      {rows.length === 0 ? (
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
            caption="The accounts you are a user of"
            columns={yourColumns}
            rows={yours}
            rowKey={(row) => row.view.account.id}
            empty={
              <Hint>
                {disconnected.length === 0
                  ? 'You use no account yet. Connect one below.'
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
    </>
  );
}

async function ownedRow(root: GatewayRoot, actor: Actor, view: AccountView): Promise<OwnedRow> {
  const { account } = view;
  const [detail, missions] = await Promise.all([
    root.accounts.service.get(actor, account.id),
    root.missions.service.onAccount(actor.user, account.id),
  ]);
  const active = view.users.filter((user) => user.active);
  const reachable = detail.resources.filter((resource) => resource.staleSince === null);
  // A label matters only where a permission depends on one and the plugin does not read it from the call.
  const needsLabels = needsServiceLabels(root.registry, account.service);
  return {
    view,
    users: usedBy(
      active.map((user) => ({ name: user.email, you: user.user_id === actor.user.id })),
    ),
    resources: reachable.length,
    unlabelled: needsLabels
      ? reachable.filter((resource) => resource.labels.length === 0).length
      : 0,
    others: active.filter((user) => user.user_id !== actor.user.id).length,
    missions,
  };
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
  const lostHere = running.filter((mission) => mission.part_lost !== null).length;
  const notes = [
    atLimit > 0 ? `${formatNumber(atLimit)} at its limit` : null,
    lostHere > 0 ? `${formatNumber(lostHere)} no longer using it` : null,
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
