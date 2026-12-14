/**
 * `GET /api/accounts/<id>/sorting` — the account's labels, rules and rights with their
 * revision; `PUT` saves an edit previewed on that revision. One-line adapters over
 * `sorting-handlers.ts`.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params): Promise<Response> {
  return (await getRoot()).accounts.handlers.getSorting(request, (await params).id);
}

export async function PUT(request: Request, { params }: Params): Promise<Response> {
  return (await getRoot()).accounts.handlers.putSorting(request, (await params).id);
}
