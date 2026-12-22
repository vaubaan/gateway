/**
 * Identifier injection : what the arguments of `ssh__exec` — and the refs of
 * the mission's resources — may put in a part, and what reaches the host.
 *
 * Two positions :
 *   - `host` : the resource of every part, compared with the host of the credential.
 *     It is never dialled (the transport connects to the credential's host),
 *     so the rule is that only a hostname or an IPv4 address names a host —
 *     as an argument or as the ref of the mission's single resource — and
 *     that a refused value opens no connection ;
 *   - `cmd` : the command line. The string handed to the transport is the
 *     string that was split, character for character, and no hostile
 *     value is ever read as an inspection.
 *
 * Fed to the split (`parts`) AND to `execute`, over a recording transport.
 */
import { describe, expect, test } from 'vitest';

import { type ExecuteContext, type PartsOutcome, type Resource } from '@vaubaan/plugin-sdk';

import underTest, {
  createSshPlugin,
  hasBrace,
  HOST_MISSING,
  hasGlob,
  hostRef,
  lexCommandLine,
  sshTarget,
  type ExecResult,
  type SshTransport,
} from '../../src/index.ts';
import { executeContextOf } from '@vaubaan/plugin-sdk/testing';

const HOST = 'vps-1.example.com';
const FINGERPRINT = 'SHA256:' + 'A'.repeat(43);
const LONG = 'x'.repeat(5000);

/** The values every identifier position is fed. */
const HOSTILE: readonly string[] = [
  '..',
  '.',
  'a/../b',
  'a/b',
  '%2e%2e',
  '%2f',
  '..%2f',
  '',
  LONG,
  'a\nb',
  'a?x=1#y',
];

const resource = (ref: string): Resource => ({ service: 'ssh', ref, displayName: ref });

const credentialFor = (host: string) => ({
  kind: 'ssh-key' as const,
  privateKeyPem: '-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----\n',
  publicKey: 'ssh-ed25519 AAAA vaubaan-gateway',
  fields: { host, port: '22', user: 'deploy', host_key_fingerprint: FINGERPRINT },
  metadata: {},
});

function recordingTransport(): SshTransport & { calls: { host: string; cmd: string }[] } {
  const calls: { host: string; cmd: string }[] = [];
  const done: ExecResult = {
    stdout: '',
    stderr: '',
    exit_code: 0,
    duration_ms: 1,
    truncated: false,
  };
  return {
    calls,
    exec(target, cmd) {
      calls.push({ host: target.host, cmd });
      return Promise.resolve(done);
    },
  };
}

const ctx = (resources: readonly Resource[], host = HOST): ExecuteContext =>
  executeContextOf(underTest, {
    credential: credentialFor(host),
    fetch: () => Promise.reject(new Error('ssh plugin must not use fetch')),
    resources,
  });

/** `execute` over a recording transport ; a throw counts as a refusal. */
async function execute(
  args: Record<string, unknown>,
  resources: readonly Resource[],
): Promise<{ refused: boolean; calls: readonly { host: string; cmd: string }[] }> {
  const transport = recordingTransport();
  const plugin = createSshPlugin({ transport });
  try {
    const result = await plugin.execute(ctx(resources), 'ssh__exec', args);
    return { refused: result.isError === true, calls: transport.calls };
  } catch {
    return { refused: true, calls: transport.calls };
  }
}

/** The plugin's split of an `ssh__exec` call, as the host calls it. */
function partsOf(args: Record<string, unknown>, resources: readonly Resource[]): PartsOutcome {
  // `createSshPlugin` returns a `ServicePlugin`, on which `parts` is optional.
  if (!underTest.parts) throw new Error('ssh declares no parts');
  return underTest.parts('ssh__exec', args, resources);
}

/** The part of a plain read of `host`: what the 5.x slice `ssh.host[<host>].command.R` named. */
const readOf = (host: string) => ({ type: 'host', resource: host, action: 'ssh.exec-read' });

const label = (value: unknown): string =>
  typeof value === 'string' && value.length > 40
    ? `a ${value.length}-character value`
    : JSON.stringify(value);

const NAMED = HOSTILE.map((value) => [label(value), value] as const);

