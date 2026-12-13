/**
 * `/missions/<id>/edit` — "Edit mission" (spec §3.2 "Editing a mission", §4.2,
 * §7.4 bis; ADR mission-editable-after-issuance): the creation form prefilled
 * from the mission, in edit mode. The creator only — anyone else reads "not
 * found", as for every act on a mission. A revoked or orphaned mission says why
 * it is not edited.
 */
import { notFound } from 'next/navigation';

import { AutoRefresh } from '@/components/accounts/AutoRefresh';
import { NeedsUser } from '@/components/auth/NeedsUser';
import { ButtonLink, Callout, PageHeader } from '@/components/ui';
import { DOC_PAGES, MISSION_ACTIONS, ROUTES } from '@/lib/vocabulary';
import { currentUser } from '@/lib/auth/session';
import { serviceIconOf } from '@vaubaan/plugin-sdk';
import { explainLostAccount } from '@/server/missions/orphan-reason';

import type { ServiceMarkIcon } from '@/components/ui';

import { MissionForm } from '../../new/mission-form';

export const dynamic = 'force-dynamic';

interface Props {
  params: Promise<{ id: string }>;
}

export default async function EditMissionPage({ params }: Props) {
  const session = await currentUser();
  if (!session) return <NeedsUser />;
  const { id } = await params;
  const { service } = session.root.missions;
  const view = await service.editView(session.user, id);
  if (!view) notFound();
  const missionPath = `${ROUTES.missions}/${view.mission.id}`;

  if (view.blocked) {
    return (
      <>
        <PageHeader
          doc={DOC_PAGES.editMission}
          crumbs={[
            { label: 'Missions', href: ROUTES.missions },
            { label: view.mission.name, href: missionPath },
            { label: MISSION_ACTIONS.editMission },
          ]}
          title={`${MISSION_ACTIONS.editMission} “${view.mission.name}”`}
        />
        <Callout
          tone="warn"
          title={`This mission is ${view.blocked}`}
          action={<ButtonLink href={missionPath}>{MISSION_ACTIONS.openMission}</ButtonLink>}
          testId="edit-blocked"
        >
          {view.blocked === 'revoked'
            ? 'A stopped mission is never edited: create a new one, or duplicate it.'
            : 'It refuses every call while your access to its accounts is missing; it can be edited again once that access is back.'}
        </Callout>
      </>
    );
  }

  const context = await service.issuanceContext(session.user);
  // The picker shows what is stored at once; the stale accounts refresh themselves.
  const stale = await session.root.accounts.refresher.staleIds(context.map((c) => c.id));
  const icons: Record<string, ServiceMarkIcon | null> = {};
  for (const { service } of context) {
    const plugin = session.root.registry.get(service)?.plugin;
    icons[service] = plugin ? serviceIconOf(plugin) : null;
  }
  // The accounts that no longer serve the mission: a red card each, "Remove from mission".
  const lost = view.lost.map((part) => {
    const stored = view.snapshot.accounts.find((c) => c.account_id === part.account_id);
    const plugin = stored ? session.root.registry.get(stored.service)?.plugin : undefined;
    const name = part.cause === 'account-missing' ? null : (stored?.display_name ?? null);
    const words = explainLostAccount(part, name, true);
    return {
      account_id: part.account_id,
      service_label: plugin?.displayName ?? stored?.service ?? 'An account',
      display_name: name,
      summary: words.summary,
      lines: words.lines,
      icon: plugin ? serviceIconOf(plugin) : null,
    };
  });
  return (
    <>
      <AutoRefresh accountIds={stale} quiet />
      <MissionForm
        key={`edit:${view.revision}`}
        context={context}
        missions={[]}
        initial={null}
        icons={icons}
        edit={{
          missionId: view.mission.id,
          revision: view.revision,
          snapshot: view.snapshot,
          lost,
        }}
      />
    </>
  );
}
