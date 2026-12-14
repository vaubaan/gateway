/**
 * `PUT /api/accounts/<id>/validators` — who answers the account's requests:
 * `{ user_ids }` or `{ all_owners: true }`. One-line adapter over `validator-handlers.ts`.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return (await getRoot()).accounts.handlers.putValidators(request, (await params).id);
}
