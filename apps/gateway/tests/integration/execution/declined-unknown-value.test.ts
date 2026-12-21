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
 *   - the hint reads the same up to its last sentence: `api` raised "add this label", `ghost`
 *     raised nothing (no resource to ask for). That sentence, and with it `request_id` and
 *     `request_url`, are the same only with the request model of the next commit, which
 *     raises one request for both (intent "Ask for a resource my agent's mission does not
 *     reach without telling it whether the resource exists"): not asserted here;
 *   - neither carries the ref nor the label, in a field or in the hint; the account and the
 *     resources the mission reaches are the same;
 *   - the record of each call keeps the ref the agent gave.
 */
import { NOT_REACHED, REACHER_MAY_ADD, type CallAuditEntry } from '@vaubaan/gateway-core';
import { APP_TYPE, flyPlugin, ORGANIZATION_TYPE } from '@vaubaan/plugin-fly';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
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
    const rights = rightsAtTrustLevels(instance.root.registry.get('fly')!.plugin.catalog, {
      observe: 'autonomous',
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

  it('answers a value no resource carries as one outside the mission: same code and hint, no ref, no label', async () => {
    const outside = refusalOf(await instance.call(mission, 'fly__get_app', { app: 'api' }));
    const unknown = refusalOf(await instance.call(mission, 'fly__get_app', { app: 'ghost' }));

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

    // The same hint up to its last sentence, the request's, which only the next commit makes
    // the same: `ghost` asks nothing yet, `api` raised "add this label".
    const unknownHint = String(unknown.hint);
    expect(unknownHint.endsWith(` ${REACHER_MAY_ADD}`)).toBe(true);
    const context = unknownHint.slice(0, -REACHER_MAY_ADD.length);
    expect(String(outside.hint).startsWith(context)).toBe(true);
    expect(String(outside.hint).slice(context.length)).toMatch(/^A request .* was raised: give /);

    // The record of each call keeps the ref the agent gave.
    expect((await recordedRefs()).sort()).toEqual(['api', 'ghost']);
  });

  it('answers it with a code, never a protocol error that carries the reason alone', async () => {
    const body = await instance.call(mission, 'fly__get_app', { app: 'ghost' });
    expect(body.error?.data?.code).toBe('label-not-in-mission');
    expect(String(body.error?.message)).not.toMatch(/is not a known/);
  });
});
