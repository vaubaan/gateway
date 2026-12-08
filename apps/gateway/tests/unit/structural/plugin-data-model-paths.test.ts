/**
 * Structural test (risk-model spec §2, §3 ; ADR
 * plugin-contract-and-credential-spec, amendment of 2026-10-31): every live
 * pattern of every shipped catalog walks the plugin's own data model
 * (`catalogPathIssues`). A pattern off the model matches nothing, silently.
 *
 * No shipped catalog has a gap any more (GitHub's `search.*` patterns walk
 * the `search` plane it now declares). The check is meant to move into
 * `definePlugin`; one test fixture of the gateway (`depot`, in
 * `src/server/execution/testing.ts`) still names an `account` entity its
 * model does not declare, so it is held here until that fixture is fixed.
 */
import { catalogPathIssues, strayQualifiers } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';

describe('shipped catalogs name only paths of their data model', () => {
  it('in every shipped catalog, every live pattern walks its data model', () => {
    expect(REPOSITORY_PLUGINS.length, 'the image ships no plugin').toBeGreaterThan(0);
    const offenders = REPOSITORY_PLUGINS.flatMap((plugin) =>
      catalogPathIssues(plugin).map((issue) => `${plugin.id}: ${issue}`),
    );
    expect(offenders, 'patterns off their data model').toEqual([]);
  });

  it('no shipped catalog qualifies a risk by a word that is not one of its service labels', () => {
    // Risk model §4.4: `definePlugin` refuses such a catalog, and a host replaces an installed
    // build that has one (`OutgrownRefusal`); a catalog of this repository has none.
    const offenders = REPOSITORY_PLUGINS.flatMap((plugin) =>
      strayQualifiers(plugin).map((stray) => `${plugin.id}: ${stray}`),
    );
    expect(offenders, 'qualifiers that are no service label').toEqual([]);
  });
});
