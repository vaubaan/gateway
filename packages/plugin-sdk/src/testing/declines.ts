/**
 * The test kit's check that a split tells the agent nothing of what its mission does not reach
 * (handbook plugin-sdk-6-porting, "What a refusal of parts() says"): `parts` receives every
 * resource the account lists, the mission's and the others, so what it answers must not
 * depend on the others.
 *
 * Over every sample of every tool (`expectDenied` ones included, which are declines), and
 * over the same call with each argument that names one of its resources left out:
 *
 *   - a decline reads the same with decoy resources added beside the sample's, one more of
 *     each type, so it names none and counts none;
 *   - no decline names a decoy;
 *   - on an account of the root and one decoy of each other type, the call never lands on the
 *     decoy, nor names it: a resource the call does not name is never taken in its place.
 */

import type { Resource } from '@vaubaan/shared';

import { declaredToolNames } from '../define-plugin.ts';
import type { ServicePlugin } from '../plugin.ts';
import { rootTypeOf } from '../resource-types.ts';
import { samplePartsAccount } from '../samples.ts';

/** What a decoy's ref and name carry: no sample ever writes it. */
const DECOY = 'zz9decoy';

/**
 * One more resource shaped as a demo one, which no call names: a clone of it (type, parent,
 * fields, metadata), with a unique ref and name, and each value of its facts that names a
 * resource (a resource's ref or name, a value a sample's call gives: the project an environment's
 * metadata carries) made unique too, so a plugin that reads its facts reads another resource.
 */
function decoyOf(resource: Resource, names: ReadonlySet<string>): Resource {
  const mark = (value: unknown): unknown => {
    if (typeof value === 'string') return names.has(value) ? `${value}${DECOY}` : value;
    if (Array.isArray(value)) return value.map(mark);
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mark(v)]));
    }
    return value;
  };
  return {
    ...resource,
    ref: `${resource.ref}${DECOY}`,
    displayName: `${resource.displayName}${DECOY}`,
    ...(resource.fields !== undefined
      ? { fields: mark(resource.fields) as Readonly<Record<string, string>> }
      : {}),
    ...(resource.metadata !== undefined
      ? { metadata: mark(resource.metadata) as Readonly<Record<string, unknown>> }
      : {}),
  };
}

/** Every string a value holds, however deep. */
function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf);
  return [];
}

/** What names a resource: its ref, its name, and the values its fields and metadata hold. */
function namesOf(resources: readonly Resource[]): Set<string> {
  return new Set(
    resources.flatMap((r) => [
      r.ref,
      r.displayName,
      ...stringsOf(r.fields),
      ...stringsOf(r.metadata),
    ]),
  );
}

/** The call with each argument that names one of `resources` left out, one at a time. */
function withoutEachResource(
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): Readonly<Record<string, unknown>>[] {
  const named = namesOf(resources);
  return Object.entries(args)
    .filter(([, value]) => typeof value === 'string' && named.has(value))
    .map(([key]) => Object.fromEntries(Object.entries(args).filter(([k]) => k !== key)));
}

/** Every finding; empty when no decline depends on resources outside the mission. Pure. */
export function declineIssues(plugin: ServicePlugin): string[] {
  const parts = plugin.parts;
  if (parts === undefined || plugin.resourceTypes === undefined) {
    return ['SDK 6: the plugin declares no parts'];
  }
  const root = rootTypeOf(plugin.resourceTypes)?.id;
  const issues: string[] = [];
  for (const tool of declaredToolNames(plugin)) {
    const samples = plugin.examples?.[tool] ?? [];
    for (const [index, sample] of samples.entries()) {
      const at = `${tool} sample ${index + 1}`;
      const account = samplePartsAccount(sample);
      const resources = sample.resources ?? [];
      const children = resources.filter((r) => r.type !== root);
      // What a call or a resource names: a fact of the decoy holding one is made its own.
      const names = new Set([
        ...resources.flatMap((r) => [r.ref, r.displayName]),
        ...samples.flatMap((s) => stringsOf(s.args)),
      ]);
      const decoys = [...new Map(children.map((r) => [r.type ?? '', decoyOf(r, names)])).values()];
      const named = (text: string) => text.includes(DECOY);
      for (const args of [sample.args, ...withoutEachResource(sample.args, resources)]) {
        const left = args === sample.args ? '' : ` without ${missingKey(sample.args, args)}`;
        const alone = parts(tool, args, resources, account);
        const crowded = parts(tool, args, [...resources, ...decoys], account);
        if ('declined' in crowded) {
          if (named(crowded.declined)) {
            issues.push(`${at}${left}: the decline names a resource the call does not name`);
          } else if (!('declined' in alone) || alone.declined !== crowded.declined) {
            const before = 'declined' in alone ? `"${alone.declined}"` : 'its parts';
            issues.push(
              `${at}${left}: the decline depends on the account's other resources (${before} / "${crowded.declined}")`,
            );
          }
        }
        if (args === sample.args) continue;
        const sparse = [...resources.filter((r) => r.type === root), ...decoys];
        const outcome = parts(tool, args, sparse, account);
        if ('declined' in outcome) {
          if (named(outcome.declined)) {
            issues.push(`${at}${left}: the decline names the account's only resource`);
          }
        } else if (outcome.parts.some((part) => named(part.resource))) {
          issues.push(`${at}${left}: the account's only resource is taken for the one missing`);
        }
      }
    }
  }
  return issues;
}

function missingKey(
  full: Readonly<Record<string, unknown>>,
  args: Readonly<Record<string, unknown>>,
): string {
  return Object.keys(full).find((key) => !(key in args)) ?? '?';
}

/** The kit's assertion: throws, listing every finding. */
export function assertDeclinesNameNothing(plugin: ServicePlugin): void {
  const issues = declineIssues(plugin);
  if (issues.length > 0) {
    throw new Error(
      `${plugin.id}: a refusal of parts() reads the account's other resources:\n  - ${issues.join('\n  - ')}`,
    );
  }
}
