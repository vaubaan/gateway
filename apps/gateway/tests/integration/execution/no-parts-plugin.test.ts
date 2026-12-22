/**
 * A plugin that does not split its calls into parts (an SDK 5.x shape: `classify`, no `parts`,
 * no resource types), after the 5.x decision path left the gateway (lot 7, step 17a): every
 * call of it is declined `call-declined` with one fixed reason, `NO_PARTS_PLUGIN_REASON`, the
 * same whatever the call names (P852), audited, counted nowhere, never sent; the operator is
 * warned once per plugin that such a plugin is loaded. Transitional: the contract loses
 * `classify` at step 17b, and this case with it.
 *
 * The fixture is compose's `fiveXPlugin` (`acme`, SDK 5.x shape), beside the SDK 6 Depot.
 */
import {
  NO_PARTS_PLUGIN_REASON,
  REFUSAL_RPC_CODE,
  type CallAuditEntry,
} from '@vaubaan/gateway-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import type { AccountRecord } from '../../../src/server/store/types';
import { fiveXPlugin } from '../../support/compose/testing';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
} from '../../support/execution/testing';
import { heldBy } from '../../support/store/labels';

const READ = 'acme.read-things';
const TOOL = 'acme__list_things';

describe('a plugin with no parts(), after the 5.x path left', () => {
  let instance: ExecutionInstance;
  let acme: AccountRecord;
  let mission: IssuedMission;
  const logs: string[] = [];

  beforeEach(async () => {
    logs.length = 0;
    instance = await executionInstance({
      plugins: [fiveXPlugin()],
      deps: { logWrite: (_level, text) => logs.push(text) },
    });
    const { root, ada } = instance;
    acme = await root.store.accounts.create({
      service: 'acme',
      firstUserId: ada.id,
      displayName: 'Acme main',
      credential: serializeSecret({ kind: 'api-key', fields: { api_key: 'k' }, metadata: {} }),
    });
    await root.store.accounts.syncDiscoveredResources(acme.id, [
      { ref: 'main', displayName: 'main', level: 'space' },
      { ref: 'other', displayName: 'other', level: 'space' },
    ]);
    const issued = await root.missions.service.issue(ada, {
      name: 'Acme',
      accounts: [heldBy(root.store, acme.id, ['main'], { [READ]: 'auto' })],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    mission = { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix };
  });
  afterEach(() => instance.close());

  it('declines every call call-declined with one fixed reason, whatever it names, audited, counted nowhere', async () => {
    const answers = [];
    // A space the mission reaches, one the account lists outside it, one that exists nowhere.
    for (const space of ['main', 'other', 'nowhere']) {
      const body = await instance.call(mission, TOOL, { space });
      expect(body.result).toBeUndefined();
      expect(body.error?.code).toBe(REFUSAL_RPC_CODE);
      expect(body.error?.data).toMatchObject({
        code: 'call-declined',
        reason: NO_PARTS_PLUGIN_REASON,
      });
      // The answer names nothing the call named ('main' is also in the account's name).
      if (space !== 'main') expect(JSON.stringify(body)).not.toContain(space);
      answers.push(JSON.stringify(body.error));
    }
    // P852: the three answers are one, byte for byte.
    expect(new Set(answers).size).toBe(1);

    const entries = (await instance.root.store.audit.list({
      missionId: mission.mission.id,
      kind: 'call',
    })) as unknown as CallAuditEntry[];
    expect(entries).toHaveLength(3);
    for (const entry of entries) {
      expect(entry).toMatchObject({
        decision: 'refused',
        refusal_code: 'call-declined',
        tool: TOOL,
        account_id: acme.id,
        risks_touched: [],
        remaining_budget: null,
      });
      // The record keeps the hint, which carries the fixed reason as it is.
      expect(entry.refusal_reason).toContain(NO_PARTS_PLUGIN_REASON);
    }
    // No budget line moved.
    const missionLog = await instance.root.store.missionLogs.getByMission(mission.mission.id);
    const counters = missionLog
      ? await instance.root.store.missionLogs.counters(missionLog.id)
      : [];
    expect(counters.reduce((sum, c) => sum + c.consumed, 0)).toBe(0);
  });

  it('warns the operator once per plugin that a plugin with no parts() is loaded', async () => {
    await instance.call(mission, TOOL, { space: 'main' });
    await instance.call(mission, TOOL, { space: 'other' });
    const warned = logs
      .map((text) => JSON.parse(text) as Record<string, unknown>)
      .filter(
        (entry) => entry.msg === 'a plugin with no parts() is loaded: its calls are declined',
      );
    expect(warned).toHaveLength(1);
    expect(warned[0]).toMatchObject({ level: 'warn', plugin: 'acme' });
  });
});
