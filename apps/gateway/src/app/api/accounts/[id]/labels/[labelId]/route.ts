/**
 * `GET /api/accounts/<id>/labels/<labelId>` — what a label touches today; `PATCH` —
 * `{ name?, pattern?, items?, identifiers? }`; `DELETE`. One-line adapters over `label-handlers.ts`.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; labelId: string }> };

export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id, labelId } = await params;
  return (await getRoot()).accounts.handlers.touches(request, id, labelId);
}

export async function PATCH(request: Request, { params }: Params): Promise<Response> {
  const { id, labelId } = await params;
  return (await getRoot()).accounts.handlers.updateLabel(request, id, labelId);
}

export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  const { id, labelId } = await params;
  return (await getRoot()).accounts.handlers.deleteLabel(request, id, labelId);
}
