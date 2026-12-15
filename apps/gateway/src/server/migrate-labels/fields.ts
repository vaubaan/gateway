/**
 * The rule fields of the labels migration: which field a plugin's discovery label becomes a
 * rule on, and what the gateway can read of a resource for a field (handbook
 * labels-migration, "Fields"). Pure.
 *
 * The gateway reads a resource's fields with `fieldsOfResource`
 * (`server/accounts/label-placement.ts`): its name, its identifier, the level discovery listed
 * it at, and the fields its plugin declares (`paths.ruleFields`), a service label among them.
 * A rule on any other field matches nothing. The command loads no plugin and is frozen once
 * the release carrying it ships: the plugins' declarations it needs are a table here.
 */
import { resourceFields, type FieldReader } from '../../lib/labels/sorting.ts';

import type { OldLabel, OldResource } from './types.ts';

/** The built-in field reading the level discovery listed a resource at (SDK 4.0). */
export const LEVEL_FIELD = 'level';

/** A plugin's rule field read from the service label discovery gives at one level. */
export interface DiscoveryField {
  /** The field's name in the plugin's `ruleFields`. */
  readonly field: string;
  /** Its `from.serviceLabelLevel`: a discovery label at another level is not read. */
  readonly level: string;
  /** Its `from.otherwise`: a resource discovery gave no such label. */
  readonly otherwise: string | null;
}

/**
 * Every plugin that ever shipped a service label read at discovery (audit 2026-12-14: the
 * plugins of this repository and their history since SDK 3.0, the catalog, whose every entry
 * builds from this repository): Supabase's `preview` (level `project`), Stripe's `test` and
 * `live` (level `mode`). Vercel's environments are read on the path: qualifiers, not rules.
 */
export const DISCOVERY_FIELDS: Readonly<Record<string, DiscoveryField>> = {
  supabase: { field: 'type', level: 'project', otherwise: 'main' },
  stripe: { field: 'mode', level: 'mode', otherwise: null },
};

/** The old labels a plugin's discovery gave, by name. */
export function discoveryLabelsOf(labels: readonly OldLabel[]): OldLabel[] {
  return labels
    .filter((l) => l.kind === 'service' && l.readFrom === 'discovery')
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The field a discovery label becomes a rule on; `null` when the table does not name its
 * service at its level: the gateway could not read it, and the label lists its resources by
 * identifier instead.
 */
export function discoveryFieldOf(service: string, label: Pick<OldLabel, 'level'>): string | null {
  const declared = DISCOVERY_FIELDS[service];
  return declared !== undefined && declared.level === label.level ? declared.field : null;
}

/**
 * What the gateway will read of a resource, built from what it can read without the plugin:
 * name, identifier, level, and the field the table declares for the service (the first
 * discovery label the resource carries, as `serviceLabelOfItem`, when at the declared level;
 * else the declared default). Any other field reads nothing, as at the gateway.
 *
 * The check reads with this, never with the plan's own idea of a resource's fields: when it
 * read the values the plan gave each field (a discovery label's name under its level), a rule
 * on a level name (`space staging`) placed the resource in the check and in no label at the
 * gateway, and the mission was refused `resource-not-in-mission` though the check had passed.
 */
export function gatewayFields(
  service: string,
  labels: readonly OldLabel[],
): (resource: OldResource) => FieldReader {
  const declared = DISCOVERY_FIELDS[service];
  const discovery = labels.filter((l) => l.kind === 'service' && l.readFrom === 'discovery');
  return (resource) =>
    resourceFields(resource, (field) => {
      if (field === LEVEL_FIELD) return resource.level;
      if (declared === undefined || field !== declared.field) return null;
      const given = discovery.find((l) => l.itemIds.includes(resource.id));
      return given !== undefined && given.level === declared.level
        ? given.name
        : declared.otherwise;
    });
}
