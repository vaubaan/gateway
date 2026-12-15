/**
 * `GET /api/accounts/<id>/correspondents` — the account's correspondent labels; `POST` — one
 * more `{ name, pattern?, identifiers? }`. One-line adapters over `correspondent-handlers.ts`.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params): Promise<Response> {
  return (await getRoot()).accounts.handlers.correspondents(request, (await params).id);
}

export async function POST(request: Request, { params }: Params): Promise<Response> {
  return (await getRoot()).accounts.handlers.createCorrespondent(request, (await params).id);
}
