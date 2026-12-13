/**
 * A version activated without a restart (ADR plugins-activated-by-an-administrator-on-trial,
 * amendment 2026-11-19) swaps the registered plugin in place: the permissions a mission can
 * be given must be the new version's at once, not the ones read before the swap. Brevo 0.4.0
 * added `brevo.read-templates` and the permission editor kept offering 0.3.0's list until the
 * gateway restarted.
 */
import { PluginRegistry, type ServicePlugin } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { MissionLookups } from '../../../../src/server/missions/mission-lookups';
import type { MissionServiceDeps } from '../../../../src/server/missions/mission-views';
import { REPOSITORY_PLUGINS } from '../../../support/plugins/repository';

const brevo = REPOSITORY_PLUGINS.find((p) => p.id === 'brevo')!;
const ADDED = 'brevo.read-later-things';

/** The same plugin, one version later, with one more risk in its catalog and its first macro-action. */
function nextVersion(plugin: ServicePlugin): ServicePlugin {
  const [first] = plugin.catalog.risks;
  const [action, ...others] = plugin.catalog.macro_actions ?? [];
  const [entry] = action!.entries;
  return {
    ...plugin,
    version: '99.0.0',
    catalog: {
      ...plugin.catalog,
      risks: [...plugin.catalog.risks, { ...first!, id: ADDED, label: 'Read later things' }],
      macro_actions: [
        { ...action!, entries: [...action!.entries, { ...entry!, risk_id: ADDED }] },
        ...others,
      ],
    },
  };
}

describe('the permissions a mission can be given, after a version is activated without a restart', () => {
  it('reads the catalog of the version running now', () => {
    const registry = new PluginRegistry([brevo]);
    // Only the registry is read for a catalog no label qualifies.
    const lookups = new MissionLookups({
      registry,
      store: { missionLogs: {} },
      budget: { stateOf: () => undefined },
    } as unknown as MissionServiceDeps);

    expect(lookups.risksOf('brevo').map((r) => r.risk_id)).not.toContain(ADDED);
    const before = lookups.macroActionsOf('brevo');

    registry.replace(nextVersion(brevo));

    expect(lookups.risksOf('brevo').map((r) => r.risk_id)).toContain(ADDED);
    expect(before.flatMap((a) => a.entries.map((e) => e.risk_id))).not.toContain(ADDED);
    expect(
      lookups.macroActionsOf('brevo').flatMap((a) => a.entries.map((e) => e.risk_id)),
    ).toContain(ADDED);
  });
});
