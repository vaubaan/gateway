/**
 * SSH transport of the `ssh` service : one command, one connection, over
 * `ssh2`, with the host key verified against the pinned fingerprint.
 *
 * Spec : docs/spec/vaubaan-gateway.md §2.4 (the credential is used for one
 *        call and never returned), §6.
 *
 * The transport is an interface so `execute` and `discoverResources` can be
 * tested without a network : `createSshPlugin({ transport })` takes a fake.
 * `ssh2Transport` is the real one. Rules :
 *   - a target without a well-formed `SHA256:` pin is refused before any
 *     socket is opened (`SshHostKeyNotPinnedError`) ;
 *   - the host key is checked **before** authentication : a mismatch ends the
 *     handshake and surfaces as `SshHostKeyMismatchError`, never as a retry ;
 *   - an authentication failure is an `UpstreamAuthError` (the host marks the
 *     account `expired` ; the owner reconnects with a new key pair) ;
 *   - a timeout, an unreachable host or a reset is a plain `Error` with an
 *     operator-readable message ;
 *   - stdout is capped at `MAX_STDOUT_BYTES`, stderr at `MAX_STDERR_BYTES` ;
 *   - the caller's `AbortSignal` destroys the connection.
 */

import { Client } from 'ssh2';

import {
  CredentialRefusal,
  ServiceConnectionError,
  UpstreamAuthError,
  type PluginLogger,
} from '@vaubaan/plugin-sdk';

import {
  fingerprintOf,
  hostKeyMatches,
  normalizeFingerprint,
  type SshTarget,
} from './credential.ts';

export interface ExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exit_code: number;
  readonly duration_ms: number;
  readonly truncated: boolean;
}

export interface SshExecOptions {
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
  readonly logger?: PluginLogger;
}

export interface SshTransport {
  exec(target: SshTarget, cmd: string, options: SshExecOptions): Promise<ExecResult>;
}

export const MAX_STDOUT_BYTES = 1024 * 1024;
export const MAX_STDERR_BYTES = 4096;
/** Handshake budget, bounded by the command timeout. */
export const MAX_READY_TIMEOUT_MS = 10_000;

/** The host presented a key other than the one pinned in the credential. */
export class SshHostKeyMismatchError extends Error {
  constructor(
    readonly host: string,
    readonly expected: string,
    readonly actual: string,
  ) {
    super(
      `ssh host '${host}' presented host key ${actual}, the account pins ${expected} — refusing. ` +
        'If the host was legitimately re-keyed, the owner must update the account.',
    );
    this.name = 'SshHostKeyMismatchError';
  }
}

/** The target carries no usable pin : nothing is sent to the host, not even a TCP connection. */
export class SshHostKeyNotPinnedError extends Error {
  constructor(readonly host: string) {
    super(
      `ssh host '${host}' has no pinned 'SHA256:…' host key fingerprint — refusing to connect. ` +
        'The owner must reconnect the host with its fingerprint.',
    );
    this.name = 'SshHostKeyNotPinnedError';
  }
}

/** An error `ssh2` emits: its `level` says where the connection failed. */
export interface Ssh2Error extends Error {
  readonly level?: string;
  readonly code?: string;
}

/** The network error code `ssh2` passes on (`ECONNREFUSED`), or `null`. */
function networkCodeOf(err: Ssh2Error): string | null {
  const code = err.code ?? /\b(E[A-Z]{2,20})\b/.exec(err.message ?? '')?.[1];
  return typeof code === 'string' && /^E[A-Z]{2,20}$/.test(code) ? code : null;
}

/**
 * The connection's failure in the plugin's words. Typed for the host, which logs the
 * stage, the code and this sentence: `ssh2`'s own message is library wording (it names
 * formats and algorithms, never key material); the server's banner is never quoted.
 */
export function sshFailureOf(err: Ssh2Error, target: SshTarget): Error {
  const msg = err.message ?? '';
  const where = `${target.host}:${target.port}`;
  const code = networkCodeOf(err);
  if (err.level === 'client-authentication' || /authentication/i.test(msg)) {
    return new UpstreamAuthError(
      `ssh authentication failed on ${target.user}@${where} — the public key is not in authorized_keys, or the account is locked.`,
      401,
    );
  }
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'EHOSTUNREACH') {
    return new ServiceConnectionError(
      `ssh connection to ${where} refused — host unreachable or no SSH daemon on that port.`,
      'unreachable',
      code,
    );
  }
  if (code === 'ETIMEDOUT' || err.level === 'client-timeout' || /timed out/i.test(msg)) {
    return new ServiceConnectionError(`ssh connection to ${where} timed out.`, 'timeout', code);
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return new ServiceConnectionError(
      `ssh host '${target.host}' cannot be resolved.`,
      'unreachable',
      code,
    );
  }
  const stage = err.level === 'client-socket' ? 'socket' : 'handshake';
  return new ServiceConnectionError(
    `ssh connection to ${where} failed at the ${stage}: ${msg}`,
    stage,
    code,
  );
}

