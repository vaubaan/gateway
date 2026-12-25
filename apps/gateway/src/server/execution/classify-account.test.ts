/**
 * The plugin sees the account's public form fields, its settings and the refs of its resources
 * the mission reaches (see docs/handbook/plugin-sdk.md), and nothing else: the SDK 6 split is
 * handed that view (`partsAccountOf`). fly is an SDK 6 plugin: a refused `fly__create_app` in a mission
 * that holds no root is one part on the account's root, the constant `account` when the
 * account lists none, whatever its fields.
 */
import type { CallRequest, MissionAccount, MissionContext } from '@vaubaan/gateway-core';
import flyPlugin from '@vaubaan/plugin-fly';
import { ACCOUNT_ROOT_REF, createRegistry } from '@vaubaan/plugin-sdk';
import supabasePlugin from '@vaubaan/plugin-supabase';
import { describe, expect, it } from 'vitest';

import { accountPublicFields } from '../accounts/mapping';
import type { AccountResourceRecord } from '../store/types';
import { missionResourceOf } from './mission-context';
import { createResourceStage, partsAccountOf } from './resource-stage';
import { createRiskStage } from './risk-stage';

const registry = createRegistry([flyPlugin]);

function account(publicFields?: Record<string, string>): MissionAccount {
  return {
    id: 'conn-fly',
    service: 'fly',
    display_name: 'Fly (vaubaan)',
    status: 'active',
    users: ['ada@example.com'],
    ...(publicFields ? { public_fields: publicFields } : {}),
  };
}

function context(conn: MissionAccount): MissionContext {
  return {
    mission: {
      id: 'm1',
      name: 'Create an app',
      status: 'active',
      creator_id: 'u1',
      expires_at: null,
      period: { kind: 'one-off' },
    },
    token: { id: 't1', prefix: 'p', holder: { kind: 'named', name: 'agent' } },
    accounts: [conn],
    resources: [],
    holdings: [{ id: 'set-1', account_id: conn.id, position: 1, resource_ids: [] }],
    policy: [],
    session: null,
  } as unknown as MissionContext;
}

const createApp: CallRequest = {
  tool: 'fly__create_app',
  args: { name: 'beta-gw', network: 'beta-net' },
  agent_label: null,
  client: { ip: null },
} as unknown as CallRequest;

async function refusal(conn: MissionAccount): Promise<{ code: string; parts: string[] }> {
  const ctx = context(conn);
  const resolved = await createResourceStage({
    registry,
    accounts: { listResources: async () => [] },
  }).resolve(ctx, createApp);
  if (!resolved.ok) throw new Error('resource stage refused');
  const verdict = await createRiskStage({ registry }).evaluate(ctx, createApp, resolved.target);
  if (verdict.kind !== 'deny') throw new Error(`expected a refusal, got ${verdict.kind}`);
  return {
    code: verdict.code,
    parts: (verdict.parts ?? []).map((p) => `${p.action} · ${p.resource}`),
  };
}

describe("the split is shown the account's public fields", () => {
  it("a refused creation is one part on the account's root, with its fields or without", async () => {
    for (const conn of [account({ org_slug: 'vaubaan' }), account()]) {
      expect(await refusal(conn)).toEqual({
        code: 'label-not-in-mission',
        parts: [`fly.app-create · ${ACCOUNT_ROOT_REF}`],
      });
    }
  });

  it('the view is the visible fields, the settings and the refs the mission reaches, nothing else', () => {
    const none = { resources: [] };
    expect(partsAccountOf(account({ org_slug: 'vaubaan' }), none)).toEqual({
      fields: { org_slug: 'vaubaan' },
      settings: {},
      reached: [],
    });
    expect(partsAccountOf(account(), none)).toEqual({ fields: {}, settings: {}, reached: [] });
    expect(
      partsAccountOf({ ...account(), settings: { image_prefixes: 'ghcr.io/acme' } }, none),
    ).toEqual({
      fields: {},
      settings: { image_prefixes: 'ghcr.io/acme' },
      reached: [],
    });
    // P923: the refs of this account's resources the mission reaches, another account's aside.
    const mission = {
      resources: [
        {
          id: 'conn-fly:acme-gw',
          account_id: 'conn-fly',
          service: 'fly',
          ref: 'acme-gw',
          displayName: 'acme-gw',
        },
        {
          id: 'conn-other:web',
          account_id: 'conn-other',
          service: 'fly',
          ref: 'web',
          displayName: 'web',
        },
      ],
    } as unknown as Pick<MissionContext, 'resources'>;
    expect(partsAccountOf(account(), mission).reached).toEqual(['acme-gw']);
  });

  it('only string fields of the stored metadata are public fields', () => {
    expect(
      accountPublicFields({
        metadata: {
          fields: { org_slug: 'vaubaan', n: 1 },
          account: 'x',
          credential_kind: 'api-key',
        },
      }),
    ).toEqual({ org_slug: 'vaubaan' });
    expect(accountPublicFields({ metadata: null })).toEqual({});
    expect(accountPublicFields({ metadata: { fields: ['org_slug'] } })).toEqual({});
  });
});

