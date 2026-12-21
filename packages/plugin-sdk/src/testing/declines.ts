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
 *     decoy, nor names it: a resource the call does not name is never taken in its place;
 *   - with every fact of the sample's resources (their fields and metadata, the named
 *     resource's included) given another value of the same kind, a decline carries none of
 *     them and reads the same when it declined before: it states no fact, nor whether one is
 *     set (Refacto, 2026-12-21);
 *   - a decline that says a value is not a known resource (or not the account's own) says
 *     it with `unknownResource(type, value)`, which the host answers as it answers a resource
 *     outside the mission (P852, option B).
 *
 * A check that changes no fact proves nothing: a plugin none of whose declined samples carries
 * a fact fails, unless it declares `{ noFacts: '<reason>' }` (its resources hold no fact a
 * refusal could tell), and one that declares it while its declined samples carry facts fails too.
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

/** Every string and number a value holds, however deep, as text. */
function valuesOf(value: unknown): string[] {
  if (typeof value === 'number') return [String(value)];
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(valuesOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(valuesOf);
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

/** A value no sample writes: the stand-in for the fact it replaces. */
const FACT = 'zq9fact';

/**
 * The resources with every fact given another value of the same kind, and those values: a
 * string gets a mark, a number (or a numeric string) another number, a boolean stays. A value
 * that names a resource or that a call gives stays, so the call still finds what it names.
 * Numbers go `up` (well above any sample's) or down (well below): a refusal a ceiling or a
 * quota decides shows in one of the two, whichever way the sample's call crosses it.
 */
function withOtherFacts(
  resources: readonly Resource[],
  keep: ReadonlySet<string>,
  up: boolean,
): { readonly resources: Resource[]; readonly values: string[] } {
  const number = (n: number) => (up ? 70913 + n : Number(`0.0${7091 + n}`));
  const values: string[] = [];
  const other = (value: unknown): unknown => {
    if (typeof value === 'string') {
      if (keep.has(value)) return value;
      const next = /^\d+(\.\d+)?$/.test(value)
        ? String(number(values.length))
        : `${value}${FACT}${values.length}`;
      values.push(next);
      return next;
    }
    if (typeof value === 'number') {
      if (keep.has(String(value))) return value;
      const next = number(values.length);
      values.push(String(next));
      return next;
    }
    if (Array.isArray(value)) return value.map(other);
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, other(v)]));
    }
    return value;
  };
  const changed = resources.map((resource) => ({
    ...resource,
    ...(resource.fields !== undefined
      ? { fields: other(resource.fields) as Readonly<Record<string, string>> }
      : {}),
    ...(resource.metadata !== undefined
      ? { metadata: other(resource.metadata) as Readonly<Record<string, unknown>> }
      : {}),
  }));
  return { resources: changed, values };
}

/** How a plugin declares that its resources hold no fact a refusal could tell. */
export interface DeclineCheckOptions {
  /** One sentence: why no declined sample carries a fact (GitHub Projects: its one project carries none). */
  readonly noFacts?: string;
}

/** Every finding; empty when no decline depends on resources outside the mission. Pure. */
/** How a decline says a value names no resource of the account: only `unknownResource` may. */
const UNKNOWN_SAID = /\bis not (a known|the (\S+ ){1,3}of this|this account's)\b/;

export function declineIssues(plugin: ServicePlugin, options: DeclineCheckOptions = {}): string[] {
  const parts = plugin.parts;
  if (parts === undefined || plugin.resourceTypes === undefined) {
    return ['SDK 6: the plugin declares no parts'];
  }
  const root = rootTypeOf(plugin.resourceTypes)?.id;
  const issues: string[] = [];
  let declinedWithFacts = 0;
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
      // A value a call gives stays, a number included (Brevo's list id), so the call finds it.
      const given = samples.flatMap((s) => valuesOf(s.args));
      const kept = new Set([...names, ...given]);
      const before = parts(tool, sample.args, resources, account);
      if ('declined' in before && UNKNOWN_SAID.test(before.declined) && !before.unknown) {
        issues.push(
          `${at}: the decline says a value is not a known resource without unknownResource(type, value) ("${before.declined}")`,
        );
      }
      let declinedHere = false;
      for (const up of [true, false]) {
        const facts = withOtherFacts(resources, kept, up);
        const after = parts(tool, sample.args, facts.resources, account);
        if (facts.values.length > 0 && ('declined' in before || 'declined' in after)) {
          declinedHere = true;
        }
        if (!('declined' in after)) continue;
        const told = facts.values.find((value) => after.declined.includes(value));
        if (told !== undefined) {
          issues.push(`${at}: the decline states a fact of a resource ("${after.declined}")`);
          break;
        }
        if ('declined' in before && before.declined !== after.declined) {
          issues.push(
            `${at}: the decline depends on the facts of a resource ("${before.declined}" / "${after.declined}")`,
          );
          break;
        }
      }
      if (declinedHere) declinedWithFacts += 1;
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
  if (options.noFacts === undefined && declinedWithFacts === 0) {
    issues.push(
      "no declined sample carries a fact, so the check proves nothing: give the declined samples the facts the real resources carry, or declare { noFacts: '<reason>' }",
    );
  }
  if (options.noFacts !== undefined && declinedWithFacts > 0) {
    issues.push(
      `declares noFacts ("${options.noFacts}") but ${declinedWithFacts} declined sample(s) carry facts: drop the exemption`,
    );
  }
  if (options.noFacts !== undefined && options.noFacts.trim() === '') {
    issues.push('declares noFacts without a reason');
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
export function assertDeclinesTellNothing(
  plugin: ServicePlugin,
  options: DeclineCheckOptions = {},
): void {
  const issues = declineIssues(plugin, options);
  if (issues.length > 0) {
    throw new Error(
      `${plugin.id}: a refusal of parts() tells what the mission does not reach:\n  - ${issues.join('\n  - ')}`,
    );
  }
}
