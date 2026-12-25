/**
 * The test kit's check that a call by a resource's name reads only what the mission reaches
 * (SDK 6.1; P923, threat model A51; handbook plugin-sdk-6-porting, "What a refusal of parts()
 * says"): `parts` receives every resource the account lists, and `PartsAccount.reached` says
 * which of them the mission reaches, so a name resolves among those alone (`resourceByName`).
 *
 * Over every sample of every tool (`expectDenied` ones included), its resources taken as the
 * mission's:
 *
 *   1. beside each resource other than the root, the account gets a twin outside the mission, of
 *      the same type, parent and facts, with its own ref and its own ids in its facts. The split,
 *      or the refusal, must read exactly the same whether the twins bear the names of the
 *      mission's resources or names of their own: a call by a name the mission's resource bears
 *      still lands on it, and a refusal names no twin. (A split that fails closed on every
 *      resource the account lists carries a part on each twin either way.)
 *   2. a sample declined as a value no resource bears (`unknownResource`) gets one, then two,
 *      resources outside the mission bearing that value as their name. With two, the decline
 *      reads exactly as alone; with one, it reads as alone or the call splits onto that one
 *      resource alone, which the gateway refuses exactly as a value no resource bears: only the
 *      "reach this resource" request the person answers may name it (P852, option B). Either
 *      way the agent's refusal does not change.
 */

import type { Resource } from '@vaubaan/shared';

import { declaredToolNames } from '../define-plugin.ts';
import type { PartsAccount } from '../parts.ts';
import type { ServicePlugin } from '../plugin.ts';
import { rootTypeOf } from '../resource-types.ts';

/** What a twin's ref and ids carry: no sample ever writes it. */
const TWIN = 'zz9twin';
/** What a renamed twin's name carries. */
const OTHER = 'zz9other';
/** What the ref and ids of a resource outside the mission bearing a value carry. */
const OUTSIDE = 'zz9out';

/** Every string a value holds, however deep. */
function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf);
  return [];
}

/**
 * The resource's twin outside the mission: the same type, parent and facts, its own ref, and
 * each fact that holds an id (a resource's ref, a value a call gives) made its own. `renamed`:
 * its name, and each fact that holds a resource's name, made its own too; else it shares them.
 */
function twinOf(
  resource: Resource,
  ids: ReadonlySet<string>,
  names: ReadonlySet<string>,
  renamed: boolean,
): Resource {
  const mark = (value: unknown): unknown => {
    if (typeof value === 'string') {
      if (ids.has(value)) return `${value}${TWIN}`;
      return renamed && names.has(value) ? `${value}${OTHER}` : value;
    }
    if (Array.isArray(value)) return value.map(mark);
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mark(v)]));
    }
    return value;
  };
  return {
    ...resource,
    ref: `${resource.ref}${TWIN}`,
    displayName: renamed ? `${resource.displayName}${OTHER}` : resource.displayName,
    ...(resource.fields !== undefined
      ? { fields: mark(resource.fields) as Readonly<Record<string, string>> }
      : {}),
    ...(resource.metadata !== undefined
      ? { metadata: mark(resource.metadata) as Readonly<Record<string, unknown>> }
      : {}),
  };
}

/**
 * A resource outside the mission bearing `value` as its name: a clone of `model` with its own
 * ref and ids, its name, and each fact that holds the model's name, set to `value`.
 */
function bearerOf(
  model: Resource,
  value: string,
  ids: ReadonlySet<string>,
  index: number,
): Resource {
  const own = `${OUTSIDE}${index}`;
  const mark = (fact: unknown): unknown => {
    if (typeof fact === 'string') {
      if (fact === model.displayName) return value;
      return ids.has(fact) ? `${fact}${own}` : fact;
    }
    if (Array.isArray(fact)) return fact.map(mark);
    if (typeof fact === 'object' && fact !== null) {
      return Object.fromEntries(Object.entries(fact).map(([k, v]) => [k, mark(v)]));
    }
    return fact;
  };
  return {
    ...model,
    ref: `${model.ref}${own}`,
    displayName: value,
    ...(model.fields !== undefined
      ? { fields: mark(model.fields) as Readonly<Record<string, string>> }
      : {}),
    ...(model.metadata !== undefined
      ? { metadata: mark(model.metadata) as Readonly<Record<string, unknown>> }
      : {}),
  };
}

/** Every finding; empty when no split depends on resources of the same name outside. Pure. */
export function nameIssues(plugin: ServicePlugin): string[] {
  const parts = plugin.parts.bind(plugin);
  const root = rootTypeOf(plugin.resourceTypes)?.id;
  const issues: string[] = [];
  for (const tool of declaredToolNames(plugin)) {
    const samples = plugin.examples?.[tool] ?? [];
    for (const [index, sample] of samples.entries()) {
      const resources = sample.resources ?? [];
      const children = resources.filter((r) => r.type !== root);
      if (children.length === 0) continue;
      const names = new Set(resources.map((r) => r.displayName));
      const ids = new Set(
        [...resources.map((r) => r.ref), ...samples.flatMap((s) => stringsOf(s.args))].filter(
          (value) => !names.has(value),
        ),
      );
      const account: PartsAccount = {
        fields: sample.fields ?? {},
        ...(sample.settings === undefined ? {} : { settings: sample.settings }),
        reached: resources.map((r) => r.ref),
      };
      const beside = (renamed: boolean) =>
        JSON.stringify(
          parts(
            tool,
            sample.args,
            [...resources, ...children.map((r) => twinOf(r, ids, names, renamed))],
            account,
          ),
        );
      const other = beside(true);
      const same = beside(false);
      const at = `${tool} sample ${index + 1}`;
      if (other !== same) {
        issues.push(
          `${at}: a resource of the same name outside the mission changes the split (${other} / ${same})`,
        );
      }
      const alone = parts(tool, sample.args, resources, account);
      const unknown = 'declined' in alone ? alone.unknown : undefined;
      const model = children.find((r) => r.type === unknown?.type);
      if (unknown === undefined || model === undefined) continue;
      const bearers = [0, 1].map((i) => bearerOf(model, unknown.ref, ids, i));
      const was = JSON.stringify(alone);
      const one = parts(tool, sample.args, [...resources, bearers[0]!], account);
      const two = JSON.stringify(parts(tool, sample.args, [...resources, ...bearers], account));
      if (two !== was) {
        issues.push(
          `${at}: two resources outside the mission bearing the value change its refusal (${was} / ${two})`,
        );
      }
      const ontoIt =
        'parts' in one &&
        one.parts.length > 0 &&
        one.parts.every((part) => part.resource === bearers[0]!.ref);
      if (JSON.stringify(one) !== was && !ontoIt) {
        issues.push(
          `${at}: one resource outside the mission bearing the value changes the refusal (${was} / ${JSON.stringify(one)})`,
        );
      }
    }
  }
  return issues;
}

/** The kit's assertion: throws, listing every finding. */
export function assertNamesStayInMission(plugin: ServicePlugin): void {
  const issues = nameIssues(plugin);
  if (issues.length > 0) {
    throw new Error(
      `${plugin.id}: a call by name reads what the mission does not reach:\n  - ${issues.join('\n  - ')}`,
    );
  }
}