describe("the split is shown the account's settings at this call", () => {
  const resources = [
    { service: 'fly', ref: 'vaubaan', displayName: 'vaubaan', type: 'organization' },
    {
      service: 'fly',
      ref: 'acme-gw',
      displayName: 'acme-gw',
      type: 'app',
      parent: 'vaubaan',
      metadata: { app_id: 'app-acme', org_slug: 'vaubaan', network: 'acme-net' },
    },
  ];
  const deploy = (image: string, settings?: Record<string, string>) => {
    const view = partsAccountOf(
      {
        ...account({ org_slug: 'vaubaan' }),
        ...(settings ? { settings } : {}),
      },
      { resources: [] },
    );
    const out = flyPlugin.parts?.(
      'fly__deploy_image',
      { app: 'acme-gw', machine_id: 'm1', image },
      resources,
      view,
    );
    return out !== undefined && 'declined' in out ? out.declined : null;
  };
  const added = `ghcr.io/acme/app@sha256:${'a'.repeat(64)}`;
  const removed = `ghcr.io/vaubaan/gateway@sha256:${'a'.repeat(64)}`;

  it('a prefix just added is accepted and one just removed is refused, with no refresh', () => {
    expect(deploy(added)).toMatch(/is not an image this account may run/);
    expect(deploy(removed)).toBeNull();
    const changed = { image_prefixes: 'ghcr.io/acme/app' };
    expect(deploy(added, changed)).toBeNull();
    expect(deploy(removed, changed)).toMatch(/is not an image this account may run/);
  });
});

/**
 * P923 (threat model A51): the split is told which of the account's resources the mission
 * reaches (`PartsAccount.reached`), so a call by name resolves among those first. Supabase, on an
 * account listing a project `shop` in the mission and another `shop` outside it, one `blog` and
 * two `news` outside. A name no mission project bears is refused word for word as a name nowhere;
 * only what the request cites differs: the one project outside bearing it, else the name.
 */
describe('the split is shown which resources the mission reaches', () => {
  const supabase = createRegistry([supabasePlugin]);
  const conn: MissionAccount = { ...account(), id: 'conn-sb', service: 'supabase' };
  const REF_IN = 'aaaaaaaaaaaaaaaaaaaa';
  const REF_OUT = 'bbbbbbbbbbbbbbbbbbbb';
  const record = (ref: string, displayName: string, level: string, parentRef: string | null) =>
    ({
      id: `conn-sb:${ref}`,
      accountId: 'conn-sb',
      ref,
      labels: [],
      serviceLabel: null,
      level,
      parentRef,
      fields: null,
      displayName,
      discoveredAt: '2026-12-25T00:00:00Z',
    }) as unknown as AccountResourceRecord;
  const listed = [
    record('org', 'Acme', 'account', null),
    record(REF_IN, 'shop', 'project', 'org'),
    record(REF_OUT, 'shop', 'project', 'org'),
    record('cccccccccccccccccccc', 'blog', 'project', 'org'),
    record('dddddddddddddddddddd', 'news', 'project', 'org'),
    record('eeeeeeeeeeeeeeeeeeee', 'news', 'project', 'org'),
  ];
  const ctx = {
    ...context(conn),
    resources: [missionResourceOf(conn, listed[1]!)],
  } as MissionContext;
  const resolve = (projectRef: string) =>
    createResourceStage({
      registry: supabase,
      accounts: { listResources: async () => listed },
    }).resolve(ctx, {
      ...createApp,
      tool: 'supabase__get_project',
      args: { project_ref: projectRef },
    });

  it("lands a call by the mission's name on the mission's project, the twin outside aside", async () => {
    const resolved = await resolve('shop');
    expect(resolved.ok && resolved.target.resource?.ref).toBe(REF_IN);
  });

  it('refuses a name only projects outside the mission bear as a name the account does not list', async () => {
    const refused = async (projectRef: string) => {
      const resolved = await resolve(projectRef);
      if (resolved.ok || !('refusal' in resolved))
        throw new Error(`expected a refusal of ${projectRef}`);
      return resolved;
    };
    const nowhere = await refused('wiki');
    const one = await refused('blog');
    const two = await refused('news');
    expect(one.refusal).toEqual(nowhere.refusal);
    expect(two.refusal).toEqual(nowhere.refusal);
    expect(nowhere.cited).toEqual({ type: 'project', ref: 'wiki' });
    expect(two.cited).toEqual({ type: 'project', ref: 'news' });
    // The person answering the request is shown the one project of that name.
    expect(one.cited).toEqual({ type: 'project', ref: 'cccccccccccccccccccc' });
  });
});
