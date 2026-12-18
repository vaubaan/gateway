/**
 * Every mission key made before the lots towards the ideal model answers after them (P679;
 * pattern `tests/support/store/key-before-after.ts`). The store is written at migration 0068;
 * as every gateway, it starts once on R1, whose start types its labels (`startedOnceOnR1`);
 * today's code starts on it (every later migration runs), and each key of each sort reads the staging space as it did. A lot that adds a
 * migration keeps this test green: it is the proof that no key handed to an agent breaks.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { GatewayRoot } from '../../../src/server/compose/root';
import { openReadonlyDb } from '../../../src/server/store/db';
import {
  answers,
  bootOn,
  EVERY_KEY_PASSES,
  keySecrets,
  readWith,
  startedOnceOnR1,
  writeStoreWithEveryKey,
  type EveryKey,
} from '../../support/store/key-before-after';

// A real store file and a boot: past vitest's 5 s default on a loaded runner.
vi.setConfig({ testTimeout: 30_000 });

describe('a key of each sort, made before the lots, after them', () => {
  let dir: string;
  let path: string;
  let seeded: EveryKey;
  let secrets: unknown[];
  let root: GatewayRoot;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'keys-before-after-'));
    path = join(dir, 'gateway.sqlite');
    seeded = await writeStoreWithEveryKey(path);
    secrets = keySecrets(path);
    startedOnceOnR1(path);
    root = await bootOn(path);
  }, 60_000);

  afterAll(async () => {
    await root?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('reads the space with every key: creator, member, named, expiring, prepared', async () => {
    expect(await answers(root, seeded)).toEqual(EVERY_KEY_PASSES);
  });

  it('keeps the secret part of every key as it was: prefix, hash, status', () => {
    expect(secrets).toHaveLength(6);
    expect(keySecrets(path)).toEqual(secrets);
  });

  it('names every key after 0071: a person’s key after their email, a named key keeps its name', () => {
    const db = openReadonlyDb(path);
    try {
      expect(db.prepare('SELECT id, name FROM mission_tokens ORDER BY id').all()).toEqual([
        { id: 't-ada', name: 'key of ada@example.com' },
        { id: 't-ada-old', name: 'key of ada@example.com' },
        { id: 't-bob', name: 'key of bob@example.com' },
        { id: 't-ci', name: 'CI' },
        { id: 't-nightly', name: 'nightly' },
        { id: 't-prepared', name: 'prepared by Develop the app' },
      ]);
    } finally {
      db.close();
    }
  });

  it('keeps the key rotated before refused', async () => {
    expect(await readWith(root, seeded.rotated)).toBe('refused: token-rotated');
  });

  it('still lets the keys without expiry in years from now, and stops the expiring one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2032-06-01T00:00:00.000Z'));
      const later = await answers(root, seeded);
      expect(later).toEqual({ ...EVERY_KEY_PASSES, expiring: later.expiring });
      expect(later.expiring).not.toBe('passed');
    } finally {
      vi.useRealTimers();
    }
  });
});
