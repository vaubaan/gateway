/**
 * `@vaubaan/plugin-notion` — Notion, through Notion's MCP server, as the
 * person who signs in.
 *
 * Spec     : docs/spec/vaubaan-gateway.md §5 (plugins) ; docs/spec/gateway-risk-model.md §7.3.
 * ADR      : docs/decisions/notion-resource-is-a-teamspace-filtered-not-proven.md ;
 *            docs/decisions/rewrap-official-mcps.md.
 * Handbook : docs/handbook/services/notion.md ; guide : plugins/notion/README.md.
 *
 * Credential : `oauth2` against Notion's MCP authorization server, with a
 * client the gateway registers itself. Discovery yields one resource per
 * teamspace the person joined, and `private`. The YAML catalog is loaded
 * here, once, at import.
 */

import { catalogPathNextTo, definePlugin, loadCatalogFile } from '@vaubaan/plugin-sdk';

import { classifyNotion } from './classify.ts';
import { notionCredential } from './credential.ts';
import { notionDataModel } from './data-model.ts';
import { discoverNotionResources } from './discovery.ts';
import { executeNotion } from './execute.ts';
import { notionExamples } from './examples.ts';
import { NOTION_ICON, NOTION_ICON_COLOR } from './icon.ts';
import { EXCLUDED_TOOLS, SERVICE_ID } from './identity.ts';
import { notionToolTitles, notionTools } from './tools.ts';

// A filesystem path next to this module (docs/handbook/plugin-sdk.md).
export const notionCatalog = loadCatalogFile(catalogPathNextTo(import.meta.url));

export const notionPlugin = definePlugin({
  id: SERVICE_ID,
  displayName: 'Notion',
  icon: NOTION_ICON,
  iconColor: NOTION_ICON_COLOR,
  // A teamspace, or the person's Private space : the `space` entity.
  resourceNoun: { one: 'teamspace or private space', other: 'teamspaces and private space' },
  // Always equal to `version` in this plugin's package.json (a test checks it).
  version: '0.3.0',
  description:
    "Notion through Notion's own MCP server, as the person who signs in: search, read and edit pages, databases and comments — one resource per teamspace, and one for the private pages.",
  summary:
    "One account is one Notion workspace, as the person who signs in: every edit and comment carries their name, and a mention may notify. One resource is a teamspace they joined (Notion lists the first ten), or Private. Where a page is comes from Notion's search before each call: a filter, not a proof — a page just moved out can still be reached for a while, and a page Notion does not place is refused. Moving, trashing and changing a database's columns are permissions of their own. Sign in again every 180 days.",
  manualRevocation:
    "In Notion, open the Settings menu, Connections, and remove 'Vaubaan Gateway'; its tokens stop working.",
  docsUrl: 'https://github.com/vaubaan/gateway/blob/main/docs/handbook/services/notion.md',
  tools: notionTools,
  toolTitles: notionToolTitles,
  excludedTools: EXCLUDED_TOOLS,
  examples: notionExamples,
  dataModel: notionDataModel,
  catalog: notionCatalog.catalog,
  credential: notionCredential,
  classify: classifyNotion,
  // No environment : no `envOf` hook, no env-scoped risk.
  execute: executeNotion,
  discoverResources: discoverNotionResources,
});

// The gateway registers a plugin through its default export.
export default notionPlugin;

export { classifyNotion, discoverNotionResources, executeNotion, notionDataModel, notionTools };
export { REQUIRED_SCOPES, notionCredential } from './credential.ts';
export { PRIVATE_NAME, PRIVATE_RESOURCE, joinedTeamspaces } from './discovery.ts';
export { notionId } from './ids.ts';
export {
  EXCLUDED_TOOLS,
  LEFT_OUT_UPSTREAM_TOOLS,
  NOTION_MCP_SERVER,
  NOTION_MCP_URL,
  NOTION_OAUTH,
  PRIVATE_REF,
  SERVICE_ID,
  SPACE_ARGUMENT,
  TOOL,
  UPSTREAM_TOOL,
} from './identity.ts';
export { idOfUrl, placeIn, readFetched } from './place.ts';
