/**
 * `POST /api/admin/session-lifetime` — how long a web session lasts after its sign-in,
 * set by an administrator and stored in `instance_config`. Operator only,
 * origin-checked; the handler authorizes by itself.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return (await getRoot()).instance.handlers.setSessionLifetime(request);
}
