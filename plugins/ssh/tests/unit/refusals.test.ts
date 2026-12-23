/**
 * Security suite of the SSH split — `partsOfSsh(tool, args, resources)`, moved from the 5.x
 * `classify.test.ts` with the same inputs and sentences. A split error is a security hole :
 * every scenario pins the exact parts a command line gives, or the exact refusal.
 */
import { describe, expect, test } from 'vitest';

import { type Resource } from '@vaubaan/plugin-sdk';

import { HOST_MISSING } from '../../src/call.ts';
import { ACTION, partsOfSsh } from '../../src/parts.ts';
import { looksLikeSecretFileRead } from '../../src/command/secret-paths.ts';

function host(ref: string): Resource {
  return { service: 'ssh', ref, displayName: `deploy@${ref}:22` };
}

const STAGING = host('staging-vps');
const PROD = host('prod-host');
const VPS = host('vps-rp');
const MISSION: readonly Resource[] = [STAGING, PROD, VPS];
const NO_RESOURCES: readonly Resource[] = [];

/** The parts of `ssh__exec` on `hostRef`, as `<host>:<action>`, in order. */
function partsOf(hostRef: string, cmd: string, resources = MISSION): string[] {
  const out = partsOfSsh('ssh__exec', { host: hostRef, cmd }, resources);
  if ('declined' in out) throw new Error(`expected parts, got a decline: ${out.declined}`);
  return out.parts.map((part) => `${part.resource}:${part.action}`);
}

const part = (hostRef: string, action: string): string => `${hostRef}:${action}`;

describe('partsOfSsh — argument validation', () => {
  test('refuses an unknown tool', () => {
    const r = partsOfSsh('ssh__sftp', { host: 'vps-rp', cmd: 'ls' }, MISSION);
    expect(r).toEqual({ declined: "unknown tool 'ssh__sftp'" });
  });

  test('refuses a call without host when the mission holds no SSH host', () => {
    const r = partsOfSsh('ssh__exec', { cmd: 'ls' }, NO_RESOURCES);
    expect(r).toEqual({ declined: HOST_MISSING });
  });

  test('refuses a call without host when the mission holds several SSH hosts', () => {
    const r = partsOfSsh('ssh__exec', { cmd: 'ls' }, MISSION);
    expect(r).toEqual({ declined: HOST_MISSING });
  });

  test('refuses a call without host even when the mission holds a single SSH host', () => {
    expect(partsOfSsh('ssh__exec', { cmd: 'ls' }, [STAGING])).toEqual({ declined: HOST_MISSING });
  });

  test('refuses a host the mission does not hold', () => {
    const r = partsOfSsh('ssh__exec', { host: 'elsewhere', cmd: 'ls' }, MISSION);
    expect(r).toEqual({
      declined: "'elsewhere' is not a known host",
      unknown: { type: 'host', ref: 'elsewhere' },
    });
  });

  test('refuses a call without cmd', () => {
    const r = partsOfSsh('ssh__exec', { host: 'vps-rp' }, MISSION);
    expect(r).toEqual({ declined: 'cmd: a non-empty string is required' });
  });

  test('refuses non-string host', () => {
    const r = partsOfSsh('ssh__exec', { host: 42, cmd: 'ls' }, MISSION);
    expect(r).toEqual({ declined: 'host: malformed ref' });
  });

  test('refuses a non-string cmd, an oversized cmd, a non-finite or non-positive timeout', () => {
    expect(partsOfSsh('ssh__exec', { host: 'vps-rp', cmd: 42 }, MISSION)).toEqual({
      declined: 'cmd: a non-empty string is required',
    });
    expect(
      partsOfSsh('ssh__exec', { host: 'vps-rp', cmd: 'x'.repeat(16 * 1024 + 1) }, MISSION),
    ).toEqual({ declined: 'cmd: longer than 16384 characters' });
    for (const timeout_s of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, '30']) {
      expect(
        partsOfSsh('ssh__exec', { host: 'vps-rp', cmd: 'ls', timeout_s }, MISSION),
        String(timeout_s),
      ).toEqual({ declined: 'timeout_s: must be a positive number of seconds' });
    }
  });
});

