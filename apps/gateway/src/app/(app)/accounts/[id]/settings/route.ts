/**
 * `POST /accounts/<id>/settings` — the owner's settings of the account, apart from
 * its key (ADR account-settings-live-outside-the-key). One-line adapter over the
 * host-agnostic handler.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return (await getRoot()).accounts.handlers.setSettings(request, (await params).id);
}
