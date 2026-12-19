/**
 * A label that grants nothing (intent "Start from a preset the plugin offers": the labels a
 * preset creates grant nothing until an owner opens rights on them). A mission picking such a
 * label reaches its resources and may do nothing on them: every call is refused like a risk
 * the label does not grant, and nothing reaches the service. Opened, the same call runs.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  executionInstance,
  line,
  type ExecutionInstance,
  type IssuedMission,
} from '../../support/execution/testing';

const READ = 'depot.read';

describe('a label with no rights', () => {
  let instance: ExecutionInstance;

  beforeEach(async () => {
    instance = await executionInstance();
  });
  afterEach(async () => {
    await instance.close();
  });

  async function read(mission: IssuedMission, space: string) {
    const { body } = await instance.rpc(mission.token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'depot__read_item', arguments: { space } },
    });
    return body;
  }

  it('refuses every call on its resources, nothing reaching the service; opened, the call runs', async () => {
    const closed = await instance.issue({ policy: [], spaces: ['scratch'], name: 'Closed' });
    const refused = await read(closed, 'scratch');
    expect(refused.error?.data).toMatchObject({ code: 'action-not-granted' });
    expect(instance.depot.calls).toHaveLength(0);

    const opened = await instance.issue({
      policy: [line(READ, 3)],
      spaces: ['app-staging'],
      name: 'Opened',
    });
    const allowed = await read(opened, 'app-staging');
    expect(allowed.error).toBeUndefined();
    expect(instance.depot.calls).toHaveLength(1);
  });
});
