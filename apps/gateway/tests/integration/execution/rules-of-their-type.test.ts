/**
 * A rule catches only resources of its label's type, whatever its conditions (risk model §4.7),
 * on every plugin, whatever the 5.x `paths.grant` it still declares (Lot 7, step 17b, point 3).
 * Vercel and Railway hold labels of two types, projects and environments, but declared one level
 * in `paths.grant`: the placement then read the rules untyped, so a project label's rule
 * (`name *`) caught the environments too, and a call a mission held was refused.
 *
 * Over the real composition root, the store's sorting and the real plugins, as an agent's call
 * is decided (`loadMissionContext` then the risk stage):
 *
 *   - a call the mission holds on an environment passes, though a higher project rule matches its
 *     name (Vercel's deploy to production, Railway's redeploy);
 *   - nothing widens: a project named like an environment, matched first by the environment
 *     label's rule, stays in its own type's label, and the environment label gives it nothing;
 *     the environment label reaches only the environments its rule caught.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { CallRequest, CallVerdict } from '@vaubaan/gateway-core';
import { environmentResources } from '@vaubaan/plugin-railway';

import type { GatewayRoot } from '../../../src/server/compose/root';
import { loadMissionContext } from '../../../src/server/execution/mission-context';
import { createRiskStage } from '../../../src/server/execution/risk-stage';
import { DAY_SECONDS } from '../../../src/lib/labels/rights';
import type { AccountRecord } from '../../../src/server/store/types';
import { seedAccount } from '../../support/missions/testing';
import { ADA, buildTestRoot, seedInstance, type SeededInstance } from '../missions/support';

const right = { gate: 'auto' as const, quota: 50, periodSeconds: DAY_SECONDS };

interface TypedLabel {
  readonly name: string;
  readonly level: string;
  readonly glob: string;
  readonly rights: readonly string[];
}

describe('a rule catches only resources of its label type', () => {
  let root: GatewayRoot;
  let seeded: SeededInstance;

  beforeEach(async () => {
    root = await buildTestRoot();
    seeded = await seedInstance(root, ADA.issuer);
  });
  afterEach(async () => {
    await root.close();
  });

  /** The account's labels in this order, each with one rule `name <glob>` and its rights. */
  const sort = (account: Pick<AccountRecord, 'id'>, labels: readonly TypedLabel[]) => {
    root.store.accountSorting.replaceSorting(account.id, {
      labels: labels.map((l) => ({ name: l.name, level: l.level })),
      rules: labels.map((l) => ({
        label: l.name,
        operator: 'or' as const,
        conditions: [{ field: 'name', glob: l.glob, negated: false }],
      })),
      rights: labels.flatMap((l) =>
        l.rights.map((riskId) => ({ label: l.name, riskId, ...right })),
      ),
    });
  };

  /** How the gateway decides this call of a mission picking `labels` on the account. */
  const decide = async (
    account: Pick<AccountRecord, 'id'>,
    labels: readonly string[],
    tool: string,
    args: Record<string, unknown>,
  ): Promise<CallVerdict> => {
    const issued = await root.missions.service.issue(seeded.ada, {
      name: `Picks ${labels.join(', ')}`,
      accounts: [{ account_id: account.id, labels: [...labels] }],
    });
    if (!issued.ok) throw new Error(`mission refused: ${JSON.stringify(issued)}`);
    const token = {
      id: 't',
      prefix: 'p',
      holder: { kind: 'member' as const, userId: seeded.ada.id },
    };
    const ctx = await loadMissionContext(
      root.store,
      issued.mission,
      token as never,
      [],
      (service) => root.registry.get(service)?.plugin ?? null,
    );
    const target = ctx.accounts.find((a) => a.id === account.id);
    if (!target) throw new Error('account not in the mission');
    const risks = createRiskStage({ registry: root.registry, accounts: root.store.accounts });
    return risks.evaluate(ctx, { tool, args } as CallRequest, { account: target, resource: null });
  };

  describe('Vercel: projects and their environments', () => {
    const discover = async (projects: readonly { id: string; name: string }[]) => {
      await root.store.accounts.syncDiscoveredResources(seeded.vercel.account.id, [
        { ref: 'team_acme', displayName: 'acme', serviceLabel: null, level: 'team' },
        ...projects.flatMap((p) => [
          {
            ref: p.id,
            displayName: p.name,
            serviceLabel: null,
            level: 'project',
            parentRef: 'team_acme',
          },
          ...['production', 'preview', 'development'].map((env) => ({
            ref: `${p.id}:${env}`,
            displayName: env,
            serviceLabel: null,
            level: 'environment',
            parentRef: p.id,
          })),
        ]),
      ]);
    };

    it('deploys to production on the environment label the mission picks, though a project rule above matches its name', async () => {
      await discover([{ id: 'prj_web', name: 'web' }]);
      const account = seeded.vercel.account;
      sort(account, [
        { name: 'projects', level: 'project', glob: '*', rights: ['vercel.read-project'] },
        { name: 'prod', level: 'environment', glob: 'production', rights: ['vercel.deploy'] },
      ]);
      const verdict = await decide(account, ['prod'], 'vercel__deploy_to_vercel', {
        projectId: 'prj_web',
      });
      expect(verdict.kind).toBe('allow');
    });

    it('widens nothing: a project named production stays in the project label, and the environment label gives it nothing', async () => {
      await discover([{ id: 'prj_prod', name: 'production' }]);
      const account = seeded.vercel.account;
      sort(account, [
        { name: 'prod', level: 'environment', glob: 'production', rights: ['vercel.deploy'] },
        { name: 'projects', level: 'project', glob: '*', rights: ['vercel.read-project'] },
      ]);
      // The project's read is decided on the project: the mission picking prod alone is refused.
      const prodOnly = await decide(account, ['prod'], 'vercel__get_project', {
        projectId: 'prj_prod',
      });
      expect(prodOnly.kind).not.toBe('allow');
      // On the project label, where the project's rule put it, the same read passes.
      const projects = await decide(account, ['projects'], 'vercel__get_project', {
        projectId: 'prj_prod',
      });
      expect(projects.kind).toBe('allow');
    });

    it("widens nothing: the environment label reaches only the environments its rule caught, not the project's others", async () => {
      await discover([{ id: 'prj_web', name: 'web' }]);
      const account = seeded.vercel.account;
      sort(account, [
        {
          name: 'prod',
          level: 'environment',
          glob: 'production',
          rights: ['vercel.deploy', 'vercel.env-var-write'],
        },
        { name: 'projects', level: 'project', glob: '*', rights: ['vercel.read-project'] },
      ]);
      const write = (target: string) =>
        decide(account, ['prod'], 'vercel__upsert_env_var', {
          projectId: 'prj_web',
          key: 'K',
          value: 'v',
          target: [target],
        });
      expect((await write('production')).kind).toBe('allow');
      // Preview is an environment too, of the label's type, but no rule put it in `prod`.
      expect((await write('preview')).kind).not.toBe('allow');
    });

    it('a variable written with no target, or [], needs the right on every environment: a mission on preview alone is refused', async () => {
      await discover([{ id: 'prj_web', name: 'web' }]);
      const account = seeded.vercel.account;
      sort(account, [
        {
          name: 'preview',
          level: 'environment',
          glob: 'preview',
          rights: ['vercel.env-var-write'],
        },
        { name: 'projects', level: 'project', glob: '*', rights: ['vercel.env-var-fan-out'] },
      ]);
      const write = (target: Record<string, unknown>) =>
        decide(account, ['preview', 'projects'], 'vercel__upsert_env_var', {
          projectId: 'prj_web',
          key: 'K',
          value: 'v',
          ...target,
        });
      // The mission writes on preview, the one environment it holds.
      expect((await write({ target: ['preview'] })).kind).toBe('allow');
      // execute sends an absent or empty target as all three environments: production and
      // development are parts too, which the mission does not hold.
      expect((await write({})).kind).not.toBe('allow');
      expect((await write({ target: [] })).kind).not.toBe('allow');
    });
  });

  describe('Railway: projects and their environments', () => {
    const PROJECT = '00000000-0000-4000-8000-000000000001';
    const PROD = '00000000-0000-4000-8000-0000000000e1';
    const SERVICE = '00000000-0000-4000-8000-00000000000a';

    it('redeploys in production on the environment label the mission picks, though a project rule above matches its name', async () => {
      const railway = await seedAccount(root.store, {
        service: 'railway',
        firstUserId: seeded.ada.id,
        displayName: 'Acme Railway',
        resources: [],
      });
      await root.store.accounts.syncDiscoveredResources(railway.account.id, [
        { ref: 'ws', displayName: 'acme', serviceLabel: null, level: 'account' },
        { ref: PROJECT, displayName: 'api', serviceLabel: null, level: 'project', parentRef: 'ws' },
        // As Railway's discovery lists it: its name `api/production`, its field, its facts.
        ...environmentResources({
          id: PROJECT,
          name: 'api',
          environments: [{ id: PROD, name: 'production' }],
          services: [{ id: SERVICE, name: 'web' }],
        }).map((env) => ({
          ref: env.ref,
          displayName: env.displayName,
          serviceLabel: null,
          level: env.type ?? null,
          parentRef: PROJECT,
          fields: env.fields ?? null,
          metadata: env.metadata ?? null,
        })),
      ]);
      sort(railway.account, [
        // Railway decides nothing on a project: its label holds no right.
        { name: 'projects', level: 'project', glob: '*', rights: [] },
        { name: 'prod', level: 'environment', glob: '*/production', rights: ['railway.deploy'] },
      ]);
      const verdict = await decide(railway.account, ['prod'], 'railway__redeploy', {
        projectId: PROJECT,
        serviceId: SERVICE,
        environmentId: PROD,
      });
      expect(verdict, JSON.stringify(verdict)).toMatchObject({ kind: 'allow' });
    });
  });
});
