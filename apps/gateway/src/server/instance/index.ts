/**
 * The instance's own identity in the interface (spec §4.2, §4.3): its name,
 * set by the configuration or by an administrator, and the host it stands
 * beside. Built once by the composition root as `root.instance`.
 * Handbook: docs/handbook/configuration.md, "Instance name".
 */
import type { AuditWriter } from '@vaubaan/gateway-core';

import type { Authenticator } from '../auth/authenticator';
import type { InstanceConfig } from '../config';
import type { Logger } from '../logging';
import { systemClock, type Clock } from '../store/clock';
import type { ConfigRepo } from '../store/repositories/config';
import type { SessionLifetimeService } from '../auth/session-lifetime';
import { createInstanceNameHandlers, type InstanceNameHandlers } from './handlers';
import {
  createSessionLifetimeHandlers,
  type SessionLifetimeHandlers,
} from './session-lifetime-handlers';
import { InstanceNameService } from './settings';

export {
  INSTANCE_NAME_ACTION,
  INSTANCE_NAME_ANCHOR,
  INSTANCE_NAME_PAGE,
  NAME_FIELD,
  NAME_PROBLEM_PARAM,
  type InstanceNameProblem,
} from './handlers';
export {
  HOURS_FIELD,
  LIFETIME_PROBLEM_PARAM,
  SESSION_LIFETIME_ACTION,
  SESSION_LIFETIME_ANCHOR,
  type SessionLifetimeProblem,
} from './session-lifetime-handlers';
export {
  INSTANCE_NAME_KEY,
  INSTANCE_NAME_OBJECT_ID,
  InstanceNameLockedError,
  InstanceNameService,
  InvalidInstanceNameError,
  type InstanceIdentity,
  type InstanceNameSource,
  type InstanceNameState,
} from './settings';

export interface InstanceModuleDeps {
  readonly config: Pick<InstanceConfig, 'instanceName' | 'publicUrl'>;
  readonly store: { readonly config: ConfigRepo; readonly auditWriter: AuditWriter };
  readonly authenticator: Authenticator;
  readonly sessionLifetime: SessionLifetimeService;
  readonly logger: Logger;
  readonly clock?: Clock;
}

export interface InstanceModule {
  readonly name: InstanceNameService;
  readonly handlers: InstanceNameHandlers & SessionLifetimeHandlers;
}

export function createInstanceModule(deps: InstanceModuleDeps): InstanceModule {
  const name = new InstanceNameService({ config: deps.config, store: deps.store.config });
  const logger = deps.logger.child({ component: 'instance' });
  const clock = deps.clock ?? systemClock;
  const handlers = {
    ...createInstanceNameHandlers({
      publicUrl: deps.config.publicUrl,
      authenticator: deps.authenticator,
      settings: name,
      audit: deps.store.auditWriter,
      logger,
      clock,
    }),
    ...createSessionLifetimeHandlers({
      publicUrl: deps.config.publicUrl,
      authenticator: deps.authenticator,
      lifetime: deps.sessionLifetime,
      audit: deps.store.auditWriter,
      logger,
      clock,
    }),
  };
  return { name, handlers };
}
