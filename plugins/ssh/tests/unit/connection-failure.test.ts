/**
 * A failed SSH connection says what failed, typed for the host: refused or unresolved
 * is `unreachable`, a timeout is `timeout`, any other failure names its stage and keeps
 * `ssh2`'s own wording; a refused key stays an `UpstreamAuthError`. One test opens a
 * real socket on a loopback port nothing listens on.
 */
import { createServer } from 'node:net';

import { utils } from 'ssh2';
import { describe, expect, test } from 'vitest';

import {
  isCredentialRefusal,
  isServiceConnectionError,
  isUpstreamAuthError,
} from '@vaubaan/plugin-sdk';

import {
  sshFailureOf,
  unreadableKeyRefusal,
  ssh2Transport,
  type Ssh2Error,
  type SshTarget,
} from '../../src/index.ts';

const TARGET: SshTarget = {
  host: 'vps.example.com',
  port: 22,
  user: 'deploy',
  privateKeyPem:
    '-----BEGIN OPENSSH PRIVATE KEY-----\nnot-a-key\n-----END OPENSSH PRIVATE KEY-----',
  hostKeyFingerprint: 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
};

function ssh2Error(message: string, fields: { level?: string; code?: string } = {}): Ssh2Error {
  return Object.assign(new Error(message), fields);
}

describe('sshFailureOf — what failed, never the key', () => {
  test.each([
    [
      'connect ECONNREFUSED 10.0.0.1:22',
      { level: 'client-socket', code: 'ECONNREFUSED' },
      'unreachable',
      'ECONNREFUSED',
    ],
    [
      'connect EHOSTUNREACH 10.0.0.1:22',
      { level: 'client-socket', code: 'EHOSTUNREACH' },
      'unreachable',
      'EHOSTUNREACH',
    ],
    ['getaddrinfo ENOTFOUND vps.example.com', { code: 'ENOTFOUND' }, 'unreachable', 'ENOTFOUND'],
    ['Timed out while waiting for handshake', { level: 'client-timeout' }, 'timeout', null],
    ['read ETIMEDOUT', { level: 'client-socket' }, 'timeout', 'ETIMEDOUT'],
    [
      'Handshake failed: no matching key exchange algorithm',
      { level: 'handshake' },
      'handshake',
      null,
    ],
    ['read ECONNABORTED', { level: 'client-socket' }, 'socket', 'ECONNABORTED'],
  ] as const)('%s → %s', (message, fields, stage, code) => {
    const failure = sshFailureOf(ssh2Error(message, fields), TARGET);
    expect(isServiceConnectionError(failure)).toBe(true);
    if (!isServiceConnectionError(failure)) return;
    expect(failure.stage).toBe(stage);
    expect(failure.code).toBe(code);
    expect(failure.message).toContain('vps.example.com');
    expect(failure.message).not.toContain('BEGIN OPENSSH');
  });

  test("any other failure keeps ssh2's wording after the stage", () => {
    const failure = sshFailureOf(
      ssh2Error('Handshake failed: no matching host key format', { level: 'handshake' }),
      TARGET,
    );
    expect(failure.message).toBe(
      'ssh connection to vps.example.com:22 failed at the handshake: Handshake failed: no matching host key format',
    );
  });

  test('a refused key stays an UpstreamAuthError', () => {
    const failure = sshFailureOf(
      ssh2Error('All configured authentication methods failed', { level: 'client-authentication' }),
      TARGET,
    );
    expect(isUpstreamAuthError(failure)).toBe(true);
    expect(isServiceConnectionError(failure)).toBe(false);
  });

  test('a code that is not a network code is dropped', () => {
    const failure = sshFailureOf(
      ssh2Error('boom', { level: 'client-socket', code: 'not a code' }),
      TARGET,
    );
    expect(isServiceConnectionError(failure) && failure.code).toBeNull();
  });
});

/** A key `ssh2` reads back (a few of the ed25519 keys it generates it cannot parse). */
function readableKey(): string {
  for (;;) {
    const pair = utils.generateKeyPairSync('ed25519');
    if (!(utils.parseKey(pair.private) instanceof Error)) return pair.private;
  }
}

describe('ssh2Transport — a port nothing listens on', () => {
  test('is refused as unreachable, with its network code', async () => {
    // A port the system gave and took back: nothing listens on it during the test.
    const port = await new Promise<number>((resolve) => {
      const probe = createServer().listen(0, '127.0.0.1', () => {
        const address = probe.address();
        probe.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
      });
    });
    const failure: unknown = await ssh2Transport
      .exec({ ...TARGET, host: '127.0.0.1', port, privateKeyPem: readableKey() }, 'true', {
        timeoutMs: 5_000,
      })
      .then(
        () => null,
        (err: unknown) => err,
      );
    expect(isServiceConnectionError(failure)).toBe(true);
    if (!isServiceConnectionError(failure)) return;
    expect(failure.stage).toBe('unreachable');
    expect(failure.code).toBe('ECONNREFUSED');
  });
});

describe('a stored key ssh2 cannot read — a credential the owner replaces', () => {
  const MALFORMED =
    '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW\n-----END OPENSSH PRIVATE KEY-----';

  test('is refused before any connection, with ssh2 format reason and never the key', async () => {
    const failure: unknown = await ssh2Transport
      .exec({ ...TARGET, host: '127.0.0.1', port: 1, privateKeyPem: MALFORMED }, 'true', {
        timeoutMs: 5_000,
      })
      .then(
        () => null,
        (err: unknown) => err,
      );
    expect(isCredentialRefusal(failure)).toBe(true);
    if (!isCredentialRefusal(failure)) return;
    expect(failure.message).toMatch(/^the stored private key cannot be read \(.+\)$/);
    expect(failure.message).toContain('Malformed OpenSSH private key');
    expect(failure.message).not.toContain('b3BlbnNzaC1rZXkt');
    expect(failure.message).not.toContain('BEGIN');
  });

  test('cleans whatever the reason quotes: no PEM block, no long base64 run', () => {
    const quoted = unreadableKeyRefusal(
      new Error(`Cannot parse privateKey: bad ${'Q'.repeat(60)} near\n${MALFORMED}`),
    );
    expect(quoted.message).toBe('the stored private key cannot be read (bad near)');
    expect(unreadableKeyRefusal(new Error('Cannot parse privateKey: ')).message).toBe(
      'the stored private key cannot be read (unknown format)',
    );
  });
});
