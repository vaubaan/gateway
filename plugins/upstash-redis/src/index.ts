/**
 * `@vaubaan/plugin-upstash-redis` — the Upstash Redis plugin.
 *
 * Spec     : docs/spec/vaubaan-gateway.md §5 (plugins) ; docs/spec/gateway-risk-model.md §7.
 * ADR      : docs/decisions/plugin-contract-and-credential-spec.md.
 * Handbook : docs/handbook/services/upstash-redis.md ; guide : plugins/README.md.
 *
 * The plugin imports `@vaubaan/plugin-sdk` only. `definePlugin` validates the
 * definition at import time ; the YAML actions are loaded here, once, when the
 * module is first imported (that is, at gateway boot).
 */

import { catalogPathNextTo, definePlugin, loadActionsYaml } from '@vaubaan/plugin-sdk';

import {
  classifyRedisCommands,
  KNOWN_ADMIN,
  KNOWN_ARBITRARY,
  KNOWN_DELETES,
  KNOWN_DESTRUCTIVE,
  KNOWN_READS,
  KNOWN_WRITES,
  redisCommandClass,
  redisCommandOf,
  resolveDatabase,
  TRANSACTION_CONTROL,
  type RedisCommandClass,
} from './call.ts';
import {
  basicAuthHeader,
  upstashAuth,
  upstashRedisCredential,
  UPSTASH_API_KEYS_URL,
  UPSTASH_EMAIL_PATTERN,
  UPSTASH_MANAGEMENT_API,
  verifyUpstashKey,
  type UpstashAuth,
} from './credential.ts';
import { createdUpstashRedisResources } from './created.ts';
import { upstashRedisToolActions, partsOfUpstashRedis } from './parts.ts';
import { upstashRedisResourceTypes } from './resource-types.ts';
import {
  buildCommand,
  discoverUpstashRedisResources,
  executeUpstashRedis,
  LIST_DATABASES_NOTE,
  MAX_DISCOVERED_DATABASES,
  missionDatabases,
  redactDatabases,
  REDACTED_DATABASE_FIELDS,
  UPSTASH_REST_HOST_SUFFIX,
} from './execute.ts';
import { UPSTASH_REDIS_ICON, UPSTASH_REDIS_ICON_COLOR } from './icon.ts';
import { SERVICE_ID, TOOL } from './identity.ts';
import { upstashRedisToolTitles } from './tool-titles.ts';
import { upstashRedisTools } from './tools.ts';
import { upstashRedisExamples } from './examples.ts';

// SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts): the actions sit next to
// this module ; `catalogPathNextTo` keeps the path a filesystem path the bundler leaves alone
// (docs/handbook/plugin-sdk.md).
export const upstashRedisActions = loadActionsYaml(
  catalogPathNextTo(import.meta.url, 'actions.yaml'),
  upstashRedisResourceTypes,
);

export const upstashRedisPlugin = definePlugin({
  id: SERVICE_ID,
  displayName: 'Upstash Redis',
  icon: UPSTASH_REDIS_ICON,
  iconColor: UPSTASH_REDIS_ICON_COLOR,
  version: '6.1.0',
  description:
    'Serverless Redis plane — databases through the Management API, key-value data through each database REST endpoint.',
  summary:
    'One account is one Upstash account (email and management API key); one resource is one Redis database. Its owner labels the databases, and a mission holds labels or databases by name, each with its own permissions; key reads and writes, deletions, FLUSH, arbitrary commands and database management are separate permissions.',
  manualRevocation:
    'Delete the management API key in the Upstash console, under Account, Management API.',
  docsUrl: 'https://github.com/vaubaan/gateway/blob/main/docs/handbook/services/upstash-redis.md',
  tools: upstashRedisTools,
  toolTitles: upstashRedisToolTitles,
  examples: upstashRedisExamples,
  // A database is what an Upstash account lists : a created one is
  // discovered at once (ADR created-resources-join-the-mission).
  creatingTools: [TOOL.createDatabase],
  // Read from the call's answer: the mission that created it reaches it at once
  // (ADR created-resources-join-the-mission).
  createdResources: createdUpstashRedisResources,
  credential: upstashRedisCredential,
  resourceTypes: upstashRedisResourceTypes,
  actions: upstashRedisActions,
  toolActions: upstashRedisToolActions,
  parts: partsOfUpstashRedis,
  execute: executeUpstashRedis,
  discoverResources: discoverUpstashRedisResources,
});

export default upstashRedisPlugin;

export {
  UPSTASH_REST_HOST_SUFFIX,
  basicAuthHeader,
  buildCommand,
  classifyRedisCommands,
  discoverUpstashRedisResources,
  executeUpstashRedis,
  redactDatabases,
  redisCommandClass,
  redisCommandOf,
  resolveDatabase,
  upstashAuth,
  upstashRedisCredential,
  upstashRedisTools,
  KNOWN_ADMIN,
  KNOWN_ARBITRARY,
  KNOWN_DELETES,
  KNOWN_DESTRUCTIVE,
  KNOWN_READS,
  KNOWN_WRITES,
  TRANSACTION_CONTROL,
  type RedisCommandClass,
  LIST_DATABASES_NOTE,
  MAX_DISCOVERED_DATABASES,
  missionDatabases,
  REDACTED_DATABASE_FIELDS,
  UPSTASH_API_KEYS_URL,
  UPSTASH_EMAIL_PATTERN,
  UPSTASH_MANAGEMENT_API,
  verifyUpstashKey,
  type UpstashAuth,
};
export { EXAMPLE_DATABASE, upstashRedisExamples } from './examples.ts';
export { ACTION, partsOfUpstashRedis, upstashRedisToolActions } from './parts.ts';
export { upstashRedisResourceTypes } from './resource-types.ts';
