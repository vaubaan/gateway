/**
 * `/accounts/<id>/share` — "Share" (spec §4.2 "Accounts", §7.3), as a dialog
 * over the page of the account. Owner only: anyone else reads "not found". A
 * share gives the whole account; there is nothing to edit in one, only to
 * remove.
 *
 * With `?confirm=<id>` the dialog comes back from a post that would bring
 * stopped missions back (spec §2.3): it lists them, and the account is shared
 * by the confirmation, which posts the same share with the missions it listed.
 */
import { notFound } from 'next/navigation';

import { NeedsUser } from '@/components/auth/NeedsUser';
import { Callout } from '@/components/ui';
import {
  currentActor,
  firstParam,
  takeNotice,
  type PageSearchParams,
} from '@/lib/accounts/session';
import { holderWords } from '@/lib/vocabulary';
import { accountPath, isConnectError } from '@/server/accounts';
import {
  isShareError,
  SHARE_CONFIRM_PARAM,
  SHARE_ERROR_MESSAGES,
  SHARE_FIELDS,
  ShareError,
  type PendingShare,
  type ShareContext,
  type ShareForecast,
} from '@/server/shares';

import { AccountView, loadAccount, type AccountData } from '../account-view';
import { ShareDialog, type ShareInitial } from './share-dialog';

export const dynamic = 'force-dynamic';

/** The dialog as it was posted, or empty: the owner may change who instead of confirming. */
function initialOf(pending: PendingShare | null, context: ShareContext): ShareInitial {
  const firstGroup = context.groups[0]?.id ?? '';
  const target = pending?.input.target;
  return {
    targetKind: target?.kind ?? 'user',
    email: target?.kind === 'user' ? target.email : '',
    groupId: target?.kind === 'group' ? target.groupId : firstGroup,
  };
}

export default async function SharePage({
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
  let data: AccountData;
  try {
    data = await loadAccount(root, actor, id);
  } catch (err) {
    if (isConnectError(err, 'not-found') || isShareError(err, 'not-found')) notFound();
    throw err;
  }
  const query = await searchParams;
  const notice = await takeNotice(root, principal.sessionId, query);
  const { context } = data;
  const { account } = context;
  const base = accountPath(account.id);
  // A share posted from this session that waits for its confirmation, read again now:
  // the list is the one of this instant, not the one of the post.
  const stored = await root.shares.pending.read(
    principal.sessionId,
    firstParam(query[SHARE_CONFIRM_PARAM]),
  );
  const pending = stored?.accountId === account.id ? stored : null;
  let forecast: ShareForecast | null = null;
  if (pending) {
    try {
      forecast = await root.shares.service.forecast(actor, account.id, pending.input);
    } catch (err) {
      // What was asked is refused now (the person left, the account was disconnected):
      // the dialog opens as usual and the post says why.
      if (!(err instanceof ShareError) && !(err instanceof Error && err.name === 'ShareError')) {
        throw err;
      }
    }
  }

  return (
    <AccountView
      data={data}
      actor={actor}
      notice={notice}
      unfolded={{ resource: null, rename: false }}
      note={
        context.unshareable ? (
          <Callout tone="bad" title="This account cannot be shared">
            {SHARE_ERROR_MESSAGES[context.unshareable]}
          </Callout>
        ) : undefined
      }
      overlay={
        context.unshareable ? undefined : (
          <ShareDialog
            action={`${base}/shares`}
            closeHref={base}
            account={account.displayName}
            fields={SHARE_FIELDS}
            teams={context.groups.map((group) => ({ id: group.id, name: group.name }))}
            initial={initialOf(pending, context)}
            restore={
              pending && forecast && forecast.restores.length > 0
                ? {
                    holder: holderWords(forecast.targetLabel),
                    missions: forecast.restores.map((mission) => ({
                      id: mission.id,
                      name: mission.name,
                      creator: mission.creatorLabel,
                    })),
                  }
                : null
            }
          />
        )
      }
    />
  );
}
