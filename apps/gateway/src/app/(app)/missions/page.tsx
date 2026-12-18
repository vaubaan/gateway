/**
 * `/missions` — the missions I reach (spec §4.2; `reaches`: I am an active user of every
 * account each one holds), in one list: what each one is for, its state in words, what it
 * allows, when it ends. A mission that waits for my answer says so on its
 * row. A mission an app prepared for me through the management door names the
 * app (spec §2.4, §7.10).
 *
 * Under each mission's name, when it was created, relative ("created 2 h
 * ago", the instant in its `title`): two missions with the same name — an
 * import reissued — are told apart at a glance; another person's mission names its
 * creator, as information. Four columns by default; its first key is a detail, behind
 * the page's "Show details".
 *
 * After them, greyed, the missions I cannot reach (`unreached`): I am a user of one of their
 * accounts, not of all. Each names the accounts I miss, and nothing more: no link, no right,
 * no key; its page reads "not found" to me.
 *
 * Stopped missions (stopped or expired: they serve nothing) are behind a filter,
 * like closed pull requests: "Running" by default, "Stopped" one click away, each
 * with its count (`?state=stopped`).
 */
import Link from 'next/link';

import { NeedsUser } from '@/components/auth/NeedsUser';
import { RelativeTime } from '@/components/RelativeTime';
import {
  ButtonLink,
  DataTable,
  DetailScope,
  DetailToggle,
  EmptyState,
  KeyMark,
  PageHeader,
  Section,
  Segmented,
  StatusMark,
  type Column,
} from '@/components/ui';
import { currentUser } from '@/lib/auth/session';
import {
  DOC_PAGES,
  ACTIONS,
  capitalize,
  formatNumber,
  issuerName,
  MISSION_LIST_FILTERS,
  MISSION_STATES,
  expiresOn,
  KEY_WORDS,
  MISSION_WORDS,
  NOW,
  PAGES,
  ROUTES,
  SECTIONS,
  TERMS,
} from '@/lib/vocabulary';
import { maskedToken, type MissionOverview, type UnreachedMission } from '@/server/missions';

import { missionMark, type MissionMark } from './mission-view';
import styles from './missions.styles';

export const dynamic = 'force-dynamic';

interface ListedMission extends MissionOverview {
  readonly mark: MissionMark;
}

function columnsFor(me: string, now: Date): Column<ListedMission>[] {
  return [
    {
      id: 'mission',
      header: 'Mission',
      cell: ({ mission, issued_via: issuedVia, creator }) => (
        <>
          <Link href={`${ROUTES.missions}/${mission.id}`} className={styles.name}>
            {mission.name}
          </Link>
          <span className={styles.sub}>
            {mission.creatorUserId !== me && `by ${creator.email ?? 'someone who left'} · `}
            <RelativeTime
              at={mission.createdAt}
              now={now}
              prefix="created"
              testId={`created-${mission.id}`}
            />
          </span>
          {issuedVia && (
            <span className={styles.sub} data-testid={`issued-via-${mission.id}`}>
              {NOW.preparedBy(issuerName(issuedVia))}
            </span>
          )}
        </>
      ),
    },
    {
      id: 'state',
      header: 'State',
      nowrap: true,
      cell: ({ mark }) =>
        mark.tone ? <StatusMark tone={mark.tone}>{mark.label}</StatusMark> : mark.label,
    },
    {
      id: 'accounts',
      header: capitalize(TERMS.account.many),
      nowrap: true,
      // How many accounts it reaches; a count of permissions says nothing at a glance.
      cell: ({ mission }) => formatNumber(mission.accounts.length),
    },
    {
      id: 'expires',
      header: 'Ends',
      nowrap: true,
      cell: ({ mission }) => (
        <span title={mission.expiresAt ?? undefined}>{expiresOn(mission.expiresAt, now)}</span>
      ),
    },
    {
      id: 'key',
      header: 'Key',
      detail: true,
      nowrap: true,
      cell: ({ token, state }) =>
        // A key that works is shown masked; otherwise the cell says why there is none.
        state.kind === 'revoked' ? (
          KEY_WORDS.revoked
        ) : token ? (
          <KeyMark>{maskedToken(token.prefix)}</KeyMark>
        ) : state.kind === 'expired' ? (
          KEY_WORDS.noneMade
        ) : (
          KEY_WORDS.notGenerated
        ),
    },
  ];
}

function MissionTable({
  missions,
  me,
  now,
  caption,
  testId,
}: {
  missions: readonly ListedMission[];
  /** The reader: a mission another person created names its creator under it. */
  me: string;
  now: Date;
  caption: string;
  testId: string;
}) {
  return (
    <DataTable
      caption={caption}
      columns={columnsFor(me, now)}
      rows={missions}
      rowKey={({ mission }) => mission.id}
      rowTone={({ mark }) => (mark.over ? 'quiet' : (mark.tone ?? undefined))}
      testId={testId}
    />
  );
}

