/**
 * Audit — an SDK 6 call keeps its parts, each with its resource, type, action and the label it
 * was placed in (risk model §12; migration 0081). A 5.x call and one refused before the split
 * keep none.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CallAuditEntry } from '@vaubaan/gateway-core';

import type { Store } from '../../../src/server/store/index.ts';
import { openTestStore } from '../../support/store/testing.ts';

const PARTS = [
  { resource: 'ada/shop', type: 'repository', action: 'github.read-repository', label: 'root' },
  { resource: 'ada/shop:feat/x', type: 'branch', action: 'github.branch-write', label: 'work' },
  { resource: 'ada/shop:main', type: 'branch', action: 'github.branch-write', label: null },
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
    resource_ref: 'ada/shop:feat/x',
    tool: 'github__push_files',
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

describe('audit: the parts of a call', () => {
  let store: Store;

  beforeEach(() => {
    store = openTestStore().store;
  });

  afterEach(() => store.close());

  it('reads back the parts a call was written with, a part placed in no label included', async () => {
    const written = await store.audit.append(
      call({ parts: PARTS, risks_touched: ['github.read-repository', 'github.branch-write'] }),
    );
    const read = await store.audit.getById(written.id);
    if (read?.kind !== 'call') throw new Error('expected a call record');
    expect(read.parts).toEqual(PARTS);
  });

  it('reads an entry without parts as having none', async () => {
    const written = await store.audit.append(call());
    const read = await store.audit.getById(written.id);
    if (read?.kind !== 'call') throw new Error('expected a call record');
    expect(read.parts).toBeNull();
  });

  it('refuses to read parts that are not parts', async () => {
    const written = await store.audit.append(call({ parts: PARTS }));
    store.db.exec('DROP TRIGGER audit_no_update');
    store.db
      .prepare('UPDATE audit SET parts_json = \'[{"resource":1}]\' WHERE id = ?')
      .run(written.id);
    await expect(store.audit.getById(written.id)).rejects.toThrow(/parts_json/);
  });
});
