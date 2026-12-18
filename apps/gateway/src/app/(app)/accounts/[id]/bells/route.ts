/**
 * `POST /accounts/<id>/bells` — the account page's bell switch (`user_id`, `on=1|0`).
 * One-line adapter over `bell-handlers.ts`.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return (await getRoot()).accounts.handlers.postBellForm(request, (await params).id);
}
