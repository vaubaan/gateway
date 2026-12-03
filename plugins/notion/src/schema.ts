/**
 * Checks of a database schema an agent writes : the property configurations
 * of `TOOL.createDatabase` and `TOOL.updateDataSource`, and the option merge
 * `execute` makes against the schema Notion answers.
 *
 * Handbook : docs/handbook/services/notion.md ; Notion's data source
 *            properties reference.
 *
 *   - a configuration is `{ type?, [type]: {...}, name?, description? }`,
 *     one known property type, nothing else ;
 *   - a relation names its target by `data_source_id` (never a
 *     `database_id`), one-way or two-way ; the targets are collected so that
 *     `classify` prices a two-way one as a schema change of the target and
 *     `execute` walks each to the call's root ;
 *   - options are `{ name | id, color?, description? }` (and `group` for a
 *     status), at most 100.
 *
 * Pure : a value in, a refusal sentence or the facts the callers need out.
 */

import { isRecord } from '@vaubaan/plugin-sdk';

import { checkJson } from './content.ts';
import { MAX_TEXT_LENGTH, malformedId, notionId } from './ids.ts';
import { TOOL } from './identity.ts';
import type { Json } from './json.ts';

/** Property types a configuration may name (data source properties reference, 2026-03-11). */
export const PROPERTY_TYPES: ReadonlySet<string> = new Set([
  'title',
  'rich_text',
  'number',
  'select',
  'multi_select',
  'status',
  'date',
  'people',
  'files',
  'checkbox',
  'url',
  'email',
  'phone_number',
  'formula',
  'relation',
  'rollup',
  'created_time',
  'created_by',
  'last_edited_time',
  'last_edited_by',
  'unique_id',
]);

/** Property types whose configuration is a list of options. */
export const OPTION_TYPES: ReadonlySet<string> = new Set(['select', 'multi_select', 'status']);

/** Longest property description Notion accepts. */
export const MAX_DESCRIPTION_LENGTH = 280;
/** Most options one select, multi-select or status holds. */
export const MAX_OPTIONS = 100;

/** A relation a schema writes : its target data source, and whether Notion adds a property there. */
export interface RelationTarget {
  readonly dataSourceId: string;
  readonly twoWay: boolean;
}

/** The relations of a schema, targets without repeats (a two-way one wins). */
export interface SchemaRefs {
  readonly relations: RelationTarget[];
}

export function noSchemaRefs(): SchemaRefs {
  return { relations: [] };
}

function relate(refs: SchemaRefs, target: RelationTarget): void {
  const index = refs.relations.findIndex((r) => r.dataSourceId === target.dataSourceId);
  if (index === -1) refs.relations.push(target);
  else if (target.twoWay) refs.relations[index] = target;
}

/** The type key of a configuration : the one known property type among its keys, or the refusal. */
function typeKeyOf(config: Json, path: string): string | null | { refused: string } {
  const keys = Object.keys(config).filter((k) => PROPERTY_TYPES.has(k));
  if (keys.length > 1) return { refused: `${path}: one property type per property` };
  const key = keys[0] ?? null;
  if (config.type !== undefined && config.type !== key) {
    return {
      refused: `${path}.type: give the '${String(config.type)}' object beside it, e.g. { type: "select", select: { options: [...] } }`,
    };
  }
  return key;
}

/**
 * One property configuration. `create` : a type is required (a new
 * property) ; otherwise a configuration may only rename or describe an
 * existing property.
 */
export function checkPropertyConfig(
  value: unknown,
  path: string,
  refs: SchemaRefs,
  mode: 'create' | 'update',
): string | null {
  if (!isRecord(value)) return `${path}: expected a property configuration object`;
  const limits = checkJson(value, path);
  if (limits) return limits;
  const type = typeKeyOf(value, path);
  if (type !== null && typeof type === 'object') return type.refused;
  for (const key of Object.keys(value)) {
    if (key !== 'type' && key !== 'name' && key !== 'description' && key !== type) {
      return PROPERTY_TYPES.has(key) ||
        key === 'button' ||
        key === 'verification' ||
        key === 'place'
        ? `${path}.${key}: not a property type this plugin writes`
        : `${path}.${key}: not part of a property configuration`;
    }
  }
  if (type === null && mode === 'create') {
    return `${path}: give its type, e.g. { rich_text: {} } or { select: { options: [...] } }`;
  }
  if (type === null && value.name === undefined && value.description === undefined) {
    return `${path}: give a type, a new name or a description`;
  }
  if (value.name !== undefined && (typeof value.name !== 'string' || value.name.trim() === '')) {
    return `${path}.name: expected a non-empty string`;
  }
  const description = value.description;
  if (
    description !== undefined &&
    (typeof description !== 'string' ||
      description.length === 0 ||
      description.length > MAX_DESCRIPTION_LENGTH)
  ) {
    return `${path}.description: a string of 1 to ${MAX_DESCRIPTION_LENGTH} characters (Notion's limit)`;
  }
  if (type === null) return null;
  const body = value[type];
  if (!isRecord(body)) return `${path}.${type}: expected an object`;
  if (OPTION_TYPES.has(type)) return checkOptionsBody(body, `${path}.${type}`, type);
  if (type === 'relation') return checkRelation(body, `${path}.relation`, refs);
  return null;
}

function checkOptionsBody(body: Json, path: string, type: string): string | null {
  for (const key of Object.keys(body)) {
    if (key !== 'options') return `${path}.${key}: not part of a '${type}' configuration`;
  }
  if (body.options === undefined) return null;
  return checkOptions(body.options, `${path}.options`, type);
}

