/**
 * `POST /admin/accounts/<id>/give-user` — gives a user to an account no active user is left
 * on (spec §2.3: the one act of administration on an account). Administrator only; the
 * handler authorizes by itself. One-line adapter over the host-agnostic handler.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return (await getRoot()).accounts.handlers.giveUser(request, (await params).id);
}
