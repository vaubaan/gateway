/**
 * The path a call named, read off its parts (spec §8 "A call"; intent
 * let-my-agent-work-alone-on-a-mission, "Read the resources of a request and of the Activity by
 * their names"), on Railway's real tree: account › project › environment.
 */
import { describe, expect, it } from 'vitest';
import { MemoryAuditWriter, type AuditPart, type CallAuditEntry } from '@vaubaan/gateway-core';
import { PluginRegistry } from '@vaubaan/plugin-sdk';
import { railwayPlugin, railwayResourceTypes } from '@vaubaan/plugin-railway';

import type { AccountRecord, AccountResourceRecord } from '../store';
import { callPath, withCallPath, type PathResource } from './call-path';

const PROJECT = '9d6150be-44bd-4da4-bfe8-72522840f9d3';
const PROD = `${PROJECT}:1dc0622b-59c7-4ece-b3cd-877d6412f23f`;
const STAGING = `${PROJECT}:5e0a4b1c-0d2e-4f3a-9b8c-7d6e5f4a3b2c`;

const RESOURCES: PathResource[] = [
  { ref: 'account', type: 'account', parentRef: null, displayName: 'Railway account' },
  { ref: PROJECT, type: 'project', parentRef: 'account', displayName: 'api' },
  { ref: PROD, type: 'environment', parentRef: PROJECT, displayName: 'api/production' },
  { ref: STAGING, type: 'environment', parentRef: PROJECT, displayName: 'api/staging' },
];

const part = (resource: string, type: string, action = 'railway.deploy'): AuditPart => ({
  resource,
  type,
  action,
  label: null,
});

describe('callPath — the path every part of a call agrees on', () => {
  it('names each resource from the top of the tree down to the one the call named', () => {
    expect(callPath(railwayResourceTypes, [part(PROD, 'environment')], RESOURCES)).toEqual([
      { level: 'project', word: 'project', ref: PROJECT, name: 'api' },
      { level: 'environment', word: 'environment', ref: PROD, name: 'api/production' },
    ]);
  });

  it("lets a part on the account's root take no side, as Railway's agent's session", () => {
    const parts = [
      part('account', 'account', 'railway.agent-action'),
      part(PROD, 'environment'),
      part(PROD, 'environment', 'railway.upsert-variable'),
    ];
    expect(callPath(railwayResourceTypes, parts, RESOURCES).map((s) => s.name)).toEqual([
      'api',
      'api/production',
    ]);
  });

  it('stops where two parts part ways: every environment of a project ends at the project', () => {
    const parts = [part(PROD, 'environment'), part(STAGING, 'environment')];
    expect(callPath(railwayResourceTypes, parts, RESOURCES)).toEqual([
      { level: 'project', word: 'project', ref: PROJECT, name: 'api' },
    ]);
  });

  it('names nothing below the root for a call on the root alone', () => {
    expect(callPath(railwayResourceTypes, [part('account', 'account')], RESOURCES)).toEqual([]);
  });

  it('keeps an unlisted resource by its ref, unnamed, and a loop in the parents ends', () => {
    expect(callPath(railwayResourceTypes, [part('p-new', 'project')], RESOURCES)).toEqual([
      { level: 'project', word: 'project', ref: 'p-new', name: null },
    ]);
    const loop: PathResource[] = [
      { ref: 'a', type: 'project', parentRef: 'b', displayName: 'a' },
      { ref: 'b', type: 'project', parentRef: 'a', displayName: 'b' },
    ];
    expect(callPath(railwayResourceTypes, [part('a', 'project')], loop)).toHaveLength(2);
  });
});

describe('withCallPath — the writer that keeps the path', () => {
  const registry = new PluginRegistry([railwayPlugin]);
  const accounts = {
    getById: (id: string) =>
      Promise.resolve(id === 'acc_1' ? ({ id, service: 'railway' } as AccountRecord) : null),
    listResources: () =>
      Promise.resolve(
        RESOURCES.map(
          (r) =>
            ({
              ref: r.ref,
              level: r.type,
              parentRef: r.parentRef,
              displayName: r.displayName,
            }) as AccountResourceRecord,
        ),
      ),
  };
  const call = {
    kind: 'call',
    account_id: 'acc_1',
    resource_ref: PROD,
    slices_executed: [],
    parts: [part(PROD, 'environment')],
  } as unknown as CallAuditEntry;

  it('writes a decided call with its path and its resource, each with the name it has now', async () => {
    const memory = new MemoryAuditWriter();
    await withCallPath(memory, { registry, accounts, onError: () => undefined }).write(call);
    expect(memory.entries[0]).toMatchObject({
      resource_name: 'api/production',
      parts: [{ ...part(PROD, 'environment'), name: 'api/production' }],
      where: [
        { level: 'project', ref: PROJECT, name: 'api' },
        { level: 'environment', ref: PROD, name: 'api/production' },
      ],
    });
  });

  it('names a resource the account lists even on a call with no part, and no other', async () => {
    const memory = new MemoryAuditWriter();
    const writer = withCallPath(memory, { registry, accounts, onError: () => undefined });
    await writer.write({ ...call, parts: null });
    await writer.write({ ...call, parts: null, resource_ref: 'p-unlisted' });
    expect(memory.entries[0]).toMatchObject({ resource_name: 'api/production' });
    expect(memory.entries[0]).not.toHaveProperty('where');
    expect(memory.entries[1]).toEqual({ ...call, parts: null, resource_ref: 'p-unlisted' });
  });

  it('writes the entry as it is with neither part nor resource, and when reading fails', async () => {
    const memory = new MemoryAuditWriter();
    const errors: unknown[] = [];
    const writer = withCallPath(memory, {
      registry,
      accounts: { ...accounts, getById: () => Promise.reject(new Error('locked')) },
      onError: (error) => errors.push(error),
    });
    const bare = { ...call, parts: null, resource_ref: null };
    await writer.write(call);
    await writer.write(bare);
    expect(memory.entries).toEqual([call, bare]);
    expect(errors).toHaveLength(1);
  });
});
