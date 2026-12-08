/**
 * `GET /api/accounts/<id>/labels` — the labels and rules of an account, with what each
 * touches today; `POST` — a label of the owner's `{ name, level?, pattern?, items?, identifiers? }`.
 * One-line adapters over `label-handlers.ts`.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params): Promise<Response> {
  return (await getRoot()).accounts.handlers.overview(request, (await params).id);
}

export async function POST(request: Request, { params }: Params): Promise<Response> {
  return (await getRoot()).accounts.handlers.createLabel(request, (await params).id);
}
