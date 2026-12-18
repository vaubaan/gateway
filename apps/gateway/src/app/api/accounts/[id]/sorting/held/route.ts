/**
 * `POST /api/accounts/<id>/sorting/held` — a user's answer for a new resource a rule's
 * "ask a user of the account" held out: `{ resource, yes }`. One-line adapter over `sorting-handlers.ts`.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return (await getRoot()).accounts.handlers.answerHeld(request, (await params).id);
}
