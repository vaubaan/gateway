/**
 * A call the plugin declines itself reaches the agent as the structured
 * refusal `call-declined` (spec §4.1): a code, the plugin's reason without the
 * account's secret, and the plugin's hint or the gateway's. A plugin built on
 * an SDK older than 3.4 sets no `declined` mark: its text is forwarded as before.
 */
import { refusalResult } from '@vaubaan/plugin-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  DEPOT_API_KEY,
  executionInstance,
  line,
  type ExecutionInstance,
  type IssuedMission,
} from '../../support/execution/testing';
import { SCRUBBED } from '../../../src/server/execution/scrub-secrets';

const READ = 'depot.read';
const TOOL = 'depot__read_item';
const ARGS = { space: 'scratch' };

interface RefusalData {
  readonly code?: string;
  readonly tool?: string;
  readonly reason?: string;
  readonly hint?: string;
}

describe('a call the plugin declines', () => {
  let instance: ExecutionInstance;
  let mission: IssuedMission;

  beforeEach(async () => {
    instance = await executionInstance();
    mission = await instance.issue({ policy: [line(READ, 5)] });
  });
  afterEach(async () => {
    await instance.close();
  });

  it("is the refusal call-declined, with the plugin's reason and hint, scrubbed", async () => {
    instance.depot.script(() =>
      Promise.resolve(
        refusalResult(`space: '${DEPOT_API_KEY}' is not a space.`, 'Name a space of the mission.'),
      ),
    );

    const body = await instance.call(mission, TOOL, ARGS);

    const data = body.error?.data as RefusalData | undefined;
    expect(data?.code).toBe('call-declined');
    expect(data?.tool).toBe(TOOL);
    expect(data?.reason).toBe(`space: '${SCRUBBED}' is not a space.`);
    expect(data?.hint).toContain('Name a space of the mission.');
    expect(JSON.stringify(body)).not.toContain(DEPOT_API_KEY);
    const entries = await instance.root.store.audit.list({ missionId: mission.mission.id });
    const call = entries.find((e) => e.kind === 'call');
    expect(call?.kind === 'call' ? call.upstream_error : null).toBe('call-declined');
  });

  it("gets the gateway's hint when the plugin gives none", async () => {
    instance.depot.script(() => Promise.resolve(refusalResult('space: required.')));
    const body = await instance.call(mission, TOOL, ARGS);
    const data = body.error?.data as RefusalData | undefined;
    expect(data?.code).toBe('call-declined');
    expect(data?.hint).toContain('Change what the reason names');
  });

  it('is forwarded as before when the plugin sets no mark (an SDK older than 3.4)', async () => {
    instance.depot.script(() =>
      Promise.resolve({ content: [{ type: 'text', text: 'space: required.' }], isError: true }),
    );
    const body = await instance.call(mission, TOOL, ARGS);
    expect(body.error).toBeUndefined();
    expect(body.result?.isError).toBe(true);
  });
});
