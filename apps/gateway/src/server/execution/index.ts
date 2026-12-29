import { NO_NOTIFICATIONS, type NotificationEvents } from '../notifications/events';
import { createConnectGuideTool } from './connect-guide';
/**
 * Execution MCP door (spec §4.1, §2.4, §6, §7.5): the pipeline
 * of `@vaubaan/gateway-core` with its real stages, the bearer dispatch, the
 * token verifier and the upstream-credential cache, `tools/list`, `tools/call`
 * and the catalog endpoint. Built once by the composition root as
 * `root.execution`. Handbook: docs/handbook/execution-door.md.
 */
import {
  CallPipeline,
  upstreamErrorClassName,
  type CacheClient,
  type CallPipelineDeps,
} from '@vaubaan/gateway-core';
import type { PluginRegistry } from '@vaubaan/plugin-sdk';

import type { AuthModule } from '../auth';
import type { AccountBells } from '../authority';
import { createBudgetStage, type MissionLogService } from '../budget';
import type { BuildInfo } from '../compose/root';
import type { RateLimiter } from '../compose/ports';
import type { InstanceConfig } from '../config';
import type { AccountsModule } from '../accounts';
import { callerUserId } from '../accounts/discovery-after-call';
import { stackFramesOf, type Logger } from '../logging';
import type { MissionsModule } from '../missions';
import type { Store } from '../store';
import { systemClock, type Clock } from '../store/clock';
import { AccountCredentialCache } from './credential-cache';
import { CreatedResources } from './created-resources';
import { ExecutionDoor } from './door';
import { createResourceStage } from './resource-stage';
import { withReachAsk } from './reach-ask';
import { pluginCeiling } from './ceiling';
import { SlidingWindowRateLimiter, type SlidingWindows } from '../rate-limit';
import { withCallPath } from './call-path';
import { withDecisionTelemetry, type TelemetrySink } from './telemetry-sink';
import { createRiskStage } from './risk-stage';
import { withGrantAsk } from './grant-ask';
import { TokenVerifier } from './token-verifier';
import { createUpstreamStage, type HostComposedExecute } from './upstream-stage';
import type { PluginCallGate } from '../plugins/call-gate';
import { createUsualAnswerReader } from '../requests/usual-answer';
import { createRequestWatch, type RequestWatch } from '../requests/watch';
import type { UploadLinkMaker } from '../upload/links';
import { RequestTool, requestTool } from './request-tool';

export interface ExecutionModuleDeps {
  readonly config: Pick<
    InstanceConfig,
    | 'publicUrl'
    | 'trustedProxies'
    | 'clientIpHeader'
    | 'mcp'
    | 'execution'
    | 'selfResources'
    | 'requests'
  >;
  readonly store: Store;
  readonly registry: PluginRegistry;
  /** The remote URL of one repository of a service (`git/paths`, `gitRemoteUrl`, bound to the public URL). */
  readonly gitRemoteUrl: (serviceId: string, ref: string) => string;
  readonly auth: Pick<AuthModule, 'sessions'>;
  readonly missions: Pick<MissionsModule, 'service'>;
  /** `discoveryAfterCall`: the account's discovery after a call that created a resource. */
  readonly accounts: Pick<AccountsModule, 'credentials' | 'discoveryAfterCall' | 'itemsAtStart'>;
  /** Who answers each account's requests: the usual answer time reads their hours. */
  readonly bells: Pick<AccountBells, 'rungOf'>;
  /** The budget's mission log service (quota, rate windows, gate) — one per process. */
  readonly budget: MissionLogService;
  /** The windows of the plugins' rate ceilings (`ceiling.ts`); default: a private one. */
  readonly ceilingWindows?: SlidingWindows;
  readonly cache: CacheClient;
  readonly rateLimiter: RateLimiter;
  readonly logger: Logger;
  readonly build: BuildInfo;
  readonly clock?: Clock;
  /** Receives each `plugin.execute` outcome (community telemetry); default: nothing. */
  readonly telemetry?: TelemetrySink;
  /** Holds a call's service against a swap of its plugin's version; absent: nothing held. */
  readonly callGate?: PluginCallGate;
  /** Services whose plugin this start could not load, with why; absent: none. */
  readonly notServed?: ReadonlyMap<string, string>;
  /** The `execute` of each plugin the host composes itself (`compose/vaubaan.ts`), by plugin id. */
  readonly hostExecutes?: ReadonlyMap<string, HostComposedExecute>;
  /** Told of a request a refusal raised outside the budget (spec §3.6); default: nobody. */
  readonly notifications?: Pick<NotificationEvents, 'requestOpened'>;
  /** Wakes a `vaubaan__request` that waits when a request is answered; absent: a private one. */
  readonly requestWatch?: RequestWatch;
  /** Makes the upload links a plugin's link tool asks for (`upload/links.ts`); absent: none. */
  readonly uploadLinks?: UploadLinkMaker;
}

