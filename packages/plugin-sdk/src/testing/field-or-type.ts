/**
 * A rule field that should be a resource type (risk model §2.3, the kit's hint): a field is a
 * property of its resource, so one resource shows one value of it. When the calls give the
 * same resource two values of one field (`Part.fields`: a Vercel project's `environment` read
 * from each call), the field names something under the resource (its production and its
 * preview), which carries its own stakes: declare it a child type, and the field disappears.
 * Read from the samples and the use cases; discovery's own value counts too. Pure.
 */
import type { PluginDemo } from '../demo.ts';
import type { PartsOutcome } from '../parts.ts';
import type { ServicePlugin } from '../plugin.ts';
import { samplePartsAccount } from '../samples.ts';
import { demoResources } from './use-cases.ts';

/** Every field one resource showed several values of, as a sentence per finding. */
export function fieldTypeHints(plugin: ServicePlugin, demo: PluginDemo): string[] {
  const parts = plugin.parts?.bind(plugin);
  if (parts === undefined) return [];
  const seen = new Map<string, Set<string>>();
  const note = (type: string, ref: string, field: string, value: string): void => {
    const key = `${type}\u0000${ref}\u0000${field}`;
    const values = seen.get(key) ?? new Set<string>();
    values.add(value);
    seen.set(key, values);
  };
  const resources = demoResources(plugin, demo);
  for (const resource of demo.resources) {
    for (const [field, value] of Object.entries(resource.fields ?? {})) {
      note(resource.type, resource.ref, field, value);
    }
  }
  const read = (outcome: PartsOutcome): void => {
    if (!('parts' in outcome)) return;
    for (const part of outcome.parts) {
      for (const [field, value] of Object.entries(part.fields ?? {})) {
        note(part.type, part.resource, field, value);
      }
    }
  };
  for (const [tool, samples] of Object.entries(plugin.examples ?? {})) {
    for (const sample of samples) {
      if (sample.expectDenied === true) continue;
      read(parts(tool, sample.args, sample.resources ?? [], samplePartsAccount(sample)));
    }
  }
  for (const useCase of demo.useCases) {
    for (const call of useCase.calls) read(parts(call.tool, call.args, resources, demo.account));
  }
  const hints: string[] = [];
  for (const [key, values] of seen) {
    if (values.size < 2) continue;
    const [type, ref, field] = key.split('\u0000') as [string, string, string];
    hints.push(
      `${type} '${ref}' shows ${field} = ${[...values].sort().join(', ')}: ` +
        `'${field}' names something under the ${type}, declare it a child type`,
    );
  }
  return hints;
}

/** The kit's assertion: throws on every field that should be a type. */
export function assertFieldsDescribeResources(plugin: ServicePlugin, demo: PluginDemo): void {
  const hints = fieldTypeHints(plugin, demo);
  if (hints.length > 0) {
    throw new Error(`${plugin.id}: a rule field should be a type:\n  - ${hints.join('\n  - ')}`);
  }
}
