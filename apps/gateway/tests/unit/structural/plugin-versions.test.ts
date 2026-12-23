/**
 * Structural test (`plugins/README.md`, step 11): a plugin's version is
 * written in two places, `definePlugin`'s `version` and its `package.json`,
 * always equal. Telemetry reports the first, the lockfile and a release read
 * the second; one version never designates two builds.
 *
 * A plugin's README states no version, neither the plugin's nor the one a
 * 5.x catalog carried: a third copy is the one that drifts (eight of sixteen
 * READMEs did), and the version is in `package.json` for whoever needs it.
 * The sentences below still catch the 5.x wordings a README may keep.
 *
 * Read from the plugins the image ships (`compose/shipped-plugins.ts`): each
 * shipped plugin's folder is its id.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';
import { packageJsonOf, PLUGINS } from './plugin-sources';

/**
 * A sentence that gives a version: `Plugin version 3.0.0`, `version 0.4.0.`,
 * `catalog version 9`, `` `catalog_version: 8` ``, `` `src/risk-catalog.yaml`, version 2 ``.
 */
const VERSION_SENTENCE =
  /\bversion \d+\.\d+\.\d+|\bcatalog[ _]version:? \d|risk-catalog\.yaml`, version \d/i;

describe('a plugin states its version in definePlugin and package.json, equal, and nowhere else', () => {
  it('the image ships plugins at all', () => {
    expect(REPOSITORY_PLUGINS.length).toBeGreaterThan(0);
  });

  it('has the version of its package.json', () => {
    const offenders = REPOSITORY_PLUGINS.flatMap(({ id, version }) => {
      const { name, version: packaged } = packageJsonOf(id);
      return name === `@vaubaan/plugin-${id}` && packaged === version
        ? []
        : [`${id}: definePlugin ${version}, package.json ${String(name)} ${String(packaged)}`];
    });
    expect(
      offenders,
      'plugins whose package.json is not @vaubaan/plugin-<id> at their version',
    ).toEqual([]);
  });

  it('states no version in its README, of the plugin or of its catalog', () => {
    const offenders = REPOSITORY_PLUGINS.flatMap(({ id }) => {
      const readme = join(PLUGINS, id, 'README.md');
      if (!existsSync(readme)) return [`${id}: no README.md`];
      return readFileSync(readme, 'utf8')
        .split('\n')
        .filter((line) => VERSION_SENTENCE.test(line))
        .map((line) => `${id}: ${line}`);
    });
    expect(offenders, 'README lines that state a version').toEqual([]);
  });
});