export interface ExecutionHandlers {
  /** `/mcp` — MCP Streamable HTTP. */
  readonly mcp: (request: Request) => Promise<Response>;
  /** `GET /mcp/catalog`. */
  readonly catalog: (request: Request) => Promise<Response>;
}

/** The stages of the call pipeline, for the git door's own pipeline (same stages, same audit). */
export type ExecutionStages = CallPipelineDeps;

export interface ExecutionModule {
  readonly pipeline: CallPipeline;
  readonly stages: ExecutionStages;
  readonly credentialCache: AccountCredentialCache;
  /** The verifier of mission tokens: the management door identifies one with it, to refuse it by kind. */
  readonly tokens: TokenVerifier;
  readonly door: ExecutionDoor;
  readonly handlers: ExecutionHandlers;
}

export function createExecutionModule(deps: ExecutionModuleDeps): ExecutionModule {
  const clock = deps.clock ?? systemClock;
  const logger = deps.logger.child({ component: 'execution-door' });
  const credentialCache = new AccountCredentialCache(deps.cache);

  // Each decided call is written with the path its parts named (spec §8, the Activity's "Where").
  const callAudit = withCallPath(deps.store.auditWriter, {
    registry: deps.registry,
    accounts: deps.store.accounts,
    onError: (error) =>
      logger.warn('call path not recorded', { error: upstreamErrorClassName(error) }),
  });
  // The plugin's rate ceiling, judged before the five refusals and recorded on the calls
  // that reach the service (risk model §4bis, §8).
  const ceiling = pluginCeiling({
    registry: deps.registry,
    accounts: deps.store.accounts,
    windows: deps.ceilingWindows ?? new SlidingWindowRateLimiter(),
    nowMs: () => clock.now().getTime(),
  });
  // A decision stage threw, or an SDK 6 plugin's split did: the call is refused and audited;
  // this is the operator's trace. The error's message is left out on purpose — a classifier's
  // error text can quote the arguments, which no log line carries — so the class and the
  // frames are what locate the fault.
  const stageFailed: NonNullable<CallPipelineDeps['onStageError']> = (stage, error, call) =>
    logger.error('call refused: a decision stage failed', {
      stage,
      tool: call.tool,
      error_class: upstreamErrorClassName(error),
      stack_frames: stackFramesOf(error),
    });
  const stages: ExecutionStages = {
    // A resource the mission does not reach: the refusal raises "reach this resource" (spec §3.3
    // bis), the same wherever it is and whether it exists (P852, option B).
    resources: withReachAsk(
      ceiling.withCeiling(
        createResourceStage({
          registry: deps.registry,
          accounts: deps.store.accounts,
          notServed: deps.notServed ?? new Map(),
          itemsPending: (accountId) => deps.accounts.itemsAtStart.pendingSentence(accountId),
        }),
      ),
      {
        store: deps.store,
        registry: deps.registry,
        config: deps.config,
        clock,
        notifications: deps.notifications ?? NO_NOTIFICATIONS,
        awaitingDiscovery: (missionId, accountId, ref) =>
          deps.accounts.discoveryAfterCall.awaits(missionId, accountId, ref),
        discover: (ctx, accountId, tool) =>
          deps.accounts.discoveryAfterCall.schedule(accountId, {
            missionId: ctx.mission.id,
            tool,
            userId: callerUserId(ctx),
          }),
      },
    ),
    // An action missing from a label the mission holds: the refusal raises "grant this
    // action" (spec §3.3 bis).
    risks: withGrantAsk(
      createRiskStage({
        registry: deps.registry,
        accounts: deps.store.accounts,
        onSplitError: (error, call) => stageFailed('risk', error, call),
      }),
      {
        store: deps.store,
        selfResources: deps.config.selfResources,
        config: deps.config,
        clock,
        notifications: deps.notifications,
        awaitingDiscovery: (missionId, accountId, ref) =>
          deps.accounts.discoveryAfterCall.awaits(missionId, accountId, ref),
      },
    ),
    budget: createBudgetStage({ service: deps.budget, missions: deps.store.missions }),
    upstream: ceiling.withCeilingRecord(
      createUpstreamStage({
        hostExecutes: deps.hostExecutes,
        personOf: async (accountId) =>
          (await deps.store.accountUsers.usersOf(accountId)).find((u) => u.active)?.userId ?? null,
        credentials: deps.accounts.credentials,
        credentialCache,
        accounts: deps.store.accounts,
        logger,
        telemetry: deps.telemetry,
        callTimeoutSeconds: deps.config.execution.callTimeoutSeconds,
        ...(deps.uploadLinks ? { uploadLinks: deps.uploadLinks } : {}),
      }),
    ),
    audit: deps.telemetry
      ? withDecisionTelemetry(callAudit, deps.telemetry, (error) =>
          logger.warn('telemetry sink failed', { error: upstreamErrorClassName(error) }),
        )
      : callAudit,
    now: () => clock.now(),
    onStageError: stageFailed,
  };
  const pipeline = new CallPipeline(stages);

  const createdResources = new CreatedResources({
    registry: deps.registry,
    store: deps.store,
    audit: deps.store.auditWriter,
    selfResources: deps.config.selfResources,
    logger,
    clock,
  });

  const tokens = new TokenVerifier({ missions: deps.missions.service });
  const requestToolRunner = new RequestTool({
    store: deps.store,
    publicUrl: deps.config.publicUrl,
    clock,
    watch: deps.requestWatch ?? createRequestWatch(),
    waitMaxSeconds: deps.config.requests.waitMaxSeconds,
    usualAnswer: createUsualAnswerReader({
      store: deps.store,
      rungOf: (account) => deps.bells.rungOf(account),
      clock,
    }),
  });
  const door = new ExecutionDoor({
    hostToolAudit: deps.store.auditWriter,
    hostTools: [
      createConnectGuideTool({ registry: deps.registry, publicUrl: deps.config.publicUrl }),
      {
        declaration: requestTool(deps.config.requests.waitMaxSeconds),
        run: (ctx, args, call) =>
          requestToolRunner.run(ctx, args, {
            signal: call.signal,
            ...(call.progress
              ? {
                  heartbeat: (waited) =>
                    call.progress?.(`still waiting for an answer (${waited} s)`) ??
                    Promise.resolve(),
                }
              : {}),
          }),
      },
    ],
    config: deps.config,
    store: deps.store,
    registry: deps.registry,
    tokens,
    tokenUse: deps.store.missions,
    webSessions: deps.auth.sessions,
    budget: deps.budget,
    pipeline,
    instructionsOf: async (mission, prefix) => {
      const kit = await deps.missions.service.kitOf(mission, { prefix });
      return { short: kit.agent_instructions_short, full: kit.agent_instructions };
    },
    // What a creating call made joins the mission on the request path (local writes),
    // then the account's discovery runs off it (ADRs created-resources-join-the-mission,
    // created-resources-join-the-mission).
    afterCall: async (ctx, call) => {
      const created = await createdResources.record(ctx, call);
      deps.accounts.discoveryAfterCall.afterCall(ctx, call, created);
    },
    rateLimiter: deps.rateLimiter,
    logger,
    build: deps.build,
    clock,
    // Always offered: the catalog names a git remote only for an account whose plugin is
    // one (`registry.gitRemoteOf`), read at each request — a plugin installed at a first
    // connection included.
    gitRemote: { remoteUrl: deps.gitRemoteUrl },
    ...(deps.callGate ? { callGate: deps.callGate } : {}),
  });

  return {
    pipeline,
    stages,
    credentialCache,
    tokens,
    door,
    handlers: {
      mcp: (request) => door.handleMcp(request),
      catalog: (request) => door.handleCatalog(request),
    },
  };
}

