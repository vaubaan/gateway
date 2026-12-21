/**
 * `@vaubaan/plugin-sdk` — everything a plugin needs, and nothing
 * from the gateway application.
 *
 * Spec : docs/spec/vaubaan-gateway.md §5 (plugins), §10 (structural tests) ;
 *        docs/spec/gateway-risk-model.md §4.6 (macro-actions), §7.
 * ADR  : docs/decisions/plugin-contract-and-credential-spec.md.
 * Handbook : docs/handbook/plugin-sdk.md.
 *
 * A plugin imports this package and nothing else of the gateway, its tests
 * included (the `no-restricted-imports` rule of `plugins/**`) ; what it needs
 * of `@vaubaan/shared` and `@vaubaan/policy-engine` is re-exported here or
 * from `/testing`. The host builds one `PluginRegistry` from the plugins it
 * ships — the single service list every other list derives from.
 *
 * Two subpaths hold what most plugins never import :
 *   - `@vaubaan/plugin-sdk/testing` — the test kit every plugin runs ;
 *   - `@vaubaan/plugin-sdk/git` — the git wire code and `GitRemoteCapability`,
 *     for the one plugin that is the instance's git remote and the host's git door.
 */

export * from './plugin.ts';
export * from './samples.ts';
export * from './credential.ts';
export * from './account-settings.ts';
export * from './catalog-loader.ts';
export * from './catalog-rules.ts';
export * from './catalog-path.ts';
export * from './arguments.ts';
export * from './slices.ts';
export * from './refusal.ts';
export * from './results.ts';
export * from './guards.ts';
export * from './transport/index.ts';
export * from './paths.ts';
export * from './rule-declaration.ts';
export * from './item-refs.ts';
export * from './slice-level.ts';
export * from './mission-card.ts';
export * from './paths-issues.ts';
export * from './define-plugin.ts';
export * from './data-model-paths.ts';
export * from './registry.ts';
export * from './streaming.ts';
export * from './created-resources.ts';
export * from './version.ts';
// SDK 6: the target's contract (ADR plugin-sdk-6-declares-resource-types-actions-and-parts).
export {
  ACCOUNT_ROOT_REF,
  childTypesOf,
  DEFAULT_LABEL_NAME_RE,
  NAME_FIELD,
  RESOURCE_TYPE_ID_RE,
  RESOURCE_TYPE_NARRATIVE_MAX_LENGTH,
  resourceTypeIssues,
  resourceTypeOf,
  resourcesWithRoot,
  ROOT_UNKNOWN,
  rootResourceOf,
  rootTypeOf,
  ruleFieldNamesOf,
  type DefaultRule,
  type ResourceType,
  type ResourceTypeFinding,
  type RuleCondition,
} from './resource-types.ts';
export * from './actions.ts';
export * from './parts.ts';
export * from './demo.ts';
export * from './sdk6-declaration.ts';
export * from './port-actions.ts';
export * from './correspondents.ts';
export * from './zone-labels.ts';
export * from './qualifiers.ts';

// Re-exported so a plugin can import its whole vocabulary from one place.
export type {
  DataModel,
  DataModelCardinality,
  DataModelEntity,
  DataModelPlane,
  McpToolContent,
  McpToolDeclaration,
  McpToolResult,
  Resource,
  RiskCatalog,
  RiskEntry,
  RiskId,
  RiskVector,
  Slice,
  SliceAction,
  SliceSegment,
} from '@vaubaan/shared';
export type { ConnectionFailureStage, IdentifierLabel, WildcardToken } from '@vaubaan/shared';
export {
  labelsOfIdentifier,
  matchesLabelPattern,
  NOT_LABELLED,
  matchWildcard,
  wildcardLiteral,
  WILDCARD_ANY,
  WILDCARD_ONE,
  CredentialRefusal,
  isCredentialRefusal,
  isServiceConnectionError,
  isUpstreamAuthError,
  isUpstreamHttpError,
  ServiceConnectionError,
  UpstreamAuthError,
  UpstreamHttpError,
  toolPrefixFor,
  validateDataModel,
} from '@vaubaan/shared';
export { parseSlice, serializeSlice } from '@vaubaan/policy-engine';
