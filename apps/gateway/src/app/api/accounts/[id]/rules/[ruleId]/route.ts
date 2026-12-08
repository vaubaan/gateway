/** `DELETE /api/accounts/<id>/rules/<ruleId>` — one-line adapter over `label-handlers.ts`. */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; ruleId: string }> },
): Promise<Response> {
  const { id, ruleId } = await params;
  return (await getRoot()).accounts.handlers.deleteRule(request, id, ruleId);
}
