/**
 * A value no resource of the account carries is answered as a resource the account lists
 * outside the mission (intent "Read a code and a hint when a plugin declines to split my
 * agent's call"; decision P852, option B, the owner, 2026-12-21; Refacto).
 *
 * Through the real execution door and the real Fly plugin, which declines an app the account
 * does not list with `unknownResource`. The account lists two apps; the label `held` holds
 * `web`, the label `other` holds `api`, and the mission picks `held`. The same call names `api`
 * (listed, outside the mission) and `ghost` (listed nowhere):
 *
 *   - both are refused `label-not-in-mission`, never a protocol error without a code;
 *   - the whole refusal is the same byte for byte, the request's id aside: each raised one
 *     "reach this resource" citing the ref the call gave (intent "Ask for a resource my agent's
 *     mission does not reach without telling it whether the resource exists");
 *   - neither carries the ref nor the label, in a field or in the hint; the account and the
 *     resources the mission reaches are the same;
 *   - the record of each call keeps the ref the agent gave.
 */
import { NOT_REACHED, type CallAuditEntry } from '@vaubaan/gateway-core';
import { APP_TYPE, flyPlugin, ORGANIZATION_TYPE } from '@vaubaan/plugin-fly';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { catalogOfPlugin } from '../../../src/server/accounts/actions-catalog';
import { serializeSecret } from '../../../src/server/accounts';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import { citedBy, refusalShape } from '../../support/requests/rig';
import { rightsAtTrustLevels, sortAccount } from '../../support/store/labels';

const ORG = 'acme';
const TOKEN = 'FlyV1 fm2_0123456789abcdefghijklmnop';

describe('a value the account lists nowhere, answered as a resource outside the mission', () => {
  let instance: ExecutionInstance;
  let accountId: string;
  let mission: IssuedMission;

  beforeEach(async () => {
    instance = await executionInstance({ plugins: [flyPlugin] });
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
      'fly.read-app': 'autonomous',
      'fly.read-runtime': 'autonomous',
      'fly.read-secret-names': 'autonomous',
      'fly.read-logs': 'autonomous',
    });
    sortAccount(instance.root.store, accountId, {
      labels: {
        held: { when: ['name web'], rights, level: APP_TYPE },
        other: { when: ['name api'], rights, level: APP_TYPE },
      },
    });
    const issued = await instance.root.missions.service.issue(instance.ada, {
      name: 'Holds web',
      accounts: [{ account_id: accountId, labels: ['held'] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    mission = { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix };
  });
  afterEach(async () => {
    await instance.close();
  });

  const refusalOf = (body: RpcBody): Record<string, unknown> => {
    expect(body.error?.data, JSON.stringify(body)).toBeDefined();
    return body.error!.data as Record<string, unknown>;
  };

  async function recordedRefs(): Promise<(string | null)[]> {
    const records = (await instance.root.store.audit.list({
      missionId: mission.mission.id,
      kind: 'call',
    })) as unknown as CallAuditEntry[];
    return records.map((entry) => entry.resource_ref);
  }

  it('answers a value no resource carries as one outside the mission: same refusal byte for byte, no ref, no label', async () => {
    const outsideBody = await instance.call(mission, 'fly__get_app', { app: 'api' });
    const unknownBody = await instance.call(mission, 'fly__get_app', { app: 'ghost' });
    const outside = refusalOf(outsideBody);
    const unknown = refusalOf(unknownBody);

    for (const refusal of [outside, unknown]) {
      expect(refusal.code).toBe('label-not-in-mission');
      expect(refusal).not.toHaveProperty('cited_ref');
      expect(refusal).not.toHaveProperty('label');
      expect(String(refusal.hint).startsWith(NOT_REACHED)).toBe(true);
      expect(JSON.stringify(refusal)).not.toMatch(/\bapi\b|ghost|"other"|label "/);
    }
    expect(unknown.account).toEqual(outside.account);
    expect(unknown.allowed_resources).toEqual(outside.allowed_resources);
    expect(unknown.doc_url).toBe(outside.doc_url);

    // The same refusal, its last sentence and request URL included, the request's id aside.
    expect(refusalShape(unknownBody)).toBe(refusalShape(outsideBody));
    expect(await citedBy(instance.root.store, outsideBody)).toEqual({ type: APP_TYPE, ref: 'api' });
    expect(await citedBy(instance.root.store, unknownBody)).toEqual({
      type: APP_TYPE,
      ref: 'ghost',
    });

    // The record of each call keeps the ref the agent gave.
    expect((await recordedRefs()).sort()).toEqual(['api', 'ghost']);
  });

  it('answers it with a code, never a protocol error that carries the reason alone', async () => {
    const body = await instance.call(mission, 'fly__get_app', { app: 'ghost' });
    expect(body.error?.data?.code).toBe('label-not-in-mission');
    expect(String(body.error?.message)).not.toMatch(/is not a known/);
  });
});
