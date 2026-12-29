/**
 * `/upload/**` — the upload link (spec §4.1 quinquies). Thin Next adapter over the
 * host-agnostic door (`server/upload/door.ts`). The proxy (`src/proxy.ts`) does not run on
 * this path: it would buffer the body in memory.
 */
import { getRoot } from '@/server/compose';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handle(request: Request): Promise<Response> {
  return (await getRoot()).upload.handle(request);
}

export { handle as GET, handle as POST, handle as PUT, handle as DELETE };
