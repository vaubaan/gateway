/**
 * `POST /api/missions/<id>/tokens/<tokenId>/replace` — a user who reaches the mission
 * replaces a key under its name in one act; the new secret is in this answer only.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; tokenId: string }> },
): Promise<Response> {
  const { id, tokenId } = await context.params;
  return (await getRoot()).missions.handlers.replaceToken(request, id, tokenId);
}