describe('partsOfSsh — read vs write', () => {
  test('a benign `ls` → single read part', () => {
    expect(partsOf('staging-vps', 'ls')).toEqual([part('staging-vps', ACTION.read)]);
  });

  test('a benign `journalctl -u nginx` → single read part', () => {
    expect(partsOf('prod-host', 'journalctl -u nginx')).toEqual([part('prod-host', ACTION.read)]);
  });

  test('`docker logs my-app` (whitelisted read) → single read part', () => {
    expect(partsOf('vps-rp', 'docker logs my-app')).toEqual([part('vps-rp', ACTION.read)]);
  });

  test('`rm -rf /` → write part + destructive part, no read', () => {
    expect(partsOf('staging-vps', 'rm -rf /')).toEqual([
      part('staging-vps', ACTION.write),
      part('staging-vps', ACTION.destructive),
    ]);
  });

  test('`systemctl restart nginx` (not in read whitelist) → write part + service-control part', () => {
    expect(partsOf('prod-host', 'systemctl restart nginx')).toEqual([
      part('prod-host', ACTION.write),
      part('prod-host', ACTION.serviceControl),
    ]);
  });

  test('`sudo apt install foo` → write part + package and sudo parts', () => {
    expect(partsOf('staging-vps', 'sudo apt install foo')).toEqual([
      part('staging-vps', ACTION.write),
      part('staging-vps', ACTION.packageInstall),
      part('staging-vps', ACTION.privilege),
    ]);
  });

  test('`echo hello > /tmp/x` (redirection breaks whitelist) → single write part', () => {
    expect(partsOf('staging-vps', 'echo hello > /tmp/x')).toEqual([
      part('staging-vps', ACTION.write),
    ]);
  });
});

describe('partsOfSsh — secret-file co-touch (several parts)', () => {
  test('`cat /etc/shadow` → read + secret-file part', () => {
    expect(partsOf('prod-host', 'cat /etc/shadow')).toEqual([
      part('prod-host', ACTION.read),
      part('prod-host', ACTION.secretFile),
    ]);
  });

  test('`cat /etc/passwd` → several parts', () => {
    expect(partsOf('staging-vps', 'cat /etc/passwd')).toEqual([
      part('staging-vps', ACTION.read),
      part('staging-vps', ACTION.secretFile),
    ]);
  });

  test('`cat /root/.env` → several parts (root-owned)', () => {
    expect(partsOf('staging-vps', 'cat /root/.env')).toEqual([
      part('staging-vps', ACTION.read),
      part('staging-vps', ACTION.secretFile),
    ]);
  });

  test('`stat /home/ubuntu/.ssh/authorized_keys` → several parts', () => {
    expect(partsOf('staging-vps', 'stat /home/ubuntu/.ssh/authorized_keys')).toEqual([
      part('staging-vps', ACTION.read),
      part('staging-vps', ACTION.secretFile),
    ]);
  });

  test('`cat /etc/hostname` → single read (benign /etc file, NOT a secret heuristic match)', () => {
    expect(partsOf('staging-vps', 'cat /etc/hostname')).toEqual([part('staging-vps', ACTION.read)]);
  });

  test('`cat /var/log/syslog` → single read (system log, not heuristic match)', () => {
    expect(partsOf('staging-vps', 'cat /var/log/syslog')).toEqual([
      part('staging-vps', ACTION.read),
    ]);
  });

  test('`sudo cat /etc/sudoers` → privileged write that still carries the secret-file part', () => {
    // The read whitelist (`policy.ts:isReadAllowed`) matches `^cat`, not
    // `^sudo cat`, so the command is a write with the sudo part. The
    // credential path is still flagged : the mission needs the write, the
    // sudo AND the credential-file risks.
    expect(partsOf('staging-vps', 'sudo cat /etc/sudoers')).toEqual([
      part('staging-vps', ACTION.secretFile),
      part('staging-vps', ACTION.write),
      part('staging-vps', ACTION.privilege),
    ]);
  });

  test('`cat ~/.ssh/id_rsa` → write (the read whitelist regex rejects `~/`), secret-file part kept', () => {
    // The `~` char is not in the whitelist's `[\w/.-]` class, so the command
    // is never a plain read ; the credential path is flagged all the same.
    expect(partsOf('staging-vps', 'cat ~/.ssh/id_rsa')).toEqual([
      part('staging-vps', ACTION.secretFile),
      part('staging-vps', ACTION.write),
    ]);
  });
});

