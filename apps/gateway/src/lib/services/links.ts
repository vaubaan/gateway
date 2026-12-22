/**
 * Where the service reference lives and how other pages point into it
 * (spec §4.2 "Reference"): every action shown in the interface links to its card
 * on its service's page (`#action-<id>`), every resource type to its group
 * (`#type-<id>`). The anchors are those the page writes, from
 * `@vaubaan/plugin-page/anchors`, so a link and its target cannot drift.
 *
 * Pure and browser-safe.
 */
import { actionAnchorOf, typeAnchorOf } from '@vaubaan/plugin-page/anchors';
import { formatRiskId, parseRiskId } from '@vaubaan/shared/risk-id';

export const SERVICES_PATH = '/reference';

/** `/reference/<id>`: the reference of one plugin. */
export function servicePath(serviceId: string): string {
  return `${SERVICES_PATH}/${encodeURIComponent(serviceId)}`;
}

/**
 * The card of an action on its service's page, from its id, qualified or not:
 * `github.read-code` → `/reference/github#action-github.read-code`,
 * `vercel[preview].deploy` → `/reference/vercel#action-vercel.deploy`.
 * `null` when the string is no `<service>.<name>` id; the caller then shows it as text.
 */
export function actionReferencePath(actionId: string): string | null {
  const parsed = parseRiskId(actionId);
  if (!parsed) return null;
  const baseId = formatRiskId({ service: parsed.service, name: parsed.name });
  return `${servicePath(parsed.service)}#${actionAnchorOf(baseId)}`;
}

/** The group of a resource type on its service's page: `/reference/github#type-branch`. */
export function typeReferencePath(serviceId: string, typeId: string): string {
  return `${servicePath(serviceId)}#${typeAnchorOf(typeId)}`;
}
