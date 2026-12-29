/**
 * The upload link (spec §4.1 quinquies; ADR an-upload-link-is-a-door-of-the-host): a door of the
 * host for a file larger than an MCP call. `links.ts` makes the links the upstream stage gives a
 * plugin's link tool; `door.ts` takes the one PUT of each. Handbook: docs/handbook/upload-link.md.
 */
import type { PluginRegistry } from '@vaubaan/plugin-sdk';

import type { AccountsModule } from '../accounts';
import type { ExecutionModule } from '../execution';
import type { Logger } from '../logging';
import type { PluginCallGate } from '../plugins/call-gate';
import type { Store } from '../store';
import { systemClock, type Clock } from '../store/clock';
import { UploadDoor } from './door';

export interface UploadModuleDeps {
  readonly store: Pick<Store, 'uploadLinks' | 'missions'>;
  readonly registry: PluginRegistry;
  readonly execution: Pick<ExecutionModule, 'door' | 'stages'>;
  readonly accounts: Pick<AccountsModule, 'credentials'>;
  readonly logger: Logger;
  readonly clock?: Clock;
  readonly callGate?: PluginCallGate;
}

export interface UploadModule {
  readonly door: UploadDoor;
  /** `/upload/**` — every method the route exports lands here. */
  readonly handle: (request: Request) => Promise<Response>;
}

export function createUploadModule(deps: UploadModuleDeps): UploadModule {
  const door = new UploadDoor({
    registry: deps.registry,
    links: deps.store.uploadLinks,
    missions: deps.store.missions,
    credentials: deps.accounts.credentials,
    admission: deps.execution.door.admission,
    audit: deps.execution.stages.audit,
    clock: deps.clock ?? systemClock,
    logger: deps.logger.child({ component: 'upload-link' }),
    ...(deps.callGate ? { callGate: deps.callGate } : {}),
  });
  return { door, handle: (request) => door.handle(request) };
}

export { parseUploadPath, UploadBodyError, UploadDoor, type UploadDoorDeps } from './door';
export {
  createUploadLinkMaker,
  secretHashOf,
  uploadLinkUrl,
  UPLOAD_DOOR_SEGMENT,
  UploadLinkRequestError,
  type UploadLinkMaker,
} from './links';
