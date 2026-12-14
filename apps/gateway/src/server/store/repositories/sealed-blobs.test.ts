import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { createEncryptor, type EncryptedBlob, type Encryptor } from '../../crypto';
import { SetCatalogIndex } from '../catalog-index.ts';
import { openMemoryStore, SEALED_COLUMNS, type Store } from '../index.ts';

const KEY_1 = new Uint8Array(randomBytes(32));
const KEY_2 = new Uint8Array(randomBytes(32));

/** The store keeps the encryptor it was opened with; the test swaps what is behind it. */
class SwitchableEncryptor implements Encryptor {
  constructor(public inner: Encryptor) {}
  get currentKeyVersion(): number {
    return this.inner.currentKeyVersion;
  }
  encrypt(ad: string, plain: string): Promise<EncryptedBlob> {
    return this.inner.encrypt(ad, plain);
  }
  decrypt(ad: string, sealed: EncryptedBlob): Promise<string> {
    return this.inner.decrypt(ad, sealed);
  }
}

const v1 = (): Promise<Encryptor> =>
  createEncryptor({ masterKey: KEY_1, keyVersion: 1, previousKeys: new Map() });
const v2WithPrevious = (): Promise<Encryptor> =>
  createEncryptor({ masterKey: KEY_2, keyVersion: 2, previousKeys: new Map([[1, KEY_1]]) });
const v2Alone = (): Promise<Encryptor> =>
  createEncryptor({ masterKey: KEY_2, keyVersion: 2, previousKeys: new Map() });

async function seeded(): Promise<{ store: Store; encryptor: SwitchableEncryptor; ids: string[] }> {
  const encryptor = new SwitchableEncryptor(await v1());
  const store = openMemoryStore({ encryptor, catalog: new SetCatalogIndex([]) });
  const user = await store.users.upsertFromIdp({
    issuer: 'https://idp.example.com',
    subject: 'u1',
    email: 'u1@example.com',
  });
  const ids: string[] = [];
  for (const credential of ['first-credential', 'second-credential']) {
    const account = await store.accounts.create({
      service: 'github',
      owner: { kind: 'user', id: user.id },
      displayName: credential,
      credential,
    });
    ids.push(account.id);
  }
  await store.config.setSecret('idp.client_secret', 'company-secret');
  await store.config.set('telemetry', '{"enabled":false}');
  const signInAccount = await store.signInAccounts.create({
    signInProvider: 'local',
    email: 'u2@example.com',
  });
  if (!signInAccount) throw new Error('no account');
  await store.signInAccounts.writeSecret(signInAccount.id, 'password', '$argon2id$stand-in');
  ids.push(signInAccount.id);
  // A device's push subscription (migration 0030): its endpoint is a capability URL.
  const { device } = await store.notificationDevices.add({
    userId: user.id,
    label: 'Phone',
    subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: 'BA', auth: 'AA' },
  });
  ids.push(user.id, device.id);
  // A messaging address (migration 0031): its URL is a secret of the person.
  await store.notificationAddresses.add({
    userId: user.id,
    kind: 'slack',
    label: 'Team',
    url: 'https://hooks.slack.com/services/T0/B0/sealed',
  });
  // A generic address and its signing secret (migration 0055).
  await store.notificationAddresses.add({
    userId: user.id,
    kind: 'generic',
    label: 'My tool',
    url: 'https://tool.example.com/hook',
    signingSecret: 'whsec_stand-in',
  });
  return { store, encryptor, ids };
}

function versionsOf(rows: { table: string; keyVersion: number; count: number }[]): string[] {
  return rows.map((r) => `${r.table}@${r.keyVersion}=${r.count}`);
}

