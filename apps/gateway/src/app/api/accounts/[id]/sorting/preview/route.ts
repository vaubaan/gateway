/**
 * `POST /api/accounts/<id>/sorting/preview` — what an edit of the account's rules would move,
 * and the missions it reaches. One-line adapter over `sorting-handlers.ts`.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return (await getRoot()).accounts.handlers.previewSorting(request, (await params).id);
}
