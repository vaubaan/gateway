/**
 * `POST /accounts/<id>/users/<userId>/remove` — a user removes a user of the account; the
 * last active one stays. One-line adapter over the host-agnostic handler.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; userId: string }> },
): Promise<Response> {
  const { id, userId } = await params;
  return (await getRoot()).accounts.handlers.removeUser(request, id, userId);
}
