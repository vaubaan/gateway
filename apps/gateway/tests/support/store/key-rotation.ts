/**
 * A master-key rotation an instance's store goes through mid-test (ADR
 * master-key-rotation-reseals-every-blob): a new key, the re-seal, then the previous key
 * dropped. What a repository sealed and the re-seal missed no longer opens after `rotate()`.
 */
import { randomBytes } from 'node:crypto';

import { createEncryptor, type EncryptedBlob, type Encryptor } from '../../../src/server/crypto';
import type { RootDeps } from '../../../src/server/compose/root';
import { openMemoryStore, type Store } from '../../../src/server/store';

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

const newKey = (): Uint8Array => new Uint8Array(randomBytes(32));

export interface KeyRotation {
  /** `openStore` for `executionInstance({ deps })`: the store seals with the rotating key. */
  readonly deps: Pick<RootDeps, 'openStore'>;
  /** A new key, every blob sealed again, the previous key gone. */
  rotate(store: Store): Promise<void>;
}

export async function keyRotation(): Promise<KeyRotation> {
  let version = 1;
  let key = newKey();
  const encryptor = new SwitchableEncryptor(
    await createEncryptor({ masterKey: key, keyVersion: version, previousKeys: new Map() }),
  );
  return {
    deps: { openStore: async ({ catalog }) => openMemoryStore({ encryptor, catalog }) },
    async rotate(store) {
      const previous = key;
      key = newKey();
      version += 1;
      encryptor.inner = await createEncryptor({
        masterKey: key,
        keyVersion: version,
        previousKeys: new Map([[version - 1, previous]]),
      });
      await store.sealedBlobs.reseal({ apply: true });
      encryptor.inner = await createEncryptor({
        masterKey: key,
        keyVersion: version,
        previousKeys: new Map(),
      });
    },
  };
}
