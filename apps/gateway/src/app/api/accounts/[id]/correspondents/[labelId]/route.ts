/**
 * `PATCH /api/accounts/<id>/correspondents/<labelId>` — `{ name?, pattern?, identifiers? }`;
 * `DELETE`. One-line adapters over `correspondent-handlers.ts`.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; labelId: string }> };

export async function PATCH(request: Request, { params }: Params): Promise<Response> {
  const { id, labelId } = await params;
  return (await getRoot()).accounts.handlers.updateCorrespondent(request, id, labelId);
}

export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  const { id, labelId } = await params;
  return (await getRoot()).accounts.handlers.deleteCorrespondent(request, id, labelId);
}
