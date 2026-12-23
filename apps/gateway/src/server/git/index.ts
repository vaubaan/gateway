/**
 * The git remote (spec §4.1 ter; ADR gateway-as-git-remote): the second door
 * of the execution surface. Built by the composition root after the execution
 * module, from its admission (one instance), its decision stages and its
 * audit writer; the upstream stage of its pipeline relays fetches and hands
 * the push tool to the plugins' `execute`. Handbook: docs/handbook/git-remote.md.
 */
import { CallPipeline } from '@vaubaan/gateway-core';
import type { PluginRegistry } from '@vaubaan/plugin-sdk';

import type { InstanceConfig } from '../config';
import type { AccountsModule } from '../accounts';
import type { ExecutionModule } from '../execution';
import type { Logger } from '../logging';
import type { PluginCallGate } from '../plugins/call-gate';
import type { Store } from '../store';
import { systemClock, type Clock } from '../store/clock';
import { GitDoor } from './door';
import { inMemoryInFlightPushes } from './in-flight';
import { startPendingRefSweeper, type PendingRefSweeper } from './sweeper';
import { createGitUpstreamStage, gitMeter, RelayJobs } from './upstream';

export interface GitModuleDeps {
  readonly config: Pick<InstanceConfig, 'git'>;
  readonly store: Pick<Store, 'pendingRefs' | 'accounts'>;
  readonly registry: PluginRegistry;
  readonly execution: Pick<ExecutionModule, 'door' | 'stages' | 'credentialCache'>;
  /** `discoveryAfterCall`: the account's discovery after a push that created a branch. */
  readonly accounts: Pick<AccountsModule, 'credentials' | 'discoveryAfterCall'>;
  readonly logger: Logger;
  readonly clock?: Clock;
  /** Holds a service against a swap of its plugin's version; absent: nothing held. */
  readonly callGate?: PluginCallGate;
  /** Interval of the temporary-ref sweeper (tests). */
  readonly sweepIntervalMs?: number;
}

export interface GitModule {
  readonly door: GitDoor;
  readonly pipeline: CallPipeline;
  readonly sweeper: PendingRefSweeper;
  /** `/git/**` — every method the route exports lands here. */
  readonly handle: (request: Request) => Promise<Response>;
}

export function createGitModule(deps: GitModuleDeps): GitModule {
  const clock = deps.clock ?? systemClock;
  const logger = deps.logger.child({ component: 'git-remote' });
  const { stages, credentialCache } = deps.execution;
  const credentials = deps.accounts.credentials;
  const jobs = new RelayJobs();
  const pipeline = new CallPipeline({
    ...stages,
    upstream: createGitUpstreamStage({
      registry: deps.registry,
      jobs,
      plugins: stages.upstream,
      credentials,
      credentialCache,
      accounts: deps.store.accounts,
      logger,
    }),
    meter: gitMeter,
  });
  const door = new GitDoor({
    config: deps.config,
    registry: deps.registry,
    admission: deps.execution.door.admission,
    pipeline,
    jobs,
    pendingRefs: deps.store.pendingRefs,
    inFlight: inMemoryInFlightPushes(),
    credentials,
    credentialCache,
    accounts: deps.store.accounts,
    discoveryAfterCall: deps.accounts.discoveryAfterCall,
    logger,
    ...(deps.callGate ? { callGate: deps.callGate } : {}),
  });
  const sweeper = startPendingRefSweeper({
    pendingRefs: deps.store.pendingRefs,
    registry: deps.registry,
    credentials,
    credentialCache,
    accounts: deps.store.accounts,
    clock,
    logger,
    ...(deps.sweepIntervalMs !== undefined ? { intervalMs: deps.sweepIntervalMs } : {}),
  });
  return { door, pipeline, sweeper, handle: (request) => door.handle(request) };
}

export { bearerOf, GitDoor, type GitDoorDeps } from './door';
export {
  gitRemoteBase,
  gitRemoteUrl,
  GIT_DOOR_SEGMENT,
  parseGitPath,
  type GitEndpoint,
  type GitPath,
} from './paths';
export { commandListIssue, provisional, readPushCommands } from './command-list';
export * from './constants';
export { inMemoryInFlightPushes, type InFlightPushes } from './in-flight';
export { Push } from './push';
export { deleteTemporaryRefs, isTemporaryRef, temporaryRefName } from './temporary-refs';
export {
  PENDING_REF_GIVE_UP_MS,
  PENDING_REF_SWEEP_BATCH,
  PENDING_REF_SWEEP_INTERVAL_MS,
  startPendingRefSweeper,
  type PendingRefSweeper,
} from './sweeper';
export { refusalLine, refusalText } from './words';