/** A list of options : `{ name | id, color?, description? }`, `group` for a status. */
export function checkOptions(value: unknown, path: string, type: string): string | null {
  if (!Array.isArray(value)) return `${path}: expected an array of options`;
  if (value.length > MAX_OPTIONS)
    return `${path}: more than ${MAX_OPTIONS} options (Notion's limit)`;
  for (const [i, option] of value.entries()) {
    const where = `${path}[${i}]`;
    if (!isRecord(option)) return `${where}: expected an option object`;
    for (const key of Object.keys(option)) {
      const allowed =
        key === 'name' ||
        key === 'id' ||
        key === 'color' ||
        key === 'description' ||
        (key === 'group' && type === 'status');
      if (!allowed) return `${where}.${key}: not part of a '${type}' option`;
    }
    if (typeof option.name !== 'string' && typeof option.id !== 'string') {
      return `${where}: give its name`;
    }
    if (option.name !== undefined && (typeof option.name !== 'string' || option.name === '')) {
      return `${where}.name: expected a non-empty string`;
    }
  }
  return null;
}

/** A relation : `{ data_source_id, type, single_property | dual_property }`. */
function checkRelation(body: Json, path: string, refs: SchemaRefs): string | null {
  if ('database_id' in body) {
    return `${path}.database_id: name the related database by its data_source_id (${TOOL.getDatabase} lists them)`;
  }
  const dataSourceId = notionId(body.data_source_id);
  if (!dataSourceId) return malformedId(`${path}.data_source_id`, body.data_source_id);
  const kind = body.type ?? 'single_property';
  if (kind !== 'single_property' && kind !== 'dual_property') {
    return `${path}.type: 'single_property' (one-way) or 'dual_property' (two-way)`;
  }
  for (const key of Object.keys(body)) {
    if (key !== 'data_source_id' && key !== 'type' && key !== kind) {
      return `${path}.${key}: not part of a '${kind}' relation`;
    }
  }
  const settings = body[kind] ?? {};
  if (!isRecord(settings)) return `${path}.${kind}: expected an object`;
  for (const key of Object.keys(settings)) {
    const allowed =
      kind === 'dual_property' && (key === 'synced_property_name' || key === 'synced_property_id');
    if (!allowed) return `${path}.${kind}.${key}: not part of a '${kind}' relation`;
  }
  relate(refs, { dataSourceId, twoWay: kind === 'dual_property' });
  return null;
}

/** The properties of a new database : a configuration each, at most one title. */
export function checkNewSchema(value: unknown, refs: SchemaRefs): string | null {
  if (!isRecord(value)) return 'properties: expected an object keyed by property name';
  let titles = 0;
  for (const [name, config] of Object.entries(value)) {
    const path = `properties.${JSON.stringify(name)}`;
    if (name.trim() === '' || name.length > MAX_TEXT_LENGTH) {
      return `${path}: a property name is a non-empty string`;
    }
    const issue = checkPropertyConfig(config, path, refs, 'create');
    if (issue) return issue;
    if (isRecord(config) && 'title' in config) titles += 1;
  }
  return titles > 1 ? 'properties: a database has one title property' : null;
}

/** A list of property or option names : non-empty strings, at most 100, no repeats. */
export function checkNames(value: unknown, path: string): string | null {
  if (!Array.isArray(value) || value.length === 0)
    return `${path}: expected a non-empty array of names`;
  if (value.length > MAX_OPTIONS) return `${path}: more than ${MAX_OPTIONS} names`;
  const seen = new Set<string>();
  for (const [i, name] of value.entries()) {
    if (typeof name !== 'string' || name === '' || name.length > MAX_TEXT_LENGTH) {
      return `${path}[${i}]: expected a non-empty string`;
    }
    if (seen.has(name)) return `${path}[${i}]: '${name}' given twice`;
    seen.add(name);
  }
  return null;
}

// ─── The merge `execute` makes against the schema Notion answers ─────────────

/** One property of a data source, as Notion answers it. */
export interface ExistingProperty {
  readonly key: string;
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly options: readonly Json[];
}

/** The properties of a data source answer, keyed by name ; an unreadable entry is skipped. */
export function existingProperties(source: Json): ExistingProperty[] {
  const properties = isRecord(source.properties) ? source.properties : {};
  const out: ExistingProperty[] = [];
  for (const [key, property] of Object.entries(properties)) {
    if (!isRecord(property) || typeof property.type !== 'string') continue;
    const body = property[property.type];
    const options = isRecord(body) && Array.isArray(body.options) ? body.options : [];
    out.push({
      key,
      id: typeof property.id === 'string' ? property.id : key,
      name: typeof property.name === 'string' ? property.name : key,
      type: property.type,
      options: options.filter(isRecord),
    });
  }
  return out;
}

/** The property a call names, by its name or its id. */
export function findProperty(
  properties: readonly ExistingProperty[],
  ref: string,
): ExistingProperty | null {
  return properties.find((p) => p.name === ref || p.key === ref || p.id === ref) ?? null;
}

const sameOption = (a: Json, b: Json) =>
  (typeof a.id === 'string' && a.id === b.id) || (typeof a.name === 'string' && a.name === b.name);

/**
 * The options sent for an existing property : the ones it has, less the
 * removed ones, each given one replacing the existing one it names (by id or
 * name) or added after them. An option left out is never removed by
 * omission : removing is `remove_options`, priced on its own.
 */
export function mergeOptions(
  existing: readonly Json[],
  given: readonly Json[],
  removed: readonly string[],
): Json[] {
  const kept = existing
    .filter((o) => !removed.includes(String(o.name)) && !removed.includes(String(o.id)))
    .map((o) => {
      const update = given.find((g) => sameOption(g, o));
      return update ? { ...o, ...update } : o;
    });
  const added = given.filter((g) => !existing.some((o) => sameOption(g, o)));
  return [...kept, ...added];
}
