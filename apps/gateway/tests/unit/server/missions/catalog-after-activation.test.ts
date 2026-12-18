/**
 * A version activated without a restart (ADR plugins-activated-by-an-administrator-on-trial,
 * amendment 2026-11-19) swaps the registered plugin in place: the permissions a mission can
 * be given must be the new version's at once, not the ones read before the swap. Brevo 0.4.0
 * added `brevo.read-templates` and the permission editor kept offering 0.3.0's list until the
 * gateway restarted. Brevo declares SDK 6: a new version adds an action.
 */
import { PluginRegistry, type ServicePlugin } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { MissionLookups } from '../../../../src/server/missions/mission-lookups';
import type { MissionServiceDeps } from '../../../../src/server/missions/mission-views';
import { REPOSITORY_PLUGINS } from '../../../support/plugins/repository';

const brevo = REPOSITORY_PLUGINS.find((p) => p.id === 'brevo')!;
const ADDED = 'brevo.read-later-things';

/**
 * The same plugin, one version later, with one more action (SDK 6: the catalog the screens read
 * is the plugin's actions, `actions-catalog.ts`, one macro-action each).
 */
function nextVersion(plugin: ServicePlugin): ServicePlugin {
  const [first, ...others] = plugin.actions ?? [];
  const [tool] = plugin.tools;
  return {
    ...plugin,
    version: '99.0.0',
    actions: [first!, ...others, { ...first!, id: ADDED, label: 'Read later things' }],
    // Every action is one a tool may reach (the registry checks it).
    toolActions: {
      ...plugin.toolActions,
      [tool!.name]: [...(plugin.toolActions?.[tool!.name] ?? []), ADDED],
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
