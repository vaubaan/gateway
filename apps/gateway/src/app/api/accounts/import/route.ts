/**
 * `POST /api/accounts/import` — an agent connects an account by its key, from its shell,
 * with its mission key (spec §4.1 quater). Thin Next adapter over `server/account-import`.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return (await getRoot()).accountImport.handlers.importAccount(request);
}
