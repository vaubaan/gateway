/**
 * `/accounts/<id>` — one account, for its owner (spec §0 "Account",
 * "Label", "Share"; §4.2; §7.2; §7.3): its labels and the rules that fill them, what an agent
 * may do on each, the missions that use it, then who has access and its credential. Anyone
 * else reads "not found". `?connect=labels` is where a new connection lands (`connectLabelsPath`):
 * the same page, its labels ending on "Connect".
 *
 * `?access=<share id>` unfolds the exact permissions of one access;
 * `?label=<id>` opens the Label cell of one item (a label given by hand), `?item=<id>`
 * the item's other settings (name, hidden); `?rename=1` the account's rename form. The page itself is `account-view.tsx`, shared with the "Give
 * access" dialog (`share/page.tsx`).
 */
import { notFound } from 'next/navigation';

import { NeedsUser } from '@/components/auth/NeedsUser';
import {
  currentActor,
  firstParam,
  takeNotice,
  type PageSearchParams,
} from '@/lib/accounts/session';
import { CONNECT_STEP_PARAM, isConnectError } from '@/server/accounts';

import { ACCOUNT_PARAMS, AccountView, loadAccount, type AccountData } from './account-view';

export const dynamic = 'force-dynamic';

export default async function AccountPage({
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
    if (isConnectError(err, 'not-found')) notFound();
    throw err;
  }
  const query = await searchParams;
  const notice = await takeNotice(root, principal.sessionId, query);

  return (
    <AccountView
      data={data}
      actor={actor}
      notice={notice}
      unfolded={{
        item: firstParam(query[ACCOUNT_PARAMS.item]),
        rename: firstParam(query[ACCOUNT_PARAMS.rename]) !== null,
      }}
      connecting={firstParam(query[CONNECT_STEP_PARAM]) !== null}
    />
  );
}
