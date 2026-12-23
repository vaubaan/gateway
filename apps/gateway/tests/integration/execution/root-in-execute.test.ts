/**
 * `execute` reads the account's root, whether or not the mission picks the root label
 * (intent "Let my agent act on what its mission holds even when the mission leaves the
 * account's root out"; guide plugin-sdk-6-porting, "The root"; Refacto, 2026-12-21).
 *
 * Through the real execution door and the real Fly plugin, whose `execute` is replaced by one
 * that records what it is handed and reaches nothing. The account lists its organization (the
 * root) and two apps under it; the label `apps` holds the apps. A mission picking `apps` and
 * not root:
 *
 *   - has its call on an app it holds accepted and run, and `execute` gets the organization in
 *     `ctx.root`, read from what the account lists;
 *   - never gets the root among `ctx.resources`, what the mission reaches;
 *   - still has a call acting on the root itself (listing the organization's apps) refused:
 *     the root carries no right for it, and `execute` is never run.
 *
 * A mission picking root as well gets the same `ctx.root`.
 */
import { APP_TYPE, flyPlugin, ORGANIZATION_TYPE } from '@vaubaan/plugin-fly';
import type { ExecuteContext, ServicePlugin } from '@vaubaan/plugin-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { catalogOfPlugin } from '../../../src/server/accounts/actions-catalog';
import { serializeSecret } from '../../../src/server/accounts';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
} from '../../support/execution/testing';
import { rightsAtTrustLevels, rightsOfType, sortAccount } from '../../support/store/labels';

const ORG = 'acme';
const TOKEN = 'FlyV1 fm2_0123456789abcdefghijklmnop';

describe("the account's root, handed to execute", () => {
  let instance: ExecutionInstance;
  let accountId: string;
  let handed: ExecuteContext[];

  beforeEach(async () => {
    handed = [];
    const recording: ServicePlugin = {
      ...flyPlugin,
      async execute(ctx, tool) {
        handed.push(ctx);
        return { content: [{ type: 'text', text: `ran ${tool}` }] };
      },
    };
    instance = await executionInstance({ plugins: [recording] });
    const account = await instance.root.store.accounts.create({
      service: 'fly',
      firstUserId: instance.ada.id,
      displayName: 'Fly acme',
      credential: serializeSecret({
        kind: 'api-key',
        fields: { api_token: TOKEN, org_slug: ORG },
        metadata: {},
      }),
      metadata: { fields: { org_slug: ORG } },
    });
    accountId = account.id;
    await instance.root.store.accounts.syncDiscoveredResources(accountId, [
      { ref: ORG, displayName: ORG, level: ORGANIZATION_TYPE, parentRef: null },
      ...['web', 'api'].map((name) => ({
        ref: name,
        displayName: name,
        level: APP_TYPE,
        parentRef: ORG,
      })),
    ]);
    const rights = rightsAtTrustLevels(catalogOfPlugin(instance.root.registry.get('fly')!.plugin), {
      'fly.read-org': 'autonomous',
      'fly.read-app': 'autonomous',
      'fly.read-runtime': 'autonomous',
      'fly.read-secret-names': 'autonomous',
      'fly.read-logs': 'autonomous',
      'fly.deploy': 'autonomous',
      'fly.machine-power': 'autonomous',
      'fly.scale': 'autonomous',
      'fly.volume-snapshot': 'autonomous',
      'fly.volume-backup-settings': 'autonomous',
      'fly.certificate-write': 'autonomous',
      'fly.machine-exec': 'autonomous',
    });
    // Root carries rights too: a refused root call is refused for the label, not for a right.
    sortAccount(instance.root.store, accountId, {
      labels: {
        apps: {
          when: ['name *'],
          rights: rightsOfType(rights, flyPlugin, APP_TYPE),
          level: APP_TYPE,
        },
      },
      account: rightsOfType(rights, flyPlugin, 'root'),
    });
  });
  afterEach(async () => {
    await instance.close();
  });

  async function picking(labels: readonly string[]): Promise<IssuedMission> {
    const issued = await instance.root.missions.service.issue(instance.ada, {
      name: `Picks ${labels.join(', ')}`,
      accounts: [{ account_id: accountId, labels: [...labels] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    return { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix };
  }

  it('runs a call on an app the mission holds without root, execute reading the root', async () => {
    const mission = await picking(['apps']);
    const answer = await instance.call(mission, 'fly__get_app', { app: 'web' });
    expect(answer.error).toBeUndefined();
    expect(handed).toHaveLength(1);
    const [ctx] = handed;
    expect(ctx?.root).toMatchObject({ ref: ORG, type: ORGANIZATION_TYPE });
    // Read only: the root is not what the mission reaches.
    expect(ctx?.resources.map((r) => r.ref).sort()).toEqual(['api', 'web']);
  });

  it('still refuses a call acting on the root itself, and never runs it', async () => {
    const mission = await picking(['apps']);
    const refused = await instance.call(mission, 'fly__list_apps', {});
    expect(refused.error).toBeDefined();
    expect(handed).toEqual([]);
  });

  it('hands the same root to a mission that picks root as well', async () => {
    const mission = await picking(['apps', '*root']);
    const listed = await instance.call(mission, 'fly__list_apps', {});
    expect(listed.error).toBeUndefined();
    expect(handed[0]?.root).toMatchObject({ ref: ORG, type: ORGANIZATION_TYPE });
    expect(handed[0]?.resources.map((r) => r.ref)).toContain(ORG);
  });
});
