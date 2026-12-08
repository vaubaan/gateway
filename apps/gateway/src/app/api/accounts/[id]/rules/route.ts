/**
 * `POST /api/accounts/<id>/rules` — a "Never in the same mission" rule `{ labels,
 * confirm? }`; answered 409 `rule-breaks` with the missions it breaks until confirmed.
 * One-line adapter over `label-handlers.ts`.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return (await getRoot()).accounts.handlers.createRule(request, (await params).id);
}
