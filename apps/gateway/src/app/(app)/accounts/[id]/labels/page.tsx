/**
 * `/accounts/<id>/labels` — the labels and "Never in the same mission" rules of one
 * account, for its owner (intent scope-a-mission-with-my-own-labels; spec §0 "Label",
 * "Rule"). Anyone else reads "not found".
 *
 * `?connect=labels` then `?connect=rules` are the connect flow's two steps, where a new
 * connection lands (`connectLabelsPath`): the labels first, then the rules built on them,
 * nothing set or ticked in advance, and no counter of steps. Without the parameter the
 * page shows both, reached by "Change the rules" on the account page and the picker.
 * Every write goes to `/api/accounts/<id>/labels|rules`, which checks it again.
 */
import { notFound } from 'next/navigation';

import { NeedsUser } from '@/components/auth/NeedsUser';
import { NoticeBanner } from '@/components/accounts/parts';
import { ButtonLink, PageHeader, ServiceMark } from '@/components/ui';
import {
  currentActor,
  firstParam,
  takeNotice,
  type PageSearchParams,
} from '@/lib/accounts/session';
import { LABEL_WORDS, PAGES, ROUTES } from '@/lib/vocabulary';
import {
  accountLabelsPath,
  accountPath,
  CONNECT_STEP_PARAM,
  isConnectError,
  type AccountDetail,
  type AccountLabelsView,
} from '@/server/accounts';

import { isUnlabelled } from '@/lib/labels/labels';
import type { MissionOnAccount } from '@/server/missions/mission-service';
import { LabelsPanel } from './label-editor';
import { levelWordOf, marksOf } from './labels-model';
import { RulesPanel } from './rule-editor';
import styles from './labels.styles';

export const dynamic = 'force-dynamic';

export default async function AccountLabelsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: PageSearchParams;
}) {
  const session = await currentActor();
  if (!session) return <NeedsUser />;
  const { root, principal, actor } = session;
  const { id } = await params;
  let detail: AccountDetail;
  let view: AccountLabelsView;
  let missions: readonly MissionOnAccount[];
  try {
    detail = await root.accounts.service.get(actor, id);
    view = await root.accounts.service.labels.overview(actor, id);
    missions = await root.missions.service.onAccount(actor.user, id);
  } catch (err) {
    if (isConnectError(err, 'not-found')) notFound();
    throw err;
  }
  const query = await searchParams;
  const notice = await takeNotice(root, principal.sessionId, query);
  const step = firstParam(query[CONNECT_STEP_PARAM]);
  const { account } = detail;
  const own = accountPath(account.id);
  const here = accountLabelsPath(account.id);
  const api = `/api/accounts/${encodeURIComponent(account.id)}`;
  const noun = detail.resource_noun;
  const items = detail.resources
    .filter((item) => item.staleSince === null)
    .map((item) => ({
      id: item.id,
      ref: item.ref,
      name: item.displayName,
      marks: marksOf(view.suggestions, item.metadata),
    }));
  // Running missions that hold the unlabelled items: a label given here takes items out.
  const unlabelledHolders = missions.filter(
    (m) => m.state === 'active' && m.part_lost === null && m.labels.some(isUnlabelled),
  ).length;
  const labels = (
    <>
      {unlabelledHolders > 0 && (
        <p data-testid="leaves-unlabelled">
          {LABEL_WORDS.leavesUnlabelled(unlabelledHolders, `the unlabelled ${noun.other}`)}
        </p>
      )}
      <LabelsPanel
        labelsUrl={`${api}/labels`}
        serviceName={detail.service_label}
        noun={noun}
        items={items}
        labels={view.labels}
        levels={view.levels}
        userLevels={view.user_label_levels}
        suggestions={view.suggestions}
      />
    </>
  );
  const rules = (
    <RulesPanel
      rulesUrl={`${api}/rules`}
      serviceName={detail.service_label}
      labels={view.labels}
      rules={view.rules}
      ruleCanName={view.rule_can_name}
      levels={view.levels}
      userLevels={view.user_label_levels.map((level) => level.level)}
      suggestions={view.suggestions}
    />
  );
  const mark = <ServiceMark name={detail.service_label} icon={detail.service_icon} size="lg" />;

  if (step === 'labels' || step === 'rules') {
    const connectTitle = `Connect ${detail.service_label} · ${account.displayName}`;
    const hasServiceWords = view.labels.some((label) => label.kind === 'service');
    const qualifier = view.user_label_levels.find((level) => level.qualifies === true);
    return (
      <>
        <PageHeader
          crumbs={[
            { label: PAGES.accounts.title, href: ROUTES.accounts },
            { label: `Connect ${detail.service_label}` },
          ]}
          mark={mark}
          title={connectTitle}
          lede={
            step === 'labels'
              ? qualifier
                ? LABEL_WORDS.qualifierLede(
                    levelWordOf(view.levels, qualifier.level).other,
                    detail.service_label,
                  )
                : LABEL_WORDS.labelsLede(noun.other, detail.service_label, hasServiceWords)
              : LABEL_WORDS.rulesLede
          }
          width="narrow"
        />
        <NoticeBanner notice={notice} />
        <div className={styles.steps} data-testid={`connect-${step}`}>
          {step === 'labels' ? labels : rules}
          <div className={styles.foot}>
            <span className={styles.footNote}>{LABEL_WORDS.later}</span>
            {step === 'rules' && (
              <ButtonLink href={`${here}?${CONNECT_STEP_PARAM}=labels`} variant="ghost">
                Back
              </ButtonLink>
            )}
            {step === 'labels' ? (
              <ButtonLink href={`${here}?${CONNECT_STEP_PARAM}=rules`} variant="primary">
                {LABEL_WORDS.next}
              </ButtonLink>
            ) : (
              <ButtonLink href={own} variant="primary">
                {LABEL_WORDS.connect}
              </ButtonLink>
            )}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        crumbs={[
          { label: PAGES.accounts.title, href: ROUTES.accounts },
          { label: account.displayName, href: own },
        ]}
        mark={mark}
        title={LABEL_WORDS.pageTitle}
        lede={view.summary}
        primary={
          <ButtonLink href={own} variant="primary">
            {LABEL_WORDS.done}
          </ButtonLink>
        }
        width="narrow"
      />
      <NoticeBanner notice={notice} />
      <div className={styles.steps} data-testid="account-labels">
        {labels}
        {rules}
      </div>
    </>
  );
}
