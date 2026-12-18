/**
 * `POST /api/missions/<id>/rotate` — a user who reaches the mission replaces their own key
 * (`key of <email>`), origin-checked.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  return (await getRoot()).missions.handlers.rotate(request, id);
}
