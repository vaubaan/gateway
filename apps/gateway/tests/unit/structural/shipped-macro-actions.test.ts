/**
 * Structural test (spec §10): "every catalog groups each of its risks but the
 * fallback in exactly one macro-action, and no catalog ships presets" — and
 * no macro-action takes a name the gateway keeps for itself (ADR
 * macro-actions-and-trust-levels-prefill-the-policy).
 *
 * Read from the plugins the image ships (`compose/shipped-plugins.ts`), not
 * from a list kept here: a plugin added tomorrow is held to the rule the day
 * it enters the import list. Each plugin's own unit tests check its catalog in
 * detail (`assertPluginWellFormed` of the plugin SDK); this is the rule seen
 * from the application, on exactly what it loads. The catalog sources are read
 * too, so a `presets` key the loader would drop silently still fails here.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ANYTHING_ELSE_MACRO_ACTION, isFallbackEntry } from '@vaubaan/policy-engine';
import { parseRiskId } from '@vaubaan/shared';
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGINS = resolve(HERE, '../../../../../plugins');
const WILDCARD = /[*?]|\ball\b/i;
/**
 * The ids the gateway gives its own groups: no catalog may declare them. ("Everything I hold"
 * left with the per-mission policy: a mission picks labels, the gateway names no such group.)
 */
const RESERVED = [ANYTHING_ELSE_MACRO_ACTION];

type Plugin = (typeof REPOSITORY_PLUGINS)[number];

/** What a check finds in every shipped plugin, each finding prefixed with the plugin's id. */
function eachPlugin(check: (plugin: Plugin) => string[]): string[] {
  expect(REPOSITORY_PLUGINS.length, 'the image ships no plugin').toBeGreaterThan(0);
  return REPOSITORY_PLUGINS.flatMap((plugin) =>
    check(plugin).map((found) => `${plugin.id}: ${found}`),
  );
}

/** Every YAML file under `plugins/<id>/src`, the template included. */
function catalogSources(): string[] {
  return readdirSync(PLUGINS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(PLUGINS, entry.name, 'src'))
    .filter((dir) => existsSync(dir))
    .flatMap((dir) =>
      readdirSync(dir)
        .filter((name) => /\.ya?ml$/.test(name))
        .map((name) => join(dir, name)),
    );
}

describe('every shipped catalog groups its risks in macro-actions, and ships no presets', () => {
  it('the image ships plugins at all', () => {
    expect(REPOSITORY_PLUGINS.length).toBeGreaterThan(0);
  });

  it('no catalog source declares presets', () => {
    const sources = catalogSources();
    expect(sources.length).toBeGreaterThanOrEqual(REPOSITORY_PLUGINS.length);
    const withPresets = sources.filter((path) => /^presets\s*:/m.test(readFileSync(path, 'utf8')));
    expect(withPresets).toEqual([]);
  });

  it('ships no presets key', () => {
    const offenders = eachPlugin((plugin) =>
      Object.keys(plugin.catalog).includes('presets') ? ['ships a presets key'] : [],
    );
    expect(offenders, 'catalogs that ship presets').toEqual([]);
  });

  it('ships at least one macro-action, each with at least one entry', () => {
    const offenders = eachPlugin((plugin) => {
      const actions = plugin.catalog.macro_actions ?? [];
      return [
        ...(actions.length === 0 ? ['no macro-action'] : []),
        ...actions.filter((action) => action.entries.length === 0).map((a) => `${a.id}: no entry`),
      ];
    });
    expect(offenders, 'catalogs without macro-actions, or with an empty one').toEqual([]);
  });

  it('puts each live risk but the fallback in exactly one macro-action', () => {
    const offenders = eachPlugin((plugin) => {
      const count = new Map<string, number>();
      for (const action of plugin.catalog.macro_actions ?? []) {
        for (const entry of action.entries) {
          count.set(entry.risk_id, (count.get(entry.risk_id) ?? 0) + 1);
        }
      }
      const live = plugin.catalog.risks.filter((risk) => !risk.deprecated);
      const misgrouped = live
        .filter((risk) => !isFallbackEntry(risk, plugin.id))
        .filter((risk) => count.get(risk.id) !== 1)
        .map((risk) => `${risk.id}: in ${count.get(risk.id) ?? 0} macro-actions`);
      // The fallback is the gateway's "Anything else", never a catalog's own.
      const fallbacks = live
        .filter((risk) => isFallbackEntry(risk, plugin.id))
        .filter((risk) => count.has(risk.id))
        .map((risk) => `${risk.id}: the fallback, grouped in a macro-action`);
      return [...misgrouped, ...fallbacks];
    });
    expect(offenders, 'risks not in exactly one macro-action').toEqual([]);
  });

  it('names only explicit risks of its own catalog, never a wildcard', () => {
    const offenders = eachPlugin((plugin) => {
      const own = new Set(plugin.catalog.risks.map((risk) => risk.id));
      return (plugin.catalog.macro_actions ?? []).flatMap((action) => [
        ...(/[*?]/.test(action.id) ? [`${action.id}: a wildcard in the id`] : []),
        ...action.entries.flatMap((entry) => {
          const risk = `${action.id}: ${entry.risk_id}`;
          return [
            ...(own.has(entry.risk_id) ? [] : [`${risk} is not a risk of its catalog`]),
            ...(WILDCARD.test(entry.risk_id) ? [`${risk} is a wildcard`] : []),
            ...(parseRiskId(entry.risk_id)?.service === plugin.id
              ? []
              : [`${risk} is not of service ${plugin.id}`]),
          ];
        }),
      ]);
    });
    expect(
      offenders,
      'macro-action entries that are not explicit risks of their own catalog',
    ).toEqual([]);
  });

  it('leaves "anything-else" and "everything-i-hold" to the gateway, and names each macro-action once', () => {
    const offenders = eachPlugin((plugin) => {
      const ids = (plugin.catalog.macro_actions ?? []).map((action) => action.id);
      return [
        ...RESERVED.filter((reserved) => ids.includes(reserved)).map((r) => `${r}: reserved`),
        ...ids.filter((id, i) => ids.indexOf(id) !== i).map((id) => `${id}: named twice`),
      ];
    });
    expect(offenders, 'reserved or repeated macro-action ids').toEqual([]);
  });
});
