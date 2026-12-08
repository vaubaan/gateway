/**
 * `/accounts/<id>/share` — "Share" (spec §4.2 "Accounts", §7.3), as a dialog
 * over the page of the account. Whoever holds the account opens it: its owner
 * over the account page, a holder through a share (who has no account page)
 * over nothing, closing back to their row under "Shared with you"; anyone else
 * reads "not found". A share gives the whole account; there is nothing to edit
 * in one, only to remove.
 *
 * With `?confirm=<id>` the dialog comes back from a post that would bring
 * stopped missions back (spec §2.3): it lists them, and the account is shared
 * by the confirmation, which posts the same share with the missions it listed.
 */
import { notFound } from 'next/navigation';

import { NoticeBanner } from '@/components/accounts/parts';
import { NeedsUser } from '@/components/auth/NeedsUser';
import { Callout } from '@/components/ui';
import {
  currentActor,
  firstParam,
  takeNotice,
  type PageSearchParams,
} from '@/lib/accounts/session';
import { groupNamingText } from '@/lib/groups/group-naming';
import { holderWords } from '@/lib/vocabulary';
import { accountPath, isConnectError, type Actor } from '@/server/accounts';
import type { GatewayRoot } from '@/server/compose';
import {
  heldPath,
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
  let data: AccountData | null = null;
  try {
    data = await loadAccount(root, actor, id);
  } catch (err) {
    if (!isConnectError(err, 'not-found') && !isShareError(err, 'not-found')) throw err;
  }
  // Not the owner: a holder through a share shares on as the owner does (one level of rights).
  const context = data ? data.context : await heldContext(root, actor, id);
  if (!context) notFound();
  const query = await searchParams;
  const notice = await takeNotice(root, principal.sessionId, query);
  const { account } = context;
  const base = accountPath(account.id);
  const closeHref = heldPath(account.id, context.basis);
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

  const dialog = context.unshareable ? undefined : (
    <ShareDialog
      action={`${base}/shares`}
      closeHref={closeHref}
      account={account.displayName}
      fields={SHARE_FIELDS}
      teams={context.groups.map((group, index) => {
        const naming = context.groupNamings[index];
        return { id: group.id, name: naming ? groupNamingText(naming) : group.name };
      })}
      teamsHelp={context.groupNamings.find((naming) => naming.help !== null)?.help ?? null}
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
  );
  if (!data) {
    return context.unshareable ? (
      <Callout tone="bad" title="This account cannot be shared">
        {SHARE_ERROR_MESSAGES[context.unshareable]}
      </Callout>
    ) : (
      <>
        <NoticeBanner notice={notice} />
        {dialog}
      </>
    );
  }

  return (
    <AccountView
      data={data}
      actor={actor}
      notice={notice}
      unfolded={{ item: null, label: null, rename: false }}
      note={
        context.unshareable ? (
          <Callout tone="bad" title="This account cannot be shared">
            {SHARE_ERROR_MESSAGES[context.unshareable]}
          </Callout>
        ) : undefined
      }
      overlay={dialog}
    />
  );
}

/** The share context of an account the actor holds through a share, or `null`. */
async function heldContext(
  root: GatewayRoot,
  actor: Actor,
  accountId: string,
): Promise<ShareContext | null> {
  try {
    return await root.shares.service.contextFor(actor, accountId);
  } catch (err) {
    if (isShareError(err, 'not-found')) return null;
    throw err;
  }
}
