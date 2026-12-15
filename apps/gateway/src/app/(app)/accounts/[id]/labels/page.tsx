/**
 * `/accounts/<id>/labels` — an account's ordered rules and its labels, rules first, for its
 * owners (spec §4.2, the account screen; risk model §4.7; intent "Sort what my account holds
 * into labels"). Anyone else reads "not found". "An owner" is `AccountValidators.isOwner`:
 * the owner, a member of the owning group, or a co-owner through an active share.

 * Gmail's correspondent labels are not here: they are never granted nor a rule, and have
 * their own section on the account page (`correspondents-section.tsx`).
 *
 * `?connect=labels` is where a new connection lands (`connectLabelsPath`): the same editor,
 * ending on "Connect". Every write goes to `/api/accounts/<id>/sorting`, which checks it again.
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
import { CORRESPONDENT_WORDS, LABEL_WORDS, PAGES, ROUTES, SORTING_WORDS } from '@/lib/vocabulary';
import { accountPath, CONNECT_STEP_PARAM } from '@/server/accounts';

import { SortingEditor } from './sorting-editor';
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
  const sorting = await root.accounts.sorting.view(actor, id);
  if (!sorting.ok) notFound();
  // Gmail's correspondent labels are no rule: the connection names where they are set.
  const correspondents = await root.accounts.service.correspondents.view(actor, id);
  const { account } = sorting.value;
  const query = await searchParams;
  const notice = await takeNotice(root, principal.sessionId, query);
  const connecting = firstParam(query[CONNECT_STEP_PARAM]) !== null;
  const own = accountPath(id);
  const editor = (
    <SortingEditor
      view={sorting.value}
      sortingUrl={`/api/accounts/${encodeURIComponent(id)}/sorting`}
      noun={account.resource_noun}
    />
  );
  const mark = <ServiceMark name={account.service_label} icon={account.service_icon} size="lg" />;

  if (connecting) {
    return (
      <>
        <PageHeader
          crumbs={[
            { label: PAGES.accounts.title, href: ROUTES.accounts },
            { label: `Connect ${account.service_label}` },
          ]}
          mark={mark}
          title={`Connect ${account.service_label} · ${account.display_name}`}
          lede={SORTING_WORDS.lede}
          width="narrow"
        />
        <NoticeBanner notice={notice} />
        <div className={styles.steps} data-testid="connect-labels">
          {editor}
          <div className={styles.foot}>
            <span className={styles.footNote}>{LABEL_WORDS.later}</span>
            {correspondents ? (
              <span className={styles.footNote} data-testid="connect-correspondents">
                {CORRESPONDENT_WORDS.atConnect(correspondents.word.other)}{' '}
                <a href={`${own}#${CORRESPONDENT_WORDS.anchor}`}>
                  {CORRESPONDENT_WORDS.title(correspondents.word.other)}
                </a>
              </span>
            ) : null}
            <ButtonLink href={own} variant="primary">
              {LABEL_WORDS.connect}
            </ButtonLink>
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
          { label: account.display_name, href: own },
        ]}
        mark={mark}
        title={SORTING_WORDS.pageTitle}
        lede={SORTING_WORDS.lede}
        primary={
          <ButtonLink href={own} variant="primary">
            {LABEL_WORDS.done}
          </ButtonLink>
        }
        width="narrow"
      />
      <NoticeBanner notice={notice} />
      <div className={styles.steps} data-testid="account-labels">
        {editor}
      </div>
    </>
  );
}
