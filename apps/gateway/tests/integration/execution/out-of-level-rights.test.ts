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
 *
 * Since lot 8b ported google-calendar, no 5.x plugin of the repository holds a right outside its
 * level: the test runs on `legacy`, a small 5.x plugin written here (Refacto, 2026-12-21). The
 * guarantee matters while the 5.x code is in the gateway and such rights exist on the gateways;
 * the test goes with the removal of the 5.x path (lot 7, step 9), not before.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createRegistry,
  definePlugin,
  type Resource,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';
import { apiKeyCredentialFixture } from '@vaubaan/plugin-sdk/testing';
import { parseSlice } from '@vaubaan/policy-engine';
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
import { SHIPPED_PLUGINS } from '../../../src/server/compose/shipped-plugins';

const LEGACY = 'legacy';
const VECTOR = {
  reversibility: 'reversible',
  blast: 'single',
  data: 'data',
  cost: 'free',
  visibility: 'internal',
} as const;

/**
 * A 5.x plugin as google-calendar was before its port: labels on its calendars, one level
 * below root, and a catalog holding a right outside it (`legacy.profile`, on the account).
 */
function legacyPlugin(): ServicePlugin {
  const tool = (name: string, description: string) => ({
    name: `${LEGACY}__${name}`,
    description,
    inputSchema: { type: 'object' as const, properties: { calendar: { type: 'string' } } },
  });
  const calendar: Resource = { service: LEGACY, ref: 'team', displayName: 'Team' };
  return definePlugin({
    id: LEGACY,
    displayName: 'Legacy',
    version: '0.0.1',
    description: 'A 5.x fixture: a right outside its level.',
    tools: [
      tool('read', 'Read the events of a calendar.'),
      tool('write', 'Write an event of a calendar.'),
      tool('whoami', 'The account behind the account.'),
    ],
    paths: {
      root: { word: { one: 'account', other: 'accounts' } },
      levels: [{ entity: 'calendar', word: { one: 'calendar', other: 'calendars' } }],
      grant: ['calendar'],
      userLabels: [{ level: 'calendar', byHand: true }],
      ruleCanName: ['calendar'],
    },
    dataModel: {
      service: LEGACY,
      planes: [
        {
          slug: 'calendar',
          entities: [
            { name: 'calendar', parent: null, cardinalities: ['one'], description: 'A calendar.' },
            {
              name: 'event',
              parent: 'calendar',
              cardinalities: ['one', 'unbounded'],
              description: 'An event.',
            },
            { name: 'account', parent: null, cardinalities: ['one'], description: 'The account.' },
          ],
        },
      ],
    },
    catalog: {
      service: LEGACY,
      risks: [
        {
          id: `${LEGACY}.read`,
          label: 'Read events',
          reason: 'Reads.',
          matches: `${LEGACY}.calendar[**].event[**].R`,
          vector: VECTOR,
        },
        {
          id: `${LEGACY}.write`,
          label: 'Write an event',
          reason: 'Reversible edit.',
          matches: `${LEGACY}.calendar[**].event[**].W`,
          vector: VECTOR,
        },
        {
          id: `${LEGACY}.profile`,
          label: 'Read the account profile',
          reason: 'Account-level read, outside the calendar level.',
          matches: `${LEGACY}.account.profile.R`,
          vector: VECTOR,
        },
        {
          id: `${LEGACY}.uncategorized-write`,
          label: 'Uncategorized write',
          reason: 'Catch-all.',
          matches: `${LEGACY}.**.W`,
          fallback: true,
          levels: ['calendar'],
          vector: { ...VECTOR, reversibility: 'costly', blast: 'env' },
        },
      ],
      macro_actions: [
        {
          id: 'profile',
          label: 'Profile',
          level: 'root',
          description: 'Read the account profile.',
          entries: [
            {
              risk_id: `${LEGACY}.profile`,
              quota: 100,
              rate_limit: { max: 60, window_seconds: 60 },
            },
          ],
        },
        {
          id: 'read',
          label: 'Read',
          level: 'calendar',
          description: 'Read events.',
          entries: [
            { risk_id: `${LEGACY}.read`, quota: 100, rate_limit: { max: 60, window_seconds: 60 } },
          ],
        },
        {
          id: 'change',
          label: 'Change',
          level: 'calendar',
          description: 'Write events.',
          entries: [
            { risk_id: `${LEGACY}.write`, quota: 100, rate_limit: { max: 60, window_seconds: 60 } },
          ],
        },
      ],
    },
    credential: apiKeyCredentialFixture([{ name: 'token', label: 'Token', secret: true }]),
    classify(name, args, resources) {
      const known = resources.some((r) => r.service === LEGACY && r.ref === args.calendar);
      switch (name) {
        case `${LEGACY}__whoami`:
          return { slices: [parseSlice(`${LEGACY}.account.profile.R`)] };
        case `${LEGACY}__read`:
          if (!known) return { denied: 'unknown calendar' };
          return {
            slices: [parseSlice(`${LEGACY}.calendar[${String(args.calendar)}].event[*].R`)],
          };
        case `${LEGACY}__write`:
          if (!known) return { denied: 'unknown calendar' };
          return {
            slices: [parseSlice(`${LEGACY}.calendar[${String(args.calendar)}].event[*].W`)],
          };
        default:
          return { denied: `unknown tool ${name}` };
      }
    },
    examples: {
      [`${LEGACY}__read`]: [{ args: { calendar: 'team' }, resources: [calendar] }],
      [`${LEGACY}__write`]: [{ args: { calendar: 'team' }, resources: [calendar] }],
      [`${LEGACY}__whoami`]: [{ args: {}, resources: [calendar] }],
    },
    async execute(_ctx, name, args) {
      return { content: [{ type: 'text', text: JSON.stringify({ tool: name, args }) }] };
    },
    async discoverResources() {
      return [];
    },
  });
}

/** The 5.x plugins whose labels sit on one level below root and hold rights outside it. */
const SERVICES = [LEGACY] as const;

describe('a 5.x label right outside its level', () => {
  let root: GatewayRoot;
  let seeded: SeededInstance;

  beforeEach(async () => {
    root = await buildTestRoot({
      deps: { buildRegistry: async () => createRegistry([...SHIPPED_PLUGINS, legacyPlugin()]) },
    });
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
