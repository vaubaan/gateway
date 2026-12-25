/**
 * Audit — a call keeps the whole path it named, level by level (migration 0049; spec §8 "A
 * call"; intent scope-a-mission-with-my-own-labels, "Label and grant each service at its
 * own level"). Entries written before keep what they have.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CallAuditEntry } from '@vaubaan/gateway-core';

import type { Store } from '../../../src/server/store/index.ts';
import { openTestStore } from '../../support/store/testing.ts';

const WHERE = [
  { level: 'project', word: 'project', ref: 'prj_web', name: 'web' },
  { level: 'env', word: 'environment', ref: 'preview', name: null },
];

function call(over: Partial<CallAuditEntry> = {}): CallAuditEntry {
  return {
    kind: 'call',
    ts: '2026-12-08T10:00:00.000Z',
    mission_id: 'm1',
    token_id: null,
    token_holder: null,
    mission_log_id: null,
    account_id: 'c1',
    resource_ref: 'prj_web',
    tool: 'vercel__redeploy',
    arguments_hash: 'abc123def4567890',
    slices_executed: [],
    risks_touched: [],
    accepted_risks_snapshot: [],
    decision: 'allowed',
    refusal_code: null,
    refusal_reason: null,
    approval_id: null,
    remaining_budget: null,
    agent_label: null,
    upstream_latency_ms: null,
    upstream_error: null,
    client_ip: null,
    client_user_agent: null,
    ...over,
  };
}

describe('audit: the path of a call', () => {
  let store: Store;

  beforeEach(() => {
    store = openTestStore().store;
  });

  afterEach(() => store.close());

  it('reads back the path a call was written with, level by level', async () => {
    const written = await store.audit.append(call({ where: WHERE }));
    const read = await store.audit.getById(written.id);
    if (read?.kind !== 'call') throw new Error('expected a call record');
    expect(read.where).toEqual(WHERE);
    expect(read.resource_ref).toBe('prj_web');
  });

  it('reads an entry without a path as having none: written before, or never classified', async () => {
    const written = await store.audit.append(call());
    const read = await store.audit.getById(written.id);
    if (read?.kind !== 'call') throw new Error('expected a call record');
    expect(read.where).toBeNull();
    const column = store.db
      .prepare<[string], { where_json: string | null }>('SELECT where_json FROM audit WHERE id = ?')
      .get(written.id);
    expect(column?.where_json).toBeNull();
  });

  it('reads back the name the resource had when the call was decided, null when none was known (migration 0084)', async () => {
    const named = await store.audit.append(call({ resource_name: 'web' }));
    const unnamed = await store.audit.append(call());
    const [readNamed, readUnnamed] = await Promise.all([
      store.audit.getById(named.id),
      store.audit.getById(unnamed.id),
    ]);
    if (readNamed?.kind !== 'call' || readUnnamed?.kind !== 'call') {
      throw new Error('expected call records');
    }
    expect(readNamed.resource_name).toBe('web');
    expect(readUnnamed.resource_name).toBeNull();
  });

  it('refuses to read a path that is not one', async () => {
    const written = await store.audit.append(call({ where: WHERE }));
    store.db.exec('DROP TRIGGER audit_no_update');
    store.db
      .prepare('UPDATE audit SET where_json = \'[{"level":1}]\' WHERE id = ?')
      .run(written.id);
    await expect(store.audit.getById(written.id)).rejects.toThrow(/where_json/);
  });
});
