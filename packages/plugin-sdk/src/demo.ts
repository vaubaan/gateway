/**
 * A plugin's demo data and use cases (SDK 6.0): the shape only.
 *
 * Spec : docs/spec/gateway-risk-model.md §4.6 (default limits come from use cases), §15;
 *        docs/spec/plugin-authoring.md §0 (demo data, use case), §1.
 * ADR  : docs/decisions/plugin-sdk-6-declares-resource-types-actions-and-parts.md (outside
 *        the plugin object; decision D7: checked by the test kit and the catalog, never when a
 *        gateway loads a plugin).
 *
 * Each plugin writes its own, in `src/demo.ts`: a small invented set of resources of its
 * service (a shop and a blog repository), and a few classic tasks an agent does with it,
 * each with the calls one run makes and how many runs a busy day holds. The SDK ships no
 * shared people, accounts or mission. The test kit replays the use cases on the demo data
 * (`replayUseCases` of `@vaubaan/plugin-sdk/testing`): every call splits into declared parts,
 * and the calls per action of a busy day are what a default limit is sized from.
 *
 * Writing them well (the guide in docs/handbook/plugin-sdk.md says more):
 *   - invent every name (no customer, no real person); use the service's own words;
 *   - make the demo data small but complete: every resource type with at least one resource,
 *     the names the plugin's default rules sort (a `main`, a `feat/login`);
 *   - a use case is a task an agent really has (review a pull request, rotate a key), its
 *     calls in the order an agent makes them; `runsPerBusyDay` is an ordinary busy day, not
 *     the worst one ever seen.
 */

import { isList, isRecord } from './guards.ts';
import type { PartsAccount } from './parts.ts';
import { resourceTypeOf, rootTypeOf, type ResourceType } from './resource-types.ts';

/** One invented resource of the service. */
export interface DemoResource {
  /** One of the plugin's resource types. */
  readonly type: string;
  /** Its ref, as discovery would give it (`acme/shop:main`). */
  readonly ref: string;
  /** Its name, as rules read it. */
  readonly name: string;
  /** The parent's ref; absent on the root. */
  readonly parent?: string;
  /** Values of the type's rule fields (`protection: protected`). */
  readonly fields?: Readonly<Record<string, string>>;
  /**
   * What discovery would put in `Resource.metadata` that the plugin reads to choose an
   * action (a calendar's internal domains). A fact the user's rules sort on is a rule field
   * instead.
   */
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/** One call of a use case: a tool of the plugin and its arguments. */
export interface UseCaseCall {
  readonly tool: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** A classic task an agent does with the plugin. */
export interface UseCase {
  /** Unique within the plugin, kebab-case (`review-a-pull-request`). */
  readonly id: string;
  /** What the task is, a sentence a person reads (`Review a pull request and comment`). */
  readonly title: string;
  /** How many times an ordinary busy day runs it, for one agent on one account. */
  readonly runsPerBusyDay: number;
  /** The calls one run makes, in order. */
  readonly calls: readonly UseCaseCall[];
}

/** What a plugin's `src/demo.ts` exports. */
export interface PluginDemo {
  /** The demo data: one account of the service, the root first. */
  readonly resources: readonly DemoResource[];
  readonly useCases: readonly UseCase[];
  /**
   * The demo account's form fields and settings, handed to `parts` on every call of the use
   * cases (a setting that names sensitive labels). Absent: the calls get no account.
   */
  readonly account?: PartsAccount;
}

export const USE_CASE_ID_RE = /^[a-z][a-z0-9-]{0,63}$/;

/**
 * Every finding of a demo against the plugin's tree and tools: no resource or no use case,
 * not exactly one root resource first, a resource of an unknown type, a parent that is not
 * a resource of the parent type, a type with no resource, a duplicated ref or use case id, a
 * call to a tool the plugin does not have, a busy day that is not a positive whole number.
 * Pure.
 */
export function demoIssues(
  demo: unknown,
  declaration: {
    readonly resourceTypes: readonly ResourceType[];
    readonly tools: readonly string[];
  },
): string[] {
  if (!isRecord(demo)) return ['demo: { resources, useCases }'];
  const { resourceTypes, tools } = declaration;
  const issues: string[] = [];
  const resources = isList(demo.resources) ? demo.resources : [];
  const useCases = isList(demo.useCases) ? demo.useCases : [];
  if (resources.length === 0) issues.push('demo.resources: the demo data is missing');
  if (useCases.length === 0) issues.push('demo.useCases: the use cases are missing');
  const root = rootTypeOf(resourceTypes);
  const byRef = new Map<string, string>();
  resources.forEach((resource, i) => {
    const at = `demo.resources[${i}]`;
    if (!isRecord(resource) || typeof resource.ref !== 'string' || resource.ref === '') {
      issues.push(`${at}: { type, ref, name, parent?, fields? }`);
      return;
    }
    if (byRef.has(resource.ref)) issues.push(`${at}: '${resource.ref}' twice`);
    const type =
      typeof resource.type === 'string' ? resourceTypeOf(resourceTypes, resource.type) : undefined;
    if (!type) {
      issues.push(`${at}.type: '${String(resource.type)}' is no resource type`);
      return;
    }
    byRef.set(resource.ref, type.id);
    if (typeof resource.name !== 'string' || resource.name === '')
      issues.push(`${at}.name: required`);
    if (i === 0 && type.id !== root?.id) issues.push(`${at}: the root resource comes first`);
    if (type.parent === undefined) {
      if (resource.parent !== undefined) issues.push(`${at}.parent: the root has none`);
      if (i !== 0) issues.push(`${at}: one root resource only`);
    } else if (typeof resource.parent !== 'string' || byRef.get(resource.parent) !== type.parent) {
      issues.push(`${at}.parent: a ${type.parent} listed before it`);
    }
  });
  for (const type of resourceTypes) {
    if (type.finding !== 'named' && ![...byRef.values()].includes(type.id)) {
      issues.push(`demo.resources: no ${type.word.one} (type '${type.id}')`);
    }
  }
  const known = new Set(tools);
  const ids = new Set<string>();
  useCases.forEach((useCase, i) => {
    const at = `demo.useCases[${i}]`;
    if (!isRecord(useCase)) {
      issues.push(`${at}: { id, title, runsPerBusyDay, calls }`);
      return;
    }
    if (typeof useCase.id !== 'string' || !USE_CASE_ID_RE.test(useCase.id)) {
      issues.push(`${at}.id: kebab-case`);
    } else if (ids.has(useCase.id)) issues.push(`${at}.id: '${useCase.id}' twice`);
    else ids.add(useCase.id);
    if (typeof useCase.title !== 'string' || useCase.title.trim() === '')
      issues.push(`${at}.title: required`);
    const runs = useCase.runsPerBusyDay;
    if (typeof runs !== 'number' || !Number.isInteger(runs) || runs <= 0) {
      issues.push(`${at}.runsPerBusyDay: a positive whole number`);
    }
    if (!isList(useCase.calls) || useCase.calls.length === 0) {
      issues.push(`${at}.calls: at least one call`);
      return;
    }
    useCase.calls.forEach((call, j) => {
      if (!isRecord(call) || typeof call.tool !== 'string' || !isRecord(call.args)) {
        issues.push(`${at}.calls[${j}]: { tool, args }`);
      } else if (!known.has(call.tool)) {
        issues.push(`${at}.calls[${j}].tool: '${call.tool}' is no tool of the plugin`);
      }
    });
  });
  return issues;
}

/** A demo as `definePluginDemo` takes it: the object itself, typed. */
export function definePluginDemo<D extends PluginDemo>(demo: D): D {
  return demo;
}
