/**
 * `POST /api/accounts/<id>/sorting/open` — one label of the account opened at a trust level, the
 * platform mission form's one-line offer. One-line adapter over `sorting-handlers.ts`.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return (await getRoot()).accounts.handlers.openLabel(request, (await params).id);
}
