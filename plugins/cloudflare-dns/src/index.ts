/**
 * `@vaubaan/plugin-cloudflare-dns` — Cloudflare DNS zones and records.
 *
 * Spec : docs/spec/vaubaan-gateway.md §5 (plugins) ; docs/spec/gateway-risk-model.md §7.
 * ADR  : docs/decisions/plugin-contract-and-credential-spec.md.
 * Handbook : docs/handbook/services/cloudflare-dns.md ; guide : plugins/cloudflare-dns/README.md.
 *
 * Credential : `api-key` with one secret field, a Cloudflare API token over
 * all zones (`credential.ts`). Discovery yields one resource per zone
 * the token reaches (`ref` = zone id). The YAML catalog is loaded here, once,
 * at import (that is, at gateway boot).
 */

import {
  catalogPathNextTo,
  definePlugin,
  loadActionsYaml,
  loadCatalogFile,
} from '@vaubaan/plugin-sdk';

import { classifyCloudflareDns } from './classify.ts';
import { cloudflareDnsCredential } from './credential.ts';
import { cloudflareDnsDataModel } from './data-model.ts';
import { cloudflareDnsToolActions, partsOfCloudflareDns } from './parts.ts';
import { cloudflareDnsPaths } from './paths.ts';
import { cloudflareDnsResourceTypes } from './resource-types.ts';
import { discoverCloudflareDnsResources, executeCloudflareDns } from './execute.ts';
import { cloudflareDnsExamples } from './examples.ts';
import { CLOUDFLARE_DNS_ICON, CLOUDFLARE_DNS_ICON_COLOR } from './icon.ts';
import { SERVICE_ID } from './identity.ts';
import { cloudflareDnsToolTitles } from './tool-titles.ts';
import { cloudflareDnsTools } from './tools.ts';

// The YAML sits next to this module ; `catalogPathNextTo` keeps the path a
// filesystem path the bundler leaves alone (docs/handbook/plugin-sdk.md).
export const cloudflareDnsCatalog = loadCatalogFile(catalogPathNextTo(import.meta.url));

// SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts).
export const cloudflareDnsActions = loadActionsYaml(
  catalogPathNextTo(import.meta.url, 'actions.yaml'),
  cloudflareDnsResourceTypes,
);

export const cloudflareDnsPlugin = definePlugin({
  id: SERVICE_ID,
  displayName: 'Cloudflare DNS',
  icon: CLOUDFLARE_DNS_ICON,
  iconColor: CLOUDFLARE_DNS_ICON_COLOR,
  version: '6.1.0',
  description:
    'DNS zones and records on Cloudflare : records, BIND import / export, zone settings, ' +
    'DNSSEC and cache purge — one resource per zone.',
  summary:
    'One account is one Cloudflare API token; one resource is one DNS zone (a domain). A mission touches only the zones it was given. DNS has no environment: ordinary records, apex / MX / NS changes, deletions, imports and zone settings are separate permissions instead.',
  manualRevocation:
    'Delete the API token in the Cloudflare dashboard, under My Profile, API Tokens.',
  docsUrl: 'https://github.com/vaubaan/gateway/blob/main/docs/handbook/services/cloudflare-dns.md',
  tools: cloudflareDnsTools,
  toolTitles: cloudflareDnsToolTitles,
  examples: cloudflareDnsExamples,
  dataModel: cloudflareDnsDataModel,
  paths: cloudflareDnsPaths,
  catalog: cloudflareDnsCatalog.catalog,
  credential: cloudflareDnsCredential,
  classify: classifyCloudflareDns,
  resourceTypes: cloudflareDnsResourceTypes,
  actions: cloudflareDnsActions,
  toolActions: cloudflareDnsToolActions,
  parts: partsOfCloudflareDns,
  execute: executeCloudflareDns,
  discoverResources: discoverCloudflareDnsResources,
});

export default cloudflareDnsPlugin;

export { classifyCloudflareDns, cloudflareDnsDataModel, cloudflareDnsPaths, cloudflareDnsTools };
export { cloudflareDnsExamples, EXAMPLE_ZONE } from './examples.ts';
export { ACTION, cloudflareDnsToolActions, partsOfCloudflareDns } from './parts.ts';
export { cloudflareDnsResourceTypes } from './resource-types.ts';
export { ACCOUNT_RESOURCE, zonesOf } from './resources.ts';
export { ACCOUNT_REF, ACCOUNT_TYPE, ZONE_TYPE } from './identity.ts';
export {
  CLOUDFLARE_TOKENS_PAGE,
  CLOUDFLARE_TOKEN_PERMISSIONS,
  cloudflareDnsCredential,
  verifyCloudflareToken,
} from './credential.ts';
export { API_TOKEN_FIELD, CLOUDFLARE_API_BASE, SERVICE_ID, TOOL, TOOL_PREFIX } from './identity.ts';
export {
  MAX_DISCOVERED_ZONES,
  discoverCloudflareDnsResources,
  executeCloudflareDns,
} from './execute.ts';
export {
  CRITICAL_RECORD_TYPES,
  DNS_NAME,
  PATH_IDENT,
  RECORD_TYPE,
  accountIdOf,
  dnsName,
  isCriticalRecord,
  pathIdent,
  recordSensitivity,
  recordType,
  resolveZoneResource,
  ZONE_ID_MISSING,
  zoneNameOf,
  type RecordSensitivity,
} from './resources.ts';