const UNREACHED_COLUMNS: Column<UnreachedMission>[] = [
  {
    id: 'mission',
    header: 'Mission',
    // No link: its page is not theirs to read.
    cell: ({ name }) => <span className={styles.quietText}>{name}</span>,
  },
  {
    id: 'state',
    header: 'State',
    nowrap: true,
    cell: ({ state }) => MISSION_STATES[state].label,
  },
  {
    id: 'missed',
    header: 'Accounts you miss',
    cell: ({ id, missed }) => (
      <span data-testid={`missed-${id}`}>
        {missed.map((a) => `${a.display_name} (${a.service_label})`).join(', ')}
      </span>
    ),
  },
];

interface Props {
  searchParams: Promise<{ state?: string | string[] }>;
}

export default async function MissionsPage({ searchParams }: Props) {
  const session = await currentUser();
  if (!session) return <NeedsUser />;
  const now = new Date();
  const [missions, unreached, inbox] = await Promise.all([
    session.root.missions.service.list(session.user),
    session.root.missions.service.unreached(session.user),
    session.root.requests.service.inbox(session.user),
  ]);
  // What waits for me, per mission: the row says it, the mission page answers it.
  const waiting = new Map<string, number>();
  for (const request of inbox) {
    waiting.set(request.mission.id, (waiting.get(request.mission.id) ?? 0) + 1);
  }
  const listed: ListedMission[] = missions.map((overview) => ({
    ...overview,
    mark: missionMark(
      overview.state,
      waiting.get(overview.mission.id) ?? 0,
      null,
      overview.lost.length,
    ),
  }));
  const stopped = (await searchParams).state === 'stopped';
  const stoppedCount = listed.filter((m) => m.mark.over).length;
  const shown = listed.filter((m) => m.mark.over === stopped);
  const created = shown;
  const unreachedShown = unreached.filter((m) => (m.state !== 'active') === stopped);
  const filter = (
    <Segmented
      label={MISSION_LIST_FILTERS.label}
      value={stopped ? 'stopped' : 'running'}
      options={[
        {
          value: 'running',
          label: `${formatNumber(listed.length - stoppedCount)} ${capitalize(MISSION_LIST_FILTERS.running)}`,
          href: ROUTES.missions,
        },
        {
          value: 'stopped',
          label: `${formatNumber(stoppedCount)} ${capitalize(MISSION_LIST_FILTERS.stopped)}`,
          href: `${ROUTES.missions}?state=stopped`,
        },
      ]}
    />
  );
  const newMission = (
    <ButtonLink href={ROUTES.newMission} variant="primary">
      {ACTIONS.newMission}
    </ButtonLink>
  );

  if (listed.length === 0 && unreached.length === 0) {
    return (
      <>
        <PageHeader
          doc={DOC_PAGES.missions}
          title={PAGES.missions.title}
          lede={PAGES.missions.lede}
        />
        <EmptyState title={MISSION_WORDS.noneYet} action={newMission} testId="missions-empty">
          Create one to give an agent a key: it says which accounts the agent may touch, what it may
          do there and how much.
        </EmptyState>
      </>
    );
  }

  return (
    <DetailScope id="missions:list">
      <PageHeader
        doc={DOC_PAGES.missions}
        title={PAGES.missions.title}
        lede={PAGES.missions.lede}
        primary={newMission}
      />
      <div className={styles.listFilter} data-testid="missions-filter">
        {filter}
      </div>
      <Section
        first
        title={SECTIONS.yours}
        count={created.length}
        note={<DetailToggle />}
        testId="missions-created"
      >
        {created.length === 0 ? (
          <p className={styles.quiet}>
            {stopped ? (
              MISSION_LIST_FILTERS.noneStopped
            ) : (
              <>
                {MISSION_WORDS.noneYet} <Link href={ROUTES.newMission}>Create the first one</Link>.
              </>
            )}
          </p>
        ) : (
          <MissionTable
            missions={created}
            me={session.user.id}
            now={now}
            caption="Missions you reach"
            testId="missions-created-table"
          />
        )}
      </Section>
      {unreachedShown.length > 0 && (
        <Section
          title={SECTIONS.unreached}
          count={unreachedShown.length}
          note={MISSION_WORDS.unreachedNote}
          testId="missions-unreached"
        >
          <DataTable
            caption={SECTIONS.unreached}
            columns={UNREACHED_COLUMNS}
            rows={unreachedShown}
            rowKey={({ id }) => id}
            rowTone={() => 'quiet'}
            testId="missions-unreached-table"
          />
        </Section>
      )}
    </DetailScope>
  );
}
