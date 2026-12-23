/**
 * @vaubaan/gateway-core — the v5 decision core, refusal model, audit shape
 * and pipeline skeleton. No transport, no store, no service: those are the
 * execution door (`apps/gateway/src/server/execution`), the embedded store and the plugins.
 */

// The public API, named: what the other packages and the applications import.
// A name missing here is internal to the package (structural test: no `export *`).
export { acceptedRisksOf, REFUSAL_CODES, tokenAttributionOf } from './types.ts';
export type {
  AuthenticatedToken,
  BearerKind,
  CatalogLabelsOfType,
  CatalogRule,
  AccountLoss,
  AccountStatus,
  MissionAccount,
  MissionContext,
  MissionResource,
  MissionHolding,
} from './types.ts';
export {
  AUTH_FAILURE_MESSAGES,
  AUTH_FAILURE_REASONS,
  AUTH_REQUIRED_HTTP_STATUS,
  AUTH_REQUIRED_RPC_CODE,
  AuthError,
  LABEL_USERS_GRANT,
  NOT_REACHED,
  REACHER_MAY_ADD,
  requestCappedSentence,
  requestRaisedSentence,
  isRefusal,
  isUnavailableAccountStatus,
  REFUSAL_RPC_CODE,
  REFUSALS_PAGE_URL,
  refusalDocUrl,
  refusalToRpcError,
  refuse,
  rpcError,
} from './errors.ts';
export { durationWords, usualAnswerSentence, type UsualAnswerView } from './usual-answer.ts';
export type {
  AuthFailureReason,
  CallDeclinedRefusal,
  RaisedRequestFields,
  ReachedResourceView,
  Refusal,
  ActionNotGrantedRefusal,
  ApprovalRequiredRefusal,
  LabelNotInMissionRefusal,
  LimitReachedRefusal,
  RateLimitedRefusal,
  ToolUnavailableRefusal,
} from './errors.ts';
export {
  BOOTSTRAP_ACTOR_ID,
  BOOTSTRAP_ACTOR_LABEL,
  CONFIGURATION_ACTOR_ID,
  CONFIGURATION_ACTOR_LABEL,
  MemoryAuditWriter,
  RECOVERY_ACTOR_ID,
  RECOVERY_ACTOR_LABEL,
  SCHEDULE_ACTOR_ID,
  SCHEDULE_ACTOR_LABEL,
  DISCOVERY_ACTOR_ID,
  DISCOVERY_ACTOR_LABEL,
  MIGRATION_ACTOR_ID,
  MIGRATION_ACTOR_LABEL,
  STARTUP_ACTOR_ID,
  STARTUP_ACTOR_LABEL,
} from './audit.ts';
export type {
  AdminAct,
  AdminAuditEntry,
  AdminObjectType,
  AuditDecision,
  AuditEntry,
  AuditWriter,
  CallAuditEntry,
  AuditPart,
  CallPathStep,
} from './audit.ts';
export { canonicalJson, fingerprintArguments } from './fingerprint.ts';
export { MemoryCacheClient } from './cache.ts';
export type { CacheClient } from './cache.ts';
export { holdingsLabel } from './risk-gateway.ts';
export type { CallVerdict, HoldingToJudge } from './risk-gateway.ts';
export {
  NO_PART_REASON,
  NO_PARTS_PLUGIN_REASON,
  SPLIT_FAILED_REASON,
  type SplitOutcome,
  GRANT_ADVICE,
  evaluatePartsForHoldings,
  splitCall,
  splitsIntoParts,
  unlistedCreationReason,
  type PartHolding,
  type PartsSplitter,
} from './parts-gateway.ts';
export {
  ACCOUNT_ARGUMENT,
  CONFIRM_CREATE_ARGUMENT,
  splitAccountArgument,
  splitConfirmCreate,
} from './call-arguments.ts';
export {
  callAuditBase,
  CallPipeline,
  checkDoor,
  checkMissionActive,
  DoorAuthenticator,
  parseBearer,
} from './pipeline.ts';
export {
  isUpstreamFailureError,
  isUpstreamRefusalError,
  upstreamErrorClassName,
  UpstreamFailureError,
  UpstreamRefusalError,
} from './upstream-errors.ts';
export type {
  BudgetDecision,
  BudgetInput,
  BudgetStage,
  CallOutcome,
  CallPipelineDeps,
  CallRequest,
  CallTarget,
  ClientOrigin,
  CredentialResolver,
  ResolvedCredential,
  ResourceResolution,
  ResourceStage,
  RiskStage,
  UpstreamStage,
} from './pipeline.ts';
export type { CitedResource } from './cited.ts';
export { jsonBytes, jsonMeter, requestBytesOf } from './bytes.ts';
export type { CallBytes, CallMeter } from './bytes.ts';
