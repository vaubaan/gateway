/**
 * `ServicePlugin.actions` — what a call can do, one declaration per action (SDK 6.0).
 *
 * Spec : docs/spec/gateway-risk-model.md §4 (an action, the five facts, no catch-all, no
 *        qualification, versioning, default limits), §4bis (rate ceilings).
 * ADR  : docs/decisions/plugin-sdk-6-declares-resource-types-actions-and-parts.md.
 *
 * Written in `src/actions.yaml` and loaded with `loadActionsYaml`. Each action sits on exactly
 * one resource type; its facts sort it into a row, which a template writes rights from and
 * the default limit's headroom follows, and no decision on a call reads them. No fallback,
 * no qualifier, no group: an act the plugin cannot name is refused by the plugin.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { CORE_SCHEMA, YAMLException, load } from 'js-yaml';

import { isList, isRecord } from './guards.ts';
import { resourceTypeOf, type ResourceType } from './resource-types.ts';

/** The five facts, each a closed scale from mildest to hardest (risk model §4.2). */
export const FACT_SCALES = {
  reversibility: ['reversible', 'costly', 'irreversible'],
  blast: ['single', 'env', 'account', 'bulk'],
  data: ['metadata', 'data', 'secret', 'pii'],
  cost: ['free', 'moderate', 'unbounded'],
  visibility: ['internal', 'team', 'public'],
} as const;

export type Facts = {
  readonly [K in keyof typeof FACT_SCALES]: (typeof FACT_SCALES)[K][number];
};

/** `<service>.<name>`: the service id, a dot, a kebab-case name. */
export const ACTION_ID_RE = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;

/** Bounds of a period, in seconds: a minute to a year. */
export const LIMIT_PERIOD_MIN_SECONDS = 60;
export const LIMIT_PERIOD_MAX_SECONDS = 366 * 24 * 3600;

/** The calls per period a template starts from, for a daily period (risk model §4.6). */
export interface DefaultLimit {
  readonly limit: number;
  readonly periodSeconds: number;
}

/**
 * How fast any account may call this action, whatever the mission: the plugin protects the
 * service's API. No user sets or raises it; a call over it is answered `rate-limited`
 * (risk model §4bis).
 */
export interface RateCeiling {
  readonly calls: number;
  readonly windowSeconds: number;
}

/** One action of the plugin. */
export interface ActionDeclaration {
  /** `<service>.<name>`, never renamed nor removed once published (risk model §4.5). */
  readonly id: string;
  /** The one resource type it acts on. */
  readonly type: string;
  /** Shown to a person: a verb and its object (`Merge into a branch`). */
  readonly label: string;
  /** At most two sentences: what makes it matter. */
  readonly reason: string;
  readonly facts: Facts;
  readonly defaultLimit: DefaultLimit;
  readonly rateCeiling?: RateCeiling;
  /** Still splits, so labels allowing it keep working; a template skips it. */
  readonly deprecated?: boolean;
  /** When `deprecated`, the action that takes its place (informational). */
  readonly replacedBy?: string;
  /**
   * Every template writes it asked, at the Careful limit, whatever its row (risk model §4.6):
   * an act a person answers for each time (GitHub's write on a protected branch).
   */
  readonly alwaysAsks?: boolean;
}

/** The action of an id. Pure. */
export function actionOf(
  actions: readonly ActionDeclaration[],
  id: string,
): ActionDeclaration | undefined {
  return actions.find((action) => action.id === id);
}

/** The actions on a type, in declaration order. Pure. */
export function actionsOnType(
  actions: readonly ActionDeclaration[],
  type: string,
): ActionDeclaration[] {
  return actions.filter((action) => action.type === type);
}