export { AccountCredentialCache, MAX_UPSTREAM_CREDENTIAL_TTL_SECONDS } from './credential-cache';
export {
  CREATED_BY_THE_MISSION,
  CreatedResources,
  type CreatedResourcesDeps,
} from './created-resources';
export {
  CALL_REJECTED_RPC_CODE,
  ExecutionDoor,
  MCP_SERVER_INFO_NAME,
  SURFACE_RATE_LIMITED_RPC_CODE,
  type ExecutionDoorDeps,
} from './door';
export {
  isDenial,
  MissionAdmission,
  SURFACE_RATE_WINDOW_MS,
  TOKEN_LAST_USED_GRANULARITY_SECONDS,
  type AdmissionDenial,
  type Admitted,
  type MissionAdmissionDeps,
  type TokenUseRecorder,
} from './admission';
export {
  ACCOUNT_IMPORT_PATH,
  CONNECT_GUIDE_TOOL_NAME,
  connectGuideTool,
  holdsVaubaanAccount,
} from './connect-guide';
export { loadMissionContext, missionResourceOf, periodOf } from './mission-context';
export {
  AGENT_LABEL_HEADER,
  AGENT_LABEL_MAX_LENGTH,
  AGENT_LABEL_META_KEY,
  agentLabelOf,
  clientOriginOf,
  parseAgentLabel,
  readAgentLabel,
  trustedProxyList,
  type AgentLabelCarrier,
  type AgentLabelParse,
  type AgentLabelReading,
  type AgentLabelRejection,
  type DroppedAgentLabel,
} from './request-meta';
export { createResourceStage, withRoot } from './resource-stage';
export { accountResourcesOf, createRiskStage, holdingsToJudge } from './risk-stage';
export { TokenVerifier } from './token-verifier';
export {
  buildCatalog,
  callableServices,
  callableTools,
  type GitRemoteView,
  type CatalogBudgetLine,
  type CatalogAccount,
  type CatalogResource,
  type CatalogToken,
  type CatalogTool,
  type MissionCatalog,
} from './tools';
export {
  NOOP_TELEMETRY_SINK,
  type PluginExecution,
  type PluginOutcome,
  type TelemetrySink,
} from './telemetry-sink';
export { createUpstreamStage, type HostCaller, type HostComposedExecute } from './upstream-stage';
