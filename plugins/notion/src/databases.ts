/**
 * Execution of the database tools of the `notion` service : create a
 * database, change a data source's schema, add a view.
 *
 * Handbook : docs/handbook/services/notion.md.
 *
 * Same order as every tool (`execute.ts`) : the call read by `readCall`,
 * then the walk to the root of the parent page, the data source or the
 * database, and of every data source a relation names, then the request.
 * A schema change is built against the schema Notion answers
 * (`schema.ts`). Notion documents no silent mode on these endpoints : the
 * schema and views of a database notify nobody anyway.
 */

import { ExecutorRefusal, anyJson, isRecord, type ExecuteContext } from '@vaubaan/plugin-sdk';

import type { Ancestry, WalkBudget } from './ancestry.ts';
import { request } from './api.ts';
import type { CallOf } from './classify.ts';
import { notionId } from './ids.ts';
import { given, type Json } from './json.ts';
import {
  OPTION_TYPES,
  existingProperties,
  findProperty,
  mergeOptions,
  type ExistingProperty,
  type SchemaRefs,
} from './schema.ts';

/** Requests one call may spend proving the data sources its relations name. */
export const MAX_RELATION_WALK_REQUESTS = 50;

const richText = (content: string) => [{ type: 'text', text: { content } }];

/** Every data source a schema relates to is under the root, within one budget for the call. */
async function proveRelations(walk: Ancestry, schema: SchemaRefs): Promise<void> {
  const budget: WalkBudget = { left: MAX_RELATION_WALK_REQUESTS };
  for (const { dataSourceId } of schema.relations) {
    await walk.prove('data_source', dataSourceId, undefined, budget);
  }
}

export async function createDatabase(
  ctx: ExecuteContext,
  walk: Ancestry,
  call: CallOf<'createDatabase'>,
) {
  await walk.prove('page', call.parentPageId);
  await proveRelations(walk, call.schema);
  return request(ctx, 'POST', '/databases', anyJson, {
    body: {
      parent: { type: 'page_id', page_id: call.parentPageId },
      title: richText(call.title),
      ...(call.description !== null ? { description: richText(call.description) } : {}),
      ...(call.isInline !== null ? { is_inline: call.isInline } : {}),
      ...given({ icon: call.icon, cover: call.cover }),
      ...(call.properties !== null ? { initial_data_source: { properties: call.properties } } : {}),
    },
  });
}

/**
 * A schema change, built against the schema Notion answers : a property
 * named by name or id is sent under its id ; options given for an existing
 * property are merged with its own ; a removal names an existing property or
 * option ; a change of type and the removal of the title are refused.
 */
export async function updateDataSource(
  ctx: ExecuteContext,
  walk: Ancestry,
  call: CallOf<'updateDataSource'>,
) {
  const source = await walk.fetch('data_source', call.dataSourceId);
  await walk.prove('data_source', call.dataSourceId, source);
  await proveRelations(walk, call.schema);
  const existing = existingProperties(source);
  // Options to remove, per property id : the agent may name a property by its name or its id.
  const removedOptions = new Map<string, readonly string[]>();
  for (const [ref, names] of Object.entries(call.removeOptions)) {
    const property = existingOrRefuse(existing, ref);
    removedOptions.set(property.id, [...(removedOptions.get(property.id) ?? []), ...names]);
  }
  const properties: Record<string, unknown> = {};
  for (const [ref, config] of Object.entries(call.properties)) {
    const property = findProperty(existing, ref);
    if (property === null) {
      if (
        !isRecord(config) ||
        !Object.keys(config).some((k) => k !== 'name' && k !== 'description')
      ) {
        throw new ExecutorRefusal(
          `notion: the data source has no property '${ref}' — give its type to add it`,
        );
      }
      properties[ref] = config;
      continue;
    }
    if (property.id in properties) {
      throw new ExecutorRefusal(`notion: property '${property.name}' is named twice in properties`);
    }
    properties[property.id] = changedProperty(property, config, removedOptions.get(property.id));
  }
  for (const ref of call.removeProperties) {
    const property = existingOrRefuse(existing, ref);
    if (property.type === 'title') {
      throw new ExecutorRefusal(
        `notion: '${property.name}' is the title property, which a database keeps`,
      );
    }
    if (property.id in properties || removedOptions.has(property.id)) {
      throw new ExecutorRefusal(
        `notion: property '${property.name}' is removed and changed in one call`,
      );
    }
    properties[property.id] = null;
  }
  for (const property of existing) {
    const names = removedOptions.get(property.id);
    if (names && !(property.id in properties)) {
      properties[property.id] = changedProperty(property, {}, names);
    }
  }
  return request(ctx, 'PATCH', `/data_sources/${call.dataSourceId}`, anyJson, {
    body: {
      ...(call.title !== null ? { title: richText(call.title) } : {}),
      ...given({ icon: call.icon }),
      ...(Object.keys(properties).length > 0 ? { properties } : {}),
    },
  });
}

function existingOrRefuse(existing: readonly ExistingProperty[], ref: string): ExistingProperty {
  const property = findProperty(existing, ref);
  if (!property) throw new ExecutorRefusal(`notion: the data source has no property '${ref}'`);
  return property;
}

/** The configuration sent for an existing property : same type, options merged. */
function changedProperty(
  property: ExistingProperty,
  config: unknown,
  removed: readonly string[] | undefined,
): Json {
  const change: Json = isRecord(config) ? config : {};
  const typeKey = Object.keys(change).find(
    (k) => k !== 'name' && k !== 'description' && k !== 'type',
  );
  if (typeKey !== undefined && typeKey !== property.type) {
    throw new ExecutorRefusal(
      `notion: '${property.name}' is a '${property.type}' property — a type is not changed here: remove it with remove_properties and add a new one`,
    );
  }
  for (const name of removed ?? []) {
    if (!property.options.some((o) => o.name === name || o.id === name)) {
      throw new ExecutorRefusal(`notion: '${property.name}' has no option '${name}'`);
    }
  }
  if (!OPTION_TYPES.has(property.type)) {
    if (removed && removed.length > 0) {
      throw new ExecutorRefusal(
        `notion: '${property.name}' is a '${property.type}' property, without options`,
      );
    }
    return change;
  }
  const body = change[property.type];
  const given = isRecord(body) && Array.isArray(body.options) ? body.options.filter(isRecord) : [];
  if (given.length === 0 && !removed?.length) return change;
  const rest = Object.fromEntries(Object.entries(change).filter(([key]) => key !== 'type'));
  return {
    ...rest,
    [property.type]: { options: mergeOptions(property.options, given, removed ?? []) },
  };
}

export async function createView(ctx: ExecuteContext, walk: Ancestry, call: CallOf<'createView'>) {
  const database = await walk.fetch('database', call.databaseId);
  await walk.prove('database', call.databaseId, database);
  const source = await walk.fetch('data_source', call.dataSourceId);
  await walk.prove('data_source', call.dataSourceId, source);
  const parent = isRecord(source.parent) ? source.parent : {};
  if (parent.type !== 'database_id' || notionId(parent.database_id) !== call.databaseId) {
    throw new ExecutorRefusal(
      `notion: data source '${call.dataSourceId}' is not a data source of the database '${call.databaseId}'`,
    );
  }
  return request(ctx, 'POST', '/views', anyJson, {
    body: {
      database_id: call.databaseId,
      data_source_id: call.dataSourceId,
      name: call.name,
      type: call.type,
      ...given({ filter: call.filter, sorts: call.sorts, configuration: call.configuration }),
    },
  });
}
