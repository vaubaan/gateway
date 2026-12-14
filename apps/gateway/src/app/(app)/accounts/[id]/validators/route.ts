/**
 * `POST /accounts/<id>/validators` — the account page's "Who answers requests" form.
 * One-line adapter over `validator-handlers.ts`.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return (await getRoot()).accounts.handlers.postValidatorsForm(request, (await params).id);
}
