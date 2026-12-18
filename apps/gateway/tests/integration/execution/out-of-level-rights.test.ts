/**
 * A 5.x label right outside the label's level never lets a call pass (Refacto, 2026-12-20).
 *
 * The preview of a label shows the rights its level decides (`level_scope`), while a mission's
 * lines are the label's stored rights as they are (`label_rights`): nothing bounds them to the
 * level at save on a 5.x plugin. This test stores, on a label of a plugin's grant level, every
 * right of its catalog, then runs each sample call of the plugin through the resource and risk
 * stages twice: with every right, and with the label's level only. A call allowed with every
 * right and refused at the level would be a right the owner does not see in the preview
 * letting something pass. On an account sorted by labels, a slice that names no resource goes
 * to the root label alone, never to every holding (`candidateHoldings`), so it holds. An SDK 6
 * plugin (vercel since 6.0.0, supabase since 8.0.0) is not here: its labels refuse at save a right of another type
 * (`wrong-type`, risk model §4.7).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Resource } from '@vaubaan/plugin-sdk';
import type { MissionPolicyEntry } from '@vaubaan/shared';

import { enumerateCatalog } from '../../../src/lib/missions/catalog-view';
import { levelScopeOf } from '../../../src/server/accounts/level-scope';
import type { GatewayRoot } from '../../../src/server/compose/root';
import { loadMissionContext } from '../../../src/server/execution/mission-context';
import { createResourceStage } from '../../../src/server/execution/resource-stage';
import { createRiskStage } from '../../../src/server/execution/risk-stage';
import type { CallRequest } from '@vaubaan/gateway-core';
import { seedAccount } from '../../support/missions/testing';
import { levelOfService } from '../../support/store/labels';
import { sortInto } from '../missions/labelled';
import { buildTestRoot, seedInstance, type SeededInstance } from '../missions/support';

/**
 * The 5.x plugins of the repository whose labels sit on one level below root and whose catalog
 * holds rights outside it: google-calendar, since supabase is SDK 6 (8.0.0). The other 5.x
 * plugins of one level below root (caldav, gmail, google-drive, onedrive) hold none outside it.
 */
const SERVICES = ['google-calendar'] as const;

describe('a 5.x label right outside its level', () => {
  let root: GatewayRoot;
  let seeded: SeededInstance;

  beforeEach(async () => {
    root = await buildTestRoot();
    seeded = await seedInstance(root);
  });
  afterEach(async () => {
    await root.close();
  });

  for (const service of SERVICES) {
    it(`${service}: never lets a sample call pass that the label's level refuses`, async () => {
      const plugin = root.registry.require(service).plugin;
      expect(plugin.parts, 'a 5.x plugin').toBeUndefined();
      const samples = Object.entries(plugin.examples ?? {}).flatMap(([tool, list]) =>
        list.filter((s) => s.expectDenied !== true).map((s) => ({ tool, sample: s })),
      );
      const resources = new Map<string, Resource>();
      for (const { sample } of samples)
        for (const r of sample.resources ?? []) resources.set(r.ref, r);
      const { account } = await seedAccount(root.store, {
        service,
        firstUserId: seeded.ada.id,
        displayName: `${service} samples`,
        resources: [...resources.values()].map((r) => ({
          ref: r.ref,
          displayName: r.displayName,
          env: (r as { env?: string }).env ?? null,
        })),
      });

      const level = levelOfService(root.registry, service).level;
      if (level === undefined) throw new Error(`${service}: one grant level expected`);
      const risks = enumerateCatalog(plugin.catalog);
      const scope = new Set(levelScopeOf(plugin, risks)[level] ?? []);
      const outside = risks.filter((r) => !scope.has(r.risk_id));
      expect(outside.length, 'the catalog has rights outside the level').toBeGreaterThan(0);
      const lines = (ids: readonly string[]): MissionPolicyEntry[] =>
        ids.map((risk_id) => ({ risk_id, quota: 1000, gate: 'auto' }));

      const write = (ids: readonly string[]) =>
        sortInto(root, account, { work: { when: ['name *'], with: { policy: lines(ids) } } });
      write(risks.map((r) => r.risk_id));
      const issued = await root.missions.service.issue(seeded.ada, {
        name: `${service} out of level`,
        accounts: [{ account_id: account.id, labels: ['work'] }],
      });
      if (!issued.ok) throw new Error(`${service}: mission refused`);
      // Every right, out of the level included, is a line of the mission.
      expect(issued.mission.lines.map((l) => l.riskId)).toEqual(
        expect.arrayContaining(outside.map((r) => r.risk_id)),
      );

      const verified = await root.missions.service.verifyToken(issued.token.secret);
      if (verified.outcome !== 'verified') throw new Error('token');
      const resourceStage = createResourceStage({
        registry: root.registry,
        accounts: root.store.accounts,
      });
      const riskStage = createRiskStage({ registry: root.registry, accounts: root.store.accounts });
      const passing = async (): Promise<Set<string>> => {
        const mission = await root.store.missions.getById(issued.mission.id);
        if (!mission) throw new Error('mission');
        const ctx = await loadMissionContext(
          root.store,
          mission,
          verified.token,
          [],
          (id) => root.registry.get(id)?.plugin ?? null,
        );
        const passed = new Set<string>();
        for (const { tool, sample } of samples) {
          const call = {
            tool,
            args: sample.args,
            agent_label: null,
            client: { ip: null },
          } as unknown as CallRequest;
          const resolved = await resourceStage.resolve(ctx, call);
          if (!resolved.ok) continue;
          const verdict = await riskStage.evaluate(ctx, call, resolved.target);
          if (verdict.kind !== 'deny') passed.add(`${tool} ${JSON.stringify(sample.args)}`);
        }
        return passed;
      };

      const withEvery = await passing();
      write([...scope]);
      const atLevel = await passing();
      expect(withEvery.size, 'some sample calls pass').toBeGreaterThan(0);
      expect([...withEvery].filter((call) => !atLevel.has(call))).toEqual([]);
    });
  }
});