describe('sealed blobs: the master-key re-seal', () => {
  it('counts the blobs per table and version', async () => {
    const { store } = await seeded();
    expect(versionsOf(await store.sealedBlobs.versions())).toEqual([
      'accounts@1=2',
      'instance_config@1=1',
      'local_secrets@1=1',
      'notification_devices@1=1',
      'notification_addresses@1=2',
      'notification_address_secrets@1=1',
    ]);
  });

  it('a dry run opens every blob and writes nothing', async () => {
    const { store, encryptor } = await seeded();
    encryptor.inner = await v2WithPrevious();
    const report = await store.sealedBlobs.reseal({ apply: false });
    expect(report.apply).toBe(false);
    expect(report.tables).toEqual([
      {
        table: 'accounts',
        current: 0,
        currentUnreadable: 0,
        resealed: 2,
        unreadable: 0,
        changed: 0,
      },
      {
        table: 'instance_config',
        current: 0,
        currentUnreadable: 0,
        resealed: 1,
        unreadable: 0,
        changed: 0,
      },
      {
        table: 'requests',
        current: 0,
        currentUnreadable: 0,
        resealed: 0,
        unreadable: 0,
        changed: 0,
      },
      {
        table: 'permission_refusals',
        current: 0,
        currentUnreadable: 0,
        resealed: 0,
        unreadable: 0,
        changed: 0,
      },
      {
        table: 'local_secrets',
        current: 0,
        currentUnreadable: 0,
        resealed: 1,
        unreadable: 0,
        changed: 0,
      },
      {
        table: 'user_second_factor_secrets',
        current: 0,
        currentUnreadable: 0,
        resealed: 0,
        unreadable: 0,
        changed: 0,
      },
      {
        table: 'notification_devices',
        current: 0,
        currentUnreadable: 0,
        resealed: 1,
        unreadable: 0,
        changed: 0,
      },
      {
        table: 'notification_addresses',
        current: 0,
        currentUnreadable: 0,
        resealed: 2,
        unreadable: 0,
        changed: 0,
      },
      {
        table: 'notification_address_secrets',
        current: 0,
        currentUnreadable: 0,
        resealed: 1,
        unreadable: 0,
        changed: 0,
      },
    ]);
    expect(versionsOf(await store.sealedBlobs.versions())).toEqual([
      'accounts@1=2',
      'instance_config@1=1',
      'local_secrets@1=1',
      'notification_devices@1=1',
      'notification_addresses@1=2',
      'notification_address_secrets@1=1',
    ]);
  });

  it('applied, it moves every blob to the current version; the old key is then not needed', async () => {
    const { store, encryptor, ids } = await seeded();
    encryptor.inner = await v2WithPrevious();
    const report = await store.sealedBlobs.reseal({ apply: true });
    expect(report.tables.map((t) => t.resealed)).toEqual([2, 1, 0, 0, 1, 0, 1, 2, 1]);
    expect(versionsOf(await store.sealedBlobs.versions())).toEqual([
      'accounts@2=2',
      'instance_config@2=1',
      'local_secrets@2=1',
      'notification_devices@2=1',
      'notification_addresses@2=2',
      'notification_address_secrets@2=1',
    ]);

    // Without the previous key, everything still opens: it was sealed again.
    encryptor.inner = await v2Alone();
    expect(await store.accounts.getCredential(ids[0] ?? '')).toBe('first-credential');
    expect(await store.accounts.getCredential(ids[1] ?? '')).toBe('second-credential');
    expect(await store.config.getSecret('idp.client_secret')).toBe('company-secret');
    expect(await store.signInAccounts.readSecret(ids[2] ?? '', 'password')).toBe(
      '$argon2id$stand-in',
    );
    const [subscription] = await store.notificationDevices.subscriptionsOf(ids[3] ?? '');
    expect(subscription?.subscription.endpoint).toBe('https://fcm.googleapis.com/fcm/send/abc');
    const destinations = await store.notificationAddresses.destinationsOf(ids[3] ?? '');
    const address = destinations.find((d) => d.kind === 'slack');
    const generic = destinations.find((d) => d.kind === 'generic');
    expect(address?.url).toBe('https://hooks.slack.com/services/T0/B0/sealed');
    expect(address?.signingSecret).toBeNull();
    expect(generic?.signingSecret).toBe('whsec_stand-in');
  });

  it('is idempotent: a second run finds the blobs current', async () => {
    const { store, encryptor } = await seeded();
    encryptor.inner = await v2WithPrevious();
    await store.sealedBlobs.reseal({ apply: true });
    const again = await store.sealedBlobs.reseal({ apply: true });
    expect(again.tables).toEqual([
      {
        table: 'accounts',
        current: 2,
        currentUnreadable: 0,
        resealed: 0,
        unreadable: 0,
        changed: 0,
      },
      {
        table: 'instance_config',
        current: 1,
        currentUnreadable: 0,
        resealed: 0,
        unreadable: 0,
        changed: 0,
      },
      {
        table: 'requests',
        current: 0,
        currentUnreadable: 0,
        resealed: 0,
        unreadable: 0,
        changed: 0,
      },
      {
        table: 'permission_refusals',
        current: 0,
        currentUnreadable: 0,
        resealed: 0,
        unreadable: 0,
        changed: 0,
      },
      {
        table: 'local_secrets',
        current: 1,
        currentUnreadable: 0,
        resealed: 0,
        unreadable: 0,
        changed: 0,
      },
      {
        table: 'user_second_factor_secrets',
        current: 0,
        currentUnreadable: 0,
        resealed: 0,
        unreadable: 0,
        changed: 0,
      },
      {
        table: 'notification_devices',
        current: 1,
        currentUnreadable: 0,
        resealed: 0,
        unreadable: 0,
        changed: 0,
      },
      {
        table: 'notification_addresses',
        current: 2,
        currentUnreadable: 0,
        resealed: 0,
        unreadable: 0,
        changed: 0,
      },
      {
        table: 'notification_address_secrets',
        current: 1,
        currentUnreadable: 0,
        resealed: 0,
        unreadable: 0,
        changed: 0,
      },
    ]);
  });

  it('a blob whose version has no key is counted unreadable and left as it is', async () => {
    const { store, encryptor } = await seeded();
    encryptor.inner = await v2Alone();
    const report = await store.sealedBlobs.reseal({ apply: true });
    expect(report.tables.map((t) => [t.resealed, t.unreadable])).toEqual([
      [0, 2],
      [0, 1],
      [0, 0],
      [0, 0],
      [0, 1],
      [0, 0],
      [0, 1],
      [0, 2],
      [0, 1],
    ]);
    expect(versionsOf(await store.sealedBlobs.versions())).toEqual([
      'accounts@1=2',
      'instance_config@1=1',
      'local_secrets@1=1',
      'notification_devices@1=1',
      'notification_addresses@1=2',
      'notification_address_secrets@1=1',
    ]);
  });

  it('a wrong key under the right version is unreadable too, never a crash', async () => {
    const { store, encryptor } = await seeded();
    encryptor.inner = await createEncryptor({
      masterKey: KEY_2,
      keyVersion: 2,
      previousKeys: new Map([[1, new Uint8Array(randomBytes(32))]]),
    });
    const report = await store.sealedBlobs.reseal({ apply: true });
    expect(report.tables.map((t) => t.unreadable)).toEqual([2, 1, 0, 0, 1, 0, 1, 2, 1]);
  });

  it('a row the gateway rewrites during the run is left as the gateway wrote it', async () => {
    const { store, encryptor, ids } = await seeded();
    const v2 = await v2WithPrevious();
    let rewritten = false;
    // The gateway refreshes the first credential right after the command opened it.
    encryptor.inner = {
      currentKeyVersion: 2,
      encrypt: (ad, plain) => v2.encrypt(ad, plain),
      async decrypt(ad, sealed) {
        const plain = await v2.decrypt(ad, sealed);
        if (!rewritten && ad === ids[0]) {
          rewritten = true;
          await store.accounts.refreshCredential(ids[0], 'refreshed-credential');
        }
        return plain;
      },
    };
    const report = await store.sealedBlobs.reseal({ apply: true });
    expect(report.tables[0]).toEqual({
      table: 'accounts',
      current: 0,
      currentUnreadable: 0,
      resealed: 1,
      unreadable: 0,
      changed: 1,
    });
    encryptor.inner = await v2Alone();
    expect(await store.accounts.getCredential(ids[0] ?? '')).toBe('refreshed-credential');
  });
});

describe('sealed blobs: every sealed column is re-sealed', () => {
  it('lists every blob column of the schema with its key version, so a rotation reaches it', async () => {
    const { store } = await seeded();
    const tables = store.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as { name: string }[];
    const blobColumns = tables.flatMap(({ name }) =>
      (store.db.prepare(`PRAGMA table_info("${name}")`).all() as { name: string; type: string }[])
        .filter((column) => column.type.toUpperCase() === 'BLOB' || column.name.endsWith('_blob'))
        .map((column) => `${name}.${column.name}`),
    );
    const registered = SEALED_COLUMNS.map((column) => `${column.table}.${column.blobColumn}`);
    // A column sealed by a repository but missing here would keep the previous key forever.
    expect(blobColumns.filter((column) => !registered.includes(column))).toEqual([]);
    expect(blobColumns).toEqual(
      expect.arrayContaining(['permission_refusals.args_blob', 'requests.args_blob']),
    );
  });
});
