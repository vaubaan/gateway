/**
 * Authority (spec §3.1, §2.3): what a user may accept on an account (as one of its users: the
 * whole account), and which accounts of a mission serve it no more (derived on every read,
 * never stored). Built once by the composition root as `root.authority`.
 * Handbook: docs/handbook/authority.md.
 */
import type { PluginRegistry } from '@vaubaan/plugin-sdk';

import type { Logger } from '../logging';
import type { Store } from '../store';
import { systemClock, type Clock } from '../store/clock';
import { AccountAuthorityService } from './authority-service';
import { MissionGrounds } from './mission-grounds';
import { AccountValidators } from './validators';
import type { NotificationEvents } from '../notifications/events';

export interface AuthorityModuleDeps {
  readonly store: Pick<
    Store,
    | 'users'
    | 'groups'
    | 'accounts'
    | 'accountUsers'
    | 'missions'
    | 'audit'
    | 'labels'
    | 'accountValidators'
    | 'auditWriter'
  >;
  readonly registry: PluginRegistry;
  readonly logger: Logger;
  readonly clock?: Clock;
  /** Told of each mission a revocation took an account from (spec §4.2 bis); default: nobody. */
  readonly notifications?: Pick<NotificationEvents, 'missionAccountLost'>;
}

export interface AuthorityModule {
  readonly service: AccountAuthorityService;
  readonly grounds: MissionGrounds;
  /** Who answers each account's requests (spec §3.6). */
  readonly validators: AccountValidators;
}

export function createAuthorityModule(deps: AuthorityModuleDeps): AuthorityModule {
  const logger = deps.logger.child({ component: 'authority' });
  const service = new AccountAuthorityService({
    registry: deps.registry,
    users: deps.store.users,
    accounts: deps.store.accounts,
    accountUsers: deps.store.accountUsers,
    labels: deps.store.labels,
  });
  const grounds = new MissionGrounds({
    missions: deps.store.missions,
    accounts: deps.store.accounts,
    audit: deps.store.audit,
    clock: deps.clock ?? systemClock,
    logger,
    notifications: deps.notifications,
  });
  const validators = new AccountValidators({
    store: deps.store,
    authority: service,
    clock: deps.clock ?? systemClock,
  });
  return { service, grounds, validators };
}

export {
  AccountAuthorityService,
  type AuthorityBasis,
  type AuthorityService,
  type Subject,
  type AccountAuthority,
  type AccountAuthorityDeps,
} from './authority-service';
export {
  explicitRiskIdsOf,
  fullCatalogRiskIds,
  uncoveredRisks,
} from '../../lib/authority/catalog-authority';
export { findActiveUserByEmail, principalLabel, type UserLookup } from './principals';
export {
  MissionGrounds,
  PART_LOSS_CAUSES,
  partitionOf,
  type GroundsShift,
  type GroundsWatch,
  type InspectedMission,
  type LostPart,
  type PartLossCause,
  type MissionGroundsDeps,
} from './mission-grounds';
export {
  AccountValidators,
  type AccountValidatorsDeps,
  type SetValidatorsResult,
  type ValidatorsView,
} from './validators';
