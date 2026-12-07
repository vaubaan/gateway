/**
 * Shares (spec §0 "Share"; §3.1; §4.2 "Shared with you"; §7.3; §7.8): the
 * owner of an account lets a user or a group use the whole of it in their
 * missions. Built once by the composition root as `root.shares`.
 * Handbook: docs/handbook/authority.md.
 */
import type { PluginRegistry } from '@vaubaan/plugin-sdk';

import type { Authenticator } from '../auth/authenticator';
import type { AuthorityService, MissionGrounds } from '../authority';
import type { SessionStore } from '../compose/ports';
import type { InstanceConfig } from '../config/types';
import type { AccountsModule } from '../accounts';
import type { GroupNames } from '../groups/group-names';
import type { Logger } from '../logging';
import type { Store } from '../store';
import { systemClock, type Clock } from '../store/clock';
import { createShareHandlers, type ShareHandlers } from './handlers';
import { PendingShareStore } from './pending';
import { ShareService } from './service';

export interface SharesModuleDeps {
  readonly config: Pick<InstanceConfig, 'publicUrl'>;
  readonly store: Store;
  readonly registry: PluginRegistry;
  readonly accounts: Pick<AccountsModule, 'service' | 'notices'>;
  readonly authority: Pick<AuthorityService, 'authorityOf'>;
  readonly grounds: Pick<MissionGrounds, 'watchAccount' | 'forecastShare'>;
  readonly authenticator: Authenticator;
  /** Where a share that waits for its confirmation is kept (next to the web sessions). */
  readonly sessions: SessionStore;
  readonly logger: Logger;
  readonly clock?: Clock;
  /** How a group is named to a person (`root.groupNames`). */
  readonly groupNames: Pick<GroupNames, 'text' | 'namings'>;
}

export interface SharesModule {
  readonly service: ShareService;
  readonly handlers: ShareHandlers;
  readonly pending: PendingShareStore;
}

export function createSharesModule(deps: SharesModuleDeps): SharesModule {
  const logger = deps.logger.child({ component: 'shares' });
  const service = new ShareService({
    store: deps.store,
    registry: deps.registry,
    accounts: deps.accounts.service,
    authority: deps.authority,
    grounds: deps.grounds,
    audit: deps.store.auditWriter,
    clock: deps.clock ?? systemClock,
    logger,
    groupNames: deps.groupNames,
  });
  const pending = new PendingShareStore(deps.sessions);
  const handlers = createShareHandlers({
    publicUrl: deps.config.publicUrl,
    authenticator: deps.authenticator,
    shares: service,
    notices: deps.accounts.notices,
    pending,
    logger,
  });
  return { service, handlers, pending };
}

export {
  isShareError,
  SHARE_ERROR_CODES,
  SHARE_ERROR_MESSAGES,
  ShareError,
  type ShareErrorCode,
} from './errors';
export {
  createShareHandlers,
  heldPath,
  SHARE_FIELDS,
  SHARED_WITH_YOU,
  sharePath,
  type ShareHandlers,
} from './handlers';
export {
  PendingShareStore,
  SHARE_CONFIRM_PARAM,
  SHARE_CONFIRM_TTL_MS,
  type PendingShare,
} from './pending';
export {
  ShareService,
  unshareableReason,
  type ReceivedShare,
  type RestoredMission,
  type RevokeOutcome,
  type ShareContext,
  type ShareForecast,
  type ShareInput,
  type ShareOutcome,
  type ShareServiceDeps,
  type ShareTargetInput,
  type ShareView,
  type AccountHolders,
  type HeldShare,
  type HolderPerson,
  type HolderView,
  type HoldBasis,
  type UnshareableReason,
} from './service';
