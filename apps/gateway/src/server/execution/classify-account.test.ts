/**
 * The plugin sees the account's public form fields and its settings (see
 * docs/handbook/plugin-sdk.md), and nothing else: the 5.x classifier and the SDK 6 split
 * are handed the same view. fly is an SDK 6 plugin: a refused `fly__create_app` in a mission
 * that holds no root is one part on the account's root, the constant `account` when the
 * account lists none, whatever its fields.
 */
import type { CallRequest, MissionAccount, MissionContext } from '@vaubaan/gateway-core';
import flyPlugin from '@vaubaan/plugin-fly';
import { ACCOUNT_ROOT_REF, createRegistry } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { accountPublicFields } from '../accounts/mapping';
import { classifyAccountOf, createResourceStage, partsAccountOf } from './resource-stage';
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

describe("the classifier is shown the account's public fields", () => {
  it("a refused creation is one part on the account's root, with its fields or without", async () => {
    for (const conn of [account({ org_slug: 'vaubaan' }), account()]) {
      expect(await refusal(conn)).toEqual({
        code: 'label-not-in-mission',
        parts: [`fly.app-create · ${ACCOUNT_ROOT_REF}`],
      });
    }
  });

  it('the view is the visible fields and the settings, nothing else', () => {
    expect(partsAccountOf(account({ org_slug: 'vaubaan' }))).toEqual({
      fields: { org_slug: 'vaubaan' },
      settings: {},
    });
    expect(classifyAccountOf(account({ org_slug: 'vaubaan' }))).toEqual({
      fields: { org_slug: 'vaubaan' },
      settings: {},
    });
    expect(classifyAccountOf(account())).toEqual({ fields: {}, settings: {} });
    expect(
      classifyAccountOf({ ...account(), settings: { image_prefixes: 'ghcr.io/acme' } }),
    ).toEqual({ fields: {}, settings: { image_prefixes: 'ghcr.io/acme' } });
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

describe("the classifier is shown the account's settings at this call", () => {
  const app = {
    service: 'fly',
    ref: 'acme-gw',
    displayName: 'acme-gw',
    env: 'prod',
    metadata: { app_id: 'app-acme', org_slug: 'vaubaan', network: 'acme-net' },
  };
  const deploy = (image: string, settings?: Record<string, string>) => {
    const view = classifyAccountOf({
      ...account({ org_slug: 'vaubaan' }),
      ...(settings ? { settings } : {}),
    });
    const out = flyPlugin.classify(
      'fly__deploy_image',
      { app: 'acme-gw', machine_id: 'm1', image },
      [app],
      view,
    );
    return 'denied' in out ? out.denied : null;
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