describe('host — a hostname or an IPv4 address, nothing else', () => {
  test('a hostile host argument is refused, even when a resource bears it', async () => {
    for (const [at, v] of NAMED) {
      // The mission holds a resource with that very ref : membership cannot be what refuses it.
      const mission = [resource(HOST), resource(v)];
      expect(partsOf({ host: v, cmd: 'uptime' }, mission), at).toHaveProperty('declined');
      const { refused, calls } = await execute({ host: v, cmd: 'uptime' }, mission);
      expect(refused, at).toBe(true);
      expect(calls, at).toHaveLength(0);
    }
  });

  test('a single resource whose ref is hostile names no host', async () => {
    for (const [at, v] of NAMED) {
      // No `host` argument : refused, the mission's single resource is never taken in its place.
      const mission = [resource(v)];
      expect(partsOf({ cmd: 'uptime' }, mission), at).toHaveProperty('declined');
      const { refused, calls } = await execute({ cmd: 'uptime' }, mission);
      expect(refused, at).toBe(true);
      expect(calls, at).toHaveLength(0);
    }
  });

  test('hostRef refuses anything but a hostname or an IPv4 address, as an argument and as a resource ref', async () => {
    for (const value of [
      'a b',
      'a]b',
      'host].command.R',
      '-oProxyCommand=id',
      '-v',
      'a_b',
      'a~b',
      'h\u0000',
      'h\r',
      ' vps-1',
      'vps-1 ',
      'vps-1.',
      '.vps-1',
      'vps/1',
      'user@vps-1',
      'vps-1:22',
      '::1',
      'vps\u200b-1',
      'vрs-1',
      'a'.repeat(254),
      42,
      null,
      ['vps-1'],
      { ref: 'vps-1' },
    ]) {
      const at = label(value);
      expect(hostRef(value), at).toBeNull();
      const asArgument = [resource(HOST)];
      expect(partsOf({ host: value, cmd: 'uptime' }, asArgument), at).toHaveProperty('declined');
      expect((await execute({ host: value, cmd: 'uptime' }, asArgument)).calls, at).toHaveLength(0);
      if (typeof value === 'string') {
        const asRef = [resource(value)];
        expect(partsOf({ cmd: 'uptime' }, asRef), at).toHaveProperty('declined');
        expect((await execute({ cmd: 'uptime' }, asRef)).calls, at).toHaveLength(0);
      }
    }
  });

  test('hostRef accepts a hostname or an IPv4 address, the part names it and the command runs on the credential host', async () => {
    for (const host of [
      'vps-1.example.com',
      '10.0.0.7',
      'localhost',
      'a',
      'Prod-DB.internal',
      '1a',
    ]) {
      expect(hostRef(host), host).toBe(host);
      const mission = [resource(host)];
      // Left out, the mission's single host is never taken in its place.
      expect(partsOf({ cmd: 'uptime' }, mission), host).toEqual({
        declined: HOST_MISSING,
      });
      expect((await execute({ cmd: 'uptime' }, mission)).calls, host).toHaveLength(0);
      for (const args of [{ host, cmd: 'uptime' }]) {
        const outcome = partsOf(args, mission);
        if ('declined' in outcome) throw new Error(`${host}: ${outcome.declined}`);
        expect(outcome.parts, host).toEqual([readOf(host)]);
        const transport = recordingTransport();
        const plugin = createSshPlugin({ transport });
        const result = await plugin.execute(ctx(mission, host), 'ssh__exec', args);
        expect(result.isError, host).toBeUndefined();
        expect(transport.calls, host).toEqual([{ host, cmd: 'uptime' }]);
      }
    }
  });

  test('the credential host goes through the same grammar', () => {
    for (const host of ['..', 'a/b', '-oProxyCommand=id', 'a b', '']) {
      expect(() => sshTarget(credentialFor(host))).toThrow(/field 'host'/);
    }
    expect(sshTarget(credentialFor(HOST)).host).toBe(HOST);
  });

  test('a host that is not the host of the credential opens no connection', async () => {
    const mission = [resource('10.0.0.7')];
    expect(partsOf({ host: '10.0.0.7', cmd: 'uptime' }, mission)).toHaveProperty('parts');
    const { refused, calls } = await execute({ host: '10.0.0.7', cmd: 'uptime' }, mission);
    expect(refused).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe('cmd — what is sent is what was split', () => {
  const mission = [resource(HOST)];

  test('a hostile command line is refused, or sent as it is and never as a read', async () => {
    for (const [at, v] of NAMED) {
      const outcome = partsOf({ host: HOST, cmd: v }, mission);
      const { refused, calls } = await execute({ host: HOST, cmd: v }, mission);
      if ('declined' in outcome) {
        expect(refused, at).toBe(true);
        expect(calls, at).toHaveLength(0);
        continue;
      }
      expect(outcome.parts, at).not.toContainEqual(readOf(HOST));
      expect(refused, at).toBe(false);
      expect(calls, at).toEqual([{ host: HOST, cmd: v }]);
    }
  });

  test('a command line reaches the transport unchanged', async () => {
    for (const cmd of [
      '  uptime  ',
      '\tuptime\n',
      'uptime\n\n',
      'ls -la /var/log\ntouch /tmp/x',
      'journalctl -u nginx --no-pager ; rm -rf /',
      "grep 'a b' /etc/hostname",
      'cat /etc/hostname # trailing comment',
      'echo été',
    ]) {
      const at = label(cmd);
      expect(partsOf({ host: HOST, cmd }, mission), at).toHaveProperty('parts');
      const { refused, calls } = await execute({ host: HOST, cmd }, mission);
      expect(refused, at).toBe(false);
      expect(calls, at).toEqual([{ host: HOST, cmd }]);
    }
  });

  test('a blank, overlong or non-string command line runs nothing', async () => {
    for (const cmd of ['', ' ', '\n', '\t \n', 'x'.repeat(16 * 1024 + 1), 42, null, ['uptime']]) {
      const at = label(cmd);
      expect(partsOf({ host: HOST, cmd }, mission), at).toHaveProperty('declined');
      const { refused, calls } = await execute({ host: HOST, cmd }, mission);
      expect(refused, at).toBe(true);
      expect(calls, at).toHaveLength(0);
    }
  });
});

describe('cmd — a character outside the BMP does not hide a glob or a brace', () => {
  const mission = [resource(HOST)];
  const READ = readOf(HOST);
  const on = (action: string) => ({ type: 'host', resource: HOST, action });
  const word = (line: string) => lexCommandLine(line).commands[0]!.words.at(-1)!;

  // `bare` holds one flag per UTF-16 unit of the word ; a quoted emoji is two
  // units, so reading the flags by code point saw the quoted half of the
  // emoji where the glob or the brace was.
  test.each(["cat '\u{1F600}'*", "ls /tmp/'\u{1F600}'?", "cat '\u{1F600}\u{1F600}'[ab]"])(
    'the glob of %j is seen',
    (line) => {
      expect(hasGlob(word(line))).toBe(true);
      // A word the profiler cannot read as one path is a write, never the plain read.
      const outcome = partsOf({ host: HOST, cmd: line }, mission);
      expect(outcome).toEqual({ parts: [on('ssh.exec-write')] });
      expect('parts' in outcome && outcome.parts).not.toContainEqual(READ);
    },
  );

  test.each([
    "cat '\u{1F600}\u{1F600}\u{1F600}\u{1F600}\u{1F600}\u{1F600}'{a,b}",
    "ls '\u{1F600}\u{1F600}\u{1F600}\u{1F600}\u{1F600}\u{1F600}\u{1F600}\u{1F600}'{,/x}",
  ])('the brace of %j is seen', (line) => {
    expect(hasBrace(word(line))).toBe(true);
    // A brace may expand to any path: a secret file and a write, never the plain read.
    const outcome = partsOf({ host: HOST, cmd: line }, mission);
    expect(outcome).toEqual({ parts: [on('ssh.exec-read-secret-files'), on('ssh.exec-write')] });
    expect('parts' in outcome && outcome.parts).not.toContainEqual(READ);
  });

  test('a quoted glob after an emoji stays a literal', () => {
    expect(hasGlob(word("cat '\u{1F600}*'"))).toBe(false);
    expect(hasBrace(word("cat \u{1F600}'{a,b}'"))).toBe(false);
  });
});