/** How long the format reason of an unreadable key may be. */
const KEY_REASON_MAX = 120;
/** How `ssh2` begins the error of a key it cannot parse. */
const UNREADABLE_KEY = /^Cannot parse privateKey:\s*/i;

function isUnreadableKey(err: unknown): err is Error {
  return err instanceof Error && UNREADABLE_KEY.test(err.message);
}

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

/**
 * The stored key `ssh2` cannot read, as a credential problem its owner fixes by
 * replacing the key. Only `ssh2`'s format reason is kept ("Malformed OpenSSH private
 * key"), cleaned to words: never a byte of the key.
 */
export function unreadableKeyRefusal(err: unknown): CredentialRefusal {
  const raw = err instanceof Error ? err.message : '';
  const words = raw
    .replace(UNREADABLE_KEY, '')
    .replace(/-----BEGIN[\s\S]*/g, '')
    .replace(/[A-Za-z0-9+/=_-]{41,}/g, '')
    .match(/[A-Za-z0-9.,()'-]+/g);
  const reason = (words ?? []).join(' ').slice(0, KEY_REASON_MAX).trim();
  return new CredentialRefusal(
    `the stored private key cannot be read (${reason === '' ? 'unknown format' : reason})`,
  );
}

/** The real transport : one `ssh2` client per command. */
export const ssh2Transport: SshTransport = {
  exec(target, cmd, options) {
    // `sshTarget()` never builds an unpinned target ; this guards any other caller.
    if (normalizeFingerprint(target.hostKeyFingerprint) === null) {
      return Promise.reject(new SshHostKeyNotPinnedError(target.host));
    }
    const start = Date.now();
    return new Promise<ExecResult>((resolve, reject) => {
      const conn = new Client();
      let stdout = '';
      let stderr = '';
      let truncated = false;
      let settled = false;
      let hostKeyMismatch: SshHostKeyMismatchError | null = null;

      const finish = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
        fn();
      };
      const fail = (err: Error): void => {
        finish(() => {
          conn.destroy();
          reject(err);
        });
      };
      const onAbort = (): void => fail(new Error('ssh command aborted by the gateway.'));

      const timer = setTimeout(
        () =>
          fail(new Error(`ssh command timed out after ${Math.round(options.timeoutMs / 1000)}s.`)),
        options.timeoutMs,
      );
      if (options.signal?.aborted) {
        onAbort();
        return;
      }
      options.signal?.addEventListener('abort', onAbort, { once: true });

      conn.on('ready', () => {
        conn.exec(cmd, (err, stream) => {
          if (err) {
            fail(sshFailureOf(err, target));
            return;
          }
          stream.on('data', (chunk: Buffer) => {
            if (stdout.length >= MAX_STDOUT_BYTES) {
              truncated = true;
              return;
            }
            stdout += chunk.toString('utf8');
            if (stdout.length > MAX_STDOUT_BYTES) {
              truncated = true;
              stdout = `${stdout.slice(0, MAX_STDOUT_BYTES)}\n[…truncated]`;
            }
          });
          stream.stderr.on('data', (chunk: Buffer) => {
            if (stderr.length < MAX_STDERR_BYTES) {
              stderr = (stderr + chunk.toString('utf8')).slice(0, MAX_STDERR_BYTES);
            }
          });
          stream.on('close', (code: number | null) => {
            finish(() => {
              conn.end();
              resolve({
                stdout,
                stderr,
                exit_code: typeof code === 'number' ? code : -1,
                duration_ms: Date.now() - start,
                truncated,
              });
            });
          });
        });
      });

      conn.on('error', (err: Ssh2Error) => {
        if (hostKeyMismatch) {
          fail(hostKeyMismatch);
          return;
        }
        fail(sshFailureOf(err, target));
      });

      // `ssh2` reads the key at once and throws when it cannot: the key, not the host.
      try {
        conn.connect({
          host: target.host,
          port: target.port,
          username: target.user,
          privateKey: target.privateKeyPem,
          readyTimeout: Math.min(options.timeoutMs, MAX_READY_TIMEOUT_MS),
          hostVerifier: (key: Buffer): boolean => {
            if (hostKeyMatches(target.hostKeyFingerprint, key)) return true;
            hostKeyMismatch = new SshHostKeyMismatchError(
              target.host,
              target.hostKeyFingerprint,
              fingerprintOf(key),
            );
            options.logger?.error('ssh host key mismatch', {
              host: target.host,
              expected: target.hostKeyFingerprint,
              actual: hostKeyMismatch.actual,
            });
            return false;
          },
        });
      } catch (err) {
        // `ssh2` reads the key before it opens a socket and throws when it cannot.
        fail(isUnreadableKey(err) ? unreadableKeyRefusal(err) : toError(err));
      }
    });
  },
};
