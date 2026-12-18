/**
 * `PUT /api/accounts/<id>/bells` — switch a bell of the account: `{ user_id, on }`.
 * One-line adapter over `bell-handlers.ts`.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return (await getRoot()).accounts.handlers.putBell(request, (await params).id);
}
