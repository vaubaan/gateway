/**
 * Migration 0047 and the groups repository: an Entra ID group keeps the name its
 * directory last gave (intent "See my directory's teams by their names"). Only a group of
 * the claim and of its own sign-in provider is named, none is created; a refusal marks the
 * unknown names not readable and keeps a name read; the claim marks a group seen.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MEMORY_PATH, openDb } from '../../../src/server/store/db.ts';
import { openStore, type Store } from '../../../src/server/store/index.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';
import { ManualClock } from '../../../src/server/store/clock.ts';
import { RegistryCatalogIndex } from '../../../src/server/compose/registry.ts';
import { PluginRegistry } from '@vaubaan/plugin-sdk';
import { openTestStore, StubEncryptor, type TestStore } from '../../support/store/testing.ts';

const G1 = '11111111-1111-1111-1111-111111111111';
const G2 = '22222222-2222-2222-2222-222222222222';
const G3 = '33333333-3333-3333-3333-333333333333';

describe('migration 0047 — the names of directory groups', () => {
  let store: Store | null = null;
  afterEach(async () => {
    await store?.close();
    store = null;
  });

  it('adds the four columns to a group that exists, all empty: it shows as before until a member signs in', async () => {
    const clock = new ManualClock();
    const db = openDb({ path: MEMORY_PATH });
    runMigrations(
      db,
      loadMigrations().filter((m) => m.version < 47),
      clock,
    );
    db.prepare(
      `INSERT INTO groups (id, name, source, sign_in_provider, created_at)
       VALUES ('g1', ?, 'idp', 'entra', '2026-12-01T00:00:00.000Z')`,
    ).run(G1);
    const image = db.serialize();
    db.close();
    store = openStore({
      path: MEMORY_PATH,
      image,
      encryptor: new StubEncryptor(),
      catalog: new RegistryCatalogIndex(new PluginRegistry([])),
      clock,
    });
    expect(store.schemaVersion).toBeGreaterThanOrEqual(47);
    expect(await store.groups.getById('g1')).toEqual({
      id: 'g1',
      name: G1,
      source: 'idp',
      signInProvider: 'entra',
      createdAt: '2026-12-01T00:00:00.000Z',
    });
    expect(() =>
      store?.db.prepare("UPDATE groups SET name_state = 'guessed' WHERE id = 'g1'").run(),
    ).toThrow(/CHECK/);
  });
});

describe('groups repository — directory names', () => {
  let t: TestStore;
  let store: Store;
  let ada: string;

  beforeEach(async () => {
    t = openTestStore();
    store = t.store;
    ada = (
      await store.users.upsertFromIdp({
        issuer: 'https://login.microsoftonline.com/contoso.onmicrosoft.com/v2.0',
        subject: 'ada',
        email: 'ada@x',
      })
    ).id;
  });
  afterEach(() => store.close());

  it('the claim at sign-in marks each group it carries as seen now', async () => {
    await store.groups.syncIdpMemberships(ada, [G1], 'entra');
    expect((await store.groups.getByName(G1))?.lastSeenAt).toBe('2026-10-13T09:00:00.000Z');
    t.clock.advance(86_400_000);
    await store.groups.syncIdpMemberships(ada, [G1], 'entra');
    expect((await store.groups.getByName(G1))?.lastSeenAt).toBe('2026-10-14T09:00:00.000Z');
  });

  it('names the claimed groups Graph returned: read with a name, not readable without one', async () => {
    await store.groups.syncIdpMemberships(ada, [G1, G2, G3], 'entra');
    await store.groups.recordDirectoryNames('entra', [G1, G2, G3], {
      kind: 'answered',
      names: new Map([
        [G1, 'Platform'],
        [G2, null],
      ]),
    });
    expect(await store.groups.getByName(G1)).toMatchObject({
      displayName: 'Platform',
      nameState: 'read',
      nameReadAt: '2026-10-13T09:00:00.000Z',
    });
    expect(await store.groups.getByName(G2)).toMatchObject({ nameState: 'not-readable' });
    expect((await store.groups.getByName(G2))?.displayName).toBeUndefined();
    // Not in Graph's answer: left as it was.
    expect((await store.groups.getByName(G3))?.nameState).toBeUndefined();
  });

  it('never creates a group from Graph, nor names one the claim does not carry', async () => {
    await store.groups.syncIdpMemberships(ada, [G1], 'entra');
    await store.groups.recordDirectoryNames('entra', [G1], {
      kind: 'answered',
      names: new Map([
        [G1, 'Platform'],
        [G2, 'Security'],
      ]),
    });
    expect(await store.groups.getByName(G2)).toBeNull();
    await store.groups.getOrCreate(G3, 'idp', 'entra');
    await store.groups.recordDirectoryNames('entra', [G1], {
      kind: 'answered',
      names: new Map([[G3, 'Elsewhere']]),
    });
    expect((await store.groups.getByName(G3))?.displayName).toBeUndefined();
    expect(await store.groups.list()).toHaveLength(2);
  });

  it('names only the groups of its own sign-in provider, never a local one', async () => {
    await store.groups.getOrCreate(G1, 'idp', 'okta');
    await store.groups.getOrCreate(G2, 'local', null);
    await store.groups.recordDirectoryNames('entra', [G1, G2], {
      kind: 'answered',
      names: new Map([
        [G1, 'Platform'],
        [G2, 'Security'],
      ]),
    });
    expect((await store.groups.getByName(G1))?.nameState).toBeUndefined();
    expect((await store.groups.getByName(G2))?.nameState).toBeUndefined();
  });

  it('a refusal marks the unknown names not readable, and keeps a name already read', async () => {
    await store.groups.syncIdpMemberships(ada, [G1, G2], 'entra');
    await store.groups.recordDirectoryNames('entra', [G1], {
      kind: 'answered',
      names: new Map([[G1, 'Platform']]),
    });
    t.clock.advance(60_000);
    await store.groups.recordDirectoryNames('entra', [G1, G2], { kind: 'refused' });
    expect(await store.groups.getByName(G1)).toMatchObject({
      displayName: 'Platform',
      nameState: 'read',
      nameReadAt: '2026-10-13T09:00:00.000Z',
    });
    expect(await store.groups.getByName(G2)).toMatchObject({
      nameState: 'not-readable',
      nameReadAt: '2026-10-13T09:01:00.000Z',
    });
  });

  it('a name read again replaces the last one', async () => {
    await store.groups.syncIdpMemberships(ada, [G1], 'entra');
    for (const name of ['Platform', 'Platform team']) {
      await store.groups.recordDirectoryNames('entra', [G1], {
        kind: 'answered',
        names: new Map([[G1, name]]),
      });
    }
    expect((await store.groups.getByName(G1))?.displayName).toBe('Platform team');
  });
});
