/**
 * How the template plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts). Copy it: a real plugin keeps the
 * shape and puts its own service's words in.
 *
 * Spec : docs/spec/gateway-risk-model.md §3 (parts), §7 (splitting a call).
 *
 * Pure: no IO, no credential, nothing of labels or missions. Each call is one part on the
 * workspace it acts in, its action named by what it does to the widgets there:
 *
 *   template__list_widgets, template__get_widget   template.read-widgets
 *   template__update_widget                        template.widget-write
 *   template__delete_widget                        template.widget-delete
 *
 * A delete is its own action, never a write as well: a label may allow one without the
 * other. A call the plugin cannot read is declined with its reason, never split broadly.
 */

import { pathIdent, type PartsOutcome, type Resource } from '@vaubaan/plugin-sdk';

import { MALFORMED_WIDGET_ID, resolveWorkspace } from './classify.ts';
import { SERVICE_ID, TOOL } from './identity.ts';

export const ACCOUNT_TYPE = 'account';
export const WORKSPACE_TYPE = 'workspace';

export const ACTION = {
  read: `${SERVICE_ID}.read-widgets`,
  write: `${SERVICE_ID}.widget-write`,
  delete: `${SERVICE_ID}.widget-delete`,
} as const;

const ACTION_OF_TOOL: Readonly<Record<string, string>> = {
  [TOOL.listWidgets]: ACTION.read,
  [TOOL.getWidget]: ACTION.read,
  [TOOL.updateWidget]: ACTION.write,
  [TOOL.deleteWidget]: ACTION.delete,
};

export function partsOfTemplate(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  const action = ACTION_OF_TOOL[tool];
  if (action === undefined) return { declined: `unknown tool '${tool}'` };
  const workspace = resolveWorkspace(args, resources);
  if ('denied' in workspace) return { declined: workspace.denied };
  if (tool !== TOOL.listWidgets && !pathIdent(args.widget_id)) {
    return { declined: MALFORMED_WIDGET_ID };
  }
  return { parts: [{ type: WORKSPACE_TYPE, resource: workspace.ref, action }] };
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const templateToolActions: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  Object.entries(ACTION_OF_TOOL).map(([tool, action]) => [tool, [action]]),
);