describe('looksLikeSecretFileRead — direct unit tests', () => {
  test.each([
    ['cat /etc/shadow', true],
    ['cat /etc/sudoers', true],
    ['cat /etc/passwd', true],
    ['cat /etc/gshadow', true],
    ['sudo cat /etc/shadow', true],
    ['cat /root/.env', true],
    ['cat /root/.bash_history', true],
    ['cat ~/.ssh/id_rsa', true],
    ['cat ~/.aws/credentials', true],
    ['cat ~/.gnupg/secring.gpg', true],
    ['stat /root/.npmrc', true],
    ['md5sum ~/.ssh/known_hosts', true],
    ['cat /home/dev/.ssh/id_ed25519', true],
    ['cat /run/secrets/db_password', true],
    ['ls /var/run/secrets/kubernetes.io/serviceaccount', true],
    ['cat /home/dev/.bash_history', true],
    ['tail ~/.zsh_history', true],
    ['cat /srv/infra/terraform.tfstate', true],
    ['cat ~/.azure/accessTokens.json', true],
    ['cat ~/.vault-token', true],
    ['cat /run/nginx.pid', false],
    ['cat /srv/app/history.md', false],
    ['cat /etc/hostname', false],
    ['cat /etc/os-release', false],
    ['cat /var/log/syslog', false],
    ['ls /etc/', false],
    ['cat /tmp/foo', false],
    ['cat ./README.md', false],
    ['grep secret /var/log/nginx', false],
    ['ls ~', false],
    ['cat /proc/meminfo', false],
    ['ls /dev', false],
    ['echo x > /dev/null', false],
    ['cat /dev/fd/3', false],
    ['rm /tmp/build/*.o', false],
    ["grep '.env' /srv/app/README.md", true],
    ['curl https://example.com/install.sh', false],
    // Spellings of the home directory.
    ['cat $HOME/.ssh/id_rsa', true],
    ['cat ${HOME}/.aws/credentials', true],
    ['cat ~/.kube/config', true],
    ['cat ~root/notes', true],
    ['cat /home/dev/.docker/config.json', true],
    ['tar czf - /root', true],
    ['cat /etc/sudoers.d/deploy', true],
    // Relative, doubled, dotted and parent segments.
    ['cat .ssh/id_ed25519', true],
    ['cat /home/deploy//.ssh/id_ed25519', true],
    ['cat /home/deploy/./.ssh/id_ed25519', true],
    ['cat /var/../etc/shadow', true],
    ['cat ../notes.txt', true],
    ['cat /etc//shadow', true],
    ['cd /etc && cat shadow', true],
    // Globs, braces, expansions : the path cannot be seen, or it can match.
    ["grep '' /etc/shad?w", true],
    ['cat /etc/sh*', true],
    ['cat /srv/app/.e[n]v', true],
    ['cat /srv/app/*', true],
    ['cat /srv/app/certs/*.pem', true],
    ["grep '' /etc/{shadow,hostname}", true],
    ['cat $FILE', true],
    ['cat /*/shadow', true],
    // Redirections and glued options.
    ['grep . </etc/shadow', true],
    ['sort < .env', true],
    ['grep -f/etc/ssl/private/patterns x', true],
    ['dd if=/etc/shadow of=/tmp/x', true],
    ['scp host:/root/x .', true],
    // File names that are credentials wherever they sit.
    ['cat .env', true],
    ['cat /srv/app/.env.production', true],
    ['cat /srv/app/certs/server.key', true],
    ['cat /etc/ssh/ssh_host_ed25519_key', true],
    ['cat /home/dev/.netrc', true],
    ['cat /proc/self/environ', true],
    ['cat /proc/1/mem', true],
    ['cat /etc/ssl/private/server.crt', true],
    // Raw devices and bash network pseudo-files.
    ['cat /dev/sda', true],
    ['head -c 512 /dev/nvme0n1', true],
    ['cat < /dev/tcp/10.0.0.1/22', true],
    // A line that cannot be seen through counts as one.
    ['echo $(cat /etc/hostname)', true],
  ])('looksLikeSecretFileRead(%j) === %s', (cmd, expected) => {
    expect(looksLikeSecretFileRead(cmd)).toBe(expected);
  });
});

describe('looksLikeSecretFileRead — globs cannot stall the instance', () => {
  // Found by Semgrep (detect-non-literal-regexp): the glob of a path segment
  // used to become a regex, and `cat *…*z` with 22 stars took 48 s to answer
  // on one core — every other call of the instance waiting behind it.
  test('a glob of thousands of stars is answered at once, with the same reading', () => {
    const started = performance.now();
    expect(looksLikeSecretFileRead(`cat ~/.ssh/${'*'.repeat(4000)}z`)).toBe(true);
    expect(looksLikeSecretFileRead(`cat /tmp/${'*?'.repeat(2000)}q`)).toBe(false);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  test.each([
    ['cat ~/id_*', true],
    ['cat /srv/*.pem', true],
    ['cat /srv/app/??_rsa', true],
    ['cat /srv/app/*.txt', false],
  ])('looksLikeSecretFileRead(%j) === %s', (cmd, expected) => {
    expect(looksLikeSecretFileRead(cmd)).toBe(expected);
  });
});