function positiveWhole(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/**
 * Every finding of a list of actions against the plugin's id and tree, each with its
 * location (risk model §15): an id not `<service>.<name>` of this service or duplicated, a
 * type the tree does not have, a fact missing or off its scale, an unknown axis, a default
 * limit or a rate ceiling that is not positive whole numbers, a `replacedBy` that names no
 * action or sits on another type. Empty: the actions load. Pure.
 */
export function actionIssues(
  actions: unknown,
  service: string,
  types: readonly ResourceType[],
): string[] {
  if (!isList(actions) || actions.length === 0) return ['actions: at least one action'];
  const issues: string[] = [];
  const seen = new Set<string>();
  actions.forEach((action, i) => {
    const at = `actions[${i}]`;
    if (!isRecord(action)) {
      issues.push(`${at}: an action is an object`);
      return;
    }
    const where = typeof action.id === 'string' ? `${at} (${action.id})` : at;
    if (typeof action.id !== 'string' || !ACTION_ID_RE.test(action.id)) {
      issues.push(`${where}.id: '<service>.<name>', lowercase, no wildcard`);
    } else {
      if (!action.id.startsWith(`${service}.`)) {
        issues.push(`${where}.id: starts with '${service}.'`);
      }
      if (seen.has(action.id)) issues.push(`${where}.id: declared twice`);
      seen.add(action.id);
    }
    if (typeof action.type !== 'string' || !resourceTypeOf(types, action.type)) {
      issues.push(`${where}.type: '${String(action.type)}' is no resource type of the plugin`);
    }
    for (const key of ['label', 'reason'] as const) {
      const text = action[key];
      if (typeof text !== 'string' || text.trim() === '') {
        issues.push(`${where}.${key}: required`);
      }
    }
    if (!isRecord(action.facts)) issues.push(`${where}.facts: the five facts`);
    else {
      for (const [axis, scale] of Object.entries(FACT_SCALES)) {
        const value = action.facts[axis];
        if (typeof value !== 'string' || !(scale as readonly string[]).includes(value)) {
          issues.push(`${where}.facts.${axis}: one of ${scale.join(', ')}`);
        }
      }
      for (const axis of Object.keys(action.facts)) {
        if (!(axis in FACT_SCALES)) issues.push(`${where}.facts.${axis}: no such fact`);
      }
    }
    const limit = action.defaultLimit;
    if (
      !isRecord(limit) ||
      !positiveWhole(limit.limit) ||
      !positiveWhole(limit.periodSeconds) ||
      limit.periodSeconds < LIMIT_PERIOD_MIN_SECONDS ||
      limit.periodSeconds > LIMIT_PERIOD_MAX_SECONDS
    ) {
      issues.push(`${where}.defaultLimit: a positive limit and a period of a minute to a year`);
    }
    if (action.rateCeiling !== undefined) {
      const ceiling = action.rateCeiling;
      if (
        !isRecord(ceiling) ||
        !positiveWhole(ceiling.calls) ||
        !positiveWhole(ceiling.windowSeconds)
      ) {
        issues.push(`${where}.rateCeiling: positive whole calls and windowSeconds`);
      }
    }
    if (action.deprecated !== undefined && typeof action.deprecated !== 'boolean') {
      issues.push(`${where}.deprecated: a boolean`);
    }
    if (action.alwaysAsks !== undefined && typeof action.alwaysAsks !== 'boolean') {
      issues.push(`${where}.alwaysAsks: a boolean`);
    }
    if (action.replacedBy !== undefined && action.deprecated !== true) {
      issues.push(`${where}.replacedBy: only on a deprecated action`);
    }
  });
  actions.forEach((action, i) => {
    if (!isRecord(action) || action.replacedBy === undefined) return;
    const target = actions.find((other) => isRecord(other) && other.id === action.replacedBy);
    if (!isRecord(target)) {
      issues.push(`actions[${i}].replacedBy: '${String(action.replacedBy)}' is no action`);
    } else if (target.type !== action.type) {
      issues.push(`actions[${i}].replacedBy: an action of the same type`);
    }
  });
  return issues;
}

// ─────────────────────────────────────────────────────────────────────────────
// actions.yaml
// ─────────────────────────────────────────────────────────────────────────────

const ACTION_KEYS = new Set([
  'id',
  'type',
  'label',
  'reason',
  'facts',
  'default_limit',
  'rate_ceiling',
  'deprecated',
  'replaced_by',
  'always_asks',
]);

export class ActionsError extends Error {
  // Fields, not parameter properties: Node's type stripping must read this module.
  readonly source: string;
  readonly issues: readonly string[];

  constructor(source: string, issues: readonly string[]) {
    super(`Invalid actions '${source}':\n  - ${issues.join('\n  - ')}`);
    this.name = 'ActionsError';
    this.source = source;
    this.issues = issues;
  }
}

/** One YAML entry in its TypeScript shape, unknown keys reported. */
function fromYaml(entry: unknown, at: string, issues: string[]): unknown {
  if (!isRecord(entry)) return entry;
  for (const key of Object.keys(entry)) {
    if (!ACTION_KEYS.has(key)) issues.push(`${at}.${key}: unknown key`);
  }
  const limit = entry.default_limit;
  const ceiling = entry.rate_ceiling;
  return {
    id: entry.id,
    type: entry.type,
    label: entry.label,
    reason: entry.reason,
    facts: entry.facts,
    defaultLimit: isRecord(limit)
      ? { limit: limit.limit, periodSeconds: limit.period_seconds }
      : limit,
    ...(ceiling !== undefined
      ? {
          rateCeiling: isRecord(ceiling)
            ? { calls: ceiling.calls, windowSeconds: ceiling.window_seconds }
            : ceiling,
        }
      : {}),
    ...(entry.deprecated !== undefined ? { deprecated: entry.deprecated } : {}),
    ...(entry.replaced_by !== undefined ? { replacedBy: entry.replaced_by } : {}),
    ...(entry.always_asks !== undefined ? { alwaysAsks: entry.always_asks } : {}),
  };
}

/**
 * Parse `actions.yaml` held in memory: `service:` then `actions:`, each entry in snake case
 * (`default_limit: { limit, period_seconds }`, `rate_ceiling: { calls, window_seconds }`,
 * `replaced_by`, `always_asks`). Every finding, unknown keys included, throws one `ActionsError` listing
 * them all. Pure.
 */
export function parseActionsYaml(
  text: string,
  types: readonly ResourceType[],
  source = '<inline>',
): { readonly service: string; readonly actions: readonly ActionDeclaration[] } {
  let doc: unknown;
  try {
    doc = load(text, { filename: source, schema: CORE_SCHEMA });
  } catch (error) {
    const message = error instanceof YAMLException ? error.message : String(error);
    throw new ActionsError(source, [`not YAML: ${message}`]);
  }
  if (!isRecord(doc) || typeof doc.service !== 'string' || !isList(doc.actions)) {
    throw new ActionsError(source, ['a document { service, actions: [...] }']);
  }
  const issues: string[] = [];
  for (const key of Object.keys(doc)) {
    if (key !== 'service' && key !== 'actions') issues.push(`${key}: unknown key`);
  }
  const actions = doc.actions.map((entry, i) => fromYaml(entry, `actions[${i}]`, issues));
  issues.push(...actionIssues(actions, doc.service, types));
  if (issues.length > 0) throw new ActionsError(source, issues);
  return { service: doc.service, actions: actions as ActionDeclaration[] };
}

/** `parseActionsYaml` on a file, given as a path or a `file:` URL (`new URL('./actions.yaml', import.meta.url)`). */
export function loadActionsYaml(
  file: string | URL,
  types: readonly ResourceType[],
): readonly ActionDeclaration[] {
  const path = file instanceof URL ? fileURLToPath(file) : file;
  return parseActionsYaml(readFileSync(path, 'utf8'), types, path).actions;
}

/** The ids of an `actions.yaml`, with those it marks deprecated: what a host compares versions by. */
export interface ActionIds {
  readonly service: string;
  readonly ids: readonly string[];
  readonly deprecated: readonly string[];
}

/**
 * The ids of `actions.yaml` held in memory, read without the plugin's resource types (an
 * uploaded archive is not imported to compare it): `service:` then `actions:`, each entry's
 * `id` an action id of that service, once, and `deprecated` a boolean when present. Throws
 * one `ActionsError` listing every finding. Pure.
 */
export function actionIdsOfYaml(text: string, source = '<inline>'): ActionIds {
  let doc: unknown;
  try {
    doc = load(text, { filename: source, schema: CORE_SCHEMA });
  } catch (error) {
    const message = error instanceof YAMLException ? error.message : String(error);
    throw new ActionsError(source, [`not YAML: ${message}`]);
  }
  if (!isRecord(doc) || typeof doc.service !== 'string' || !isList(doc.actions)) {
    throw new ActionsError(source, ['a document { service, actions: [...] }']);
  }
  const service = doc.service;
  const issues: string[] = [];
  const ids: string[] = [];
  const deprecated: string[] = [];
  doc.actions.forEach((entry: unknown, i) => {
    const id = isRecord(entry) ? entry.id : undefined;
    if (typeof id !== 'string' || !ACTION_ID_RE.test(id) || !id.startsWith(`${service}.`)) {
      issues.push(`actions[${i}].id: '${String(id)}' is no action id of '${service}'`);
      return;
    }
    if (ids.includes(id)) issues.push(`actions[${i}].id: '${id}' is declared twice`);
    ids.push(id);
    const flag = isRecord(entry) ? entry.deprecated : undefined;
    if (flag !== undefined && typeof flag !== 'boolean') {
      issues.push(`actions[${i}].deprecated: a boolean when present`);
    } else if (flag === true) deprecated.push(id);
  });
  if (issues.length > 0) throw new ActionsError(source, issues);
  return { service, ids, deprecated };
}
