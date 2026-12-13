/**
 * `POST /api/notifications/working-hours` — saves my working hours (the Settings form).
 * Human session only (a bearer is refused), origin-checked, body bounded.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return (await getRoot()).notifications.handlers.setWorkingHours(request);
}
