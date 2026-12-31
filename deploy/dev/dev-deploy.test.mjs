// The maintainers' host deploy (handbook gateway-release-and-migration, "The host vps-rp"):
// send.sh and host.sh run for real against a throw-away git repository, with a fake
// `docker` and a fake `ssh` on PATH. The fake ssh runs the remote command on this machine,
// so a deploy goes through both scripts as it would to the host; the fake docker records
// what it is asked and fails a start when told to.
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const HERE = resolve(fileURLToPath(import.meta.url), '..');

/**
 * The fake docker. `build -t` and `image rm` keep a list of images; `compose up` fails
 * when GATEWAY_IMAGE contains FAKE_DOCKER_FAIL (comma-separated), and first writes a
 * pre-migration copy on the instance's volume when it contains FAKE_DOCKER_MIGRATE;
 * `compose run` lists those copies; `compose exec` answers the commit of GATEWAY_IMAGE
 * short, as /healthz does; `compose ps` answers FAKE_DOCKER_STATE; `run` writes one pin
 * into its /out mount.
 */
const FAKE_DOCKER = `#!/usr/bin/env bash
set -eu
echo "docker $* [image=\${GATEWAY_IMAGE:-} instance=\${GATEWAY_INSTANCE:-}]" >>"$FAKE_STATE/docker.log"
images="$FAKE_STATE/images"
touch "$images"
case "$1" in
  build)
    while [ "$#" -gt 0 ]; do [ "$1" = -t ] && echo "$2" >>"$images"; shift; done ;;
  image)
    case "$2" in
      inspect) grep -qx "$3" "$images" ;;
      rm) grep -vx "$3" "$images" >"$images.new" || true; mv "$images.new" "$images" ;;
    esac ;;
  images) cat "$images" ;;
  run)
    while [ "$#" -gt 0 ]; do
      case "\${2:-}" in *:/out) out="\${2%:/out}"; mkdir -p "$out/notion"; echo pin >"$out/notion/index.mjs" ;; esac
      shift
    done ;;
  ps) echo "Up 2 minutes (healthy)" ;;
  compose)
    shift
    while [ "$#" -gt 0 ] && ! [[ "$1" =~ ^(up|exec|logs|run|ps|stop)$ ]]; do shift; done
    copies="$FAKE_STATE/pre-migration-\${GATEWAY_INSTANCE:-none}"
    case "\${1:-}" in
      up)
        if [ -n "\${FAKE_DOCKER_MIGRATE:-}" ]; then
          case "\${GATEWAY_IMAGE:-}" in *"$FAKE_DOCKER_MIGRATE"*) echo "gateway.db.$RANDOM.sqlite" >>"$copies" ;; esac
        fi
        for failing in \${FAKE_DOCKER_FAIL//,/ }; do
          case "\${GATEWAY_IMAGE:-}\${BROKER_IMAGE:-}" in *"$failing"*) exit 1 ;; esac
        done ;;
      exec) commit="\${GATEWAY_IMAGE#vaubaan-gateway:dev-}"; printf '%s' "\${commit:0:7}" ;;
      logs) echo "fake logs" ;;
      run) [ -f "$copies" ] && cat "$copies" || true ;;
      ps) echo "\${FAKE_DOCKER_STATE:-exited}" ;;
      stop) ;;
    esac ;;
esac
`;

/** The fake ssh: drops its options and the destination, runs the rest here with bash. */
const FAKE_SSH = `#!/usr/bin/env bash
set -eu
while [ "$#" -gt 0 ]; do
  case "$1" in -o) shift 2 ;; *@*) shift; break ;; *) shift ;; esac
done
echo "ssh $*" >>"$FAKE_STATE/ssh.log"
exec bash -c "$*"
`;

let work;
let repo;
let root;
let state;
let bin;

function run(command, args, { env = {}, cwd = repo, input } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    input,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_STATE: state,
      VAUBAAN_HOST_ROOT: root,
      VAUBAAN_WAIT_SECONDS: '5',
      VPS_HOST: 'host.test',
      VPS_USER: 'deploy',
      VPS_ROOT: root,
      MAIN_REF: 'main',
      FAKE_DOCKER_FAIL: '',
      FAKE_DOCKER_MIGRATE: '',
      FAKE_DOCKER_STATE: '',
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
      ...env,
    },
  });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

function git(...args) {
  const result = run('git', args);
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.out}`);
  return result.out.trim();
}

/** A commit of the throw-away repository, shaped like this one where the scripts look. */
function commit(message) {
  writeFileSync(join(repo, 'change.txt'), `${message}\n`);
  git('add', '-A');
  git('commit', '-q', '-m', message);
  return git('rev-parse', 'HEAD');
}

const send = (...args) => run('bash', [join(repo, 'deploy/dev/send.sh'), ...args]);
const host = (...args) => run('bash', [join(root, 'bin/host.sh'), ...args], { cwd: root });
const current = (instance, which = 'current') =>
  readFileSync(join(root, 'instances', instance, which), 'utf8').trim();
const dockerLog = () => readFileSync(join(state, 'docker.log'), 'utf8');

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'dev-deploy-'));
  repo = join(work, 'repo');
  root = join(work, 'srv');
  state = join(work, 'state');
  bin = join(work, 'bin');
  for (const dir of [repo, root, state, bin]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(bin, 'docker'), FAKE_DOCKER);
  writeFileSync(join(bin, 'ssh'), FAKE_SSH);
  chmodSync(join(bin, 'docker'), 0o755);
  chmodSync(join(bin, 'ssh'), 0o755);

  mkdirSync(join(repo, 'deploy/dev'), { recursive: true });
  mkdirSync(join(repo, 'deploy/docker'), { recursive: true });
  mkdirSync(join(repo, 'apps/gateway'), { recursive: true });
  mkdirSync(join(repo, 'apps/oauth-broker'), { recursive: true });
  for (const file of ['send.sh', 'host.sh', 'compose.yaml', 'broker.compose.yaml']) {
    copyFileSync(join(HERE, file), join(repo, 'deploy/dev', file));
  }
  writeFileSync(
    join(repo, 'deploy/docker/Dockerfile'),
    'FROM node:26.0.0-slim@sha256:abc AS base\n',
  );
  writeFileSync(join(repo, 'apps/oauth-broker/Dockerfile'), 'FROM scratch\n');
  writeFileSync(join(repo, 'apps/gateway/build-commit.txt'), '$Format:%H$\n');
  writeFileSync(join(repo, '.gitattributes'), 'apps/gateway/build-commit.txt export-subst\n');
  git('init', '-q', '-b', 'main');

  for (const instance of ['alpha', 'beta']) {
    mkdirSync(join(root, 'instances', instance), { recursive: true });
    writeFileSync(join(root, 'instances', instance, 'gateway.env'), 'VAUBAAN_PUBLIC_URL=x\n');
  }
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

describe('send.sh and host.sh, on a fake host', () => {
  it('deploys a commit of main to each instance in turn, builds its pair once, and records it', () => {
    const first = commit('first');
    const result = send('gateway', first, 'alpha', 'beta');
    expect(result.status, result.out).toBe(0);
    expect(current('alpha')).toBe(first);
    expect(current('beta')).toBe(first);
    // The archive is the tree, its commit stamped where /healthz reads it.
    expect(
      readFileSync(join(root, 'trees', first, 'apps/gateway/build-commit.txt'), 'utf8').trim(),
    ).toBe(first);
    expect(existsSync(join(root, 'plugins', first, 'notion/index.mjs'))).toBe(true);
    expect(dockerLog().match(/^docker build /gm)).toHaveLength(1);
    expect(dockerLog().match(/^docker run .*node:26\.0\.0-slim@sha256:abc/gm)).toHaveLength(1);
    expect(existsSync(join(root, 'bin/host.sh'))).toBe(true);

    const second = commit('second');
    expect(send('gateway', second, 'alpha').status).toBe(0);
    expect(current('alpha')).toBe(second);
    expect(current('alpha', 'previous')).toBe(first);
  });

  it('refuses a commit that is not on main, and sends nothing', () => {
    commit('first');
    git('checkout', '-q', '-b', 'topic');
    const branch = commit('on a branch');
    const result = send('gateway', branch, 'alpha');
    expect(result.status).toBe(1);
    expect(result.out).toContain('main only');
    expect(existsSync(join(state, 'ssh.log'))).toBe(false);
  });

  it('goes back to the previous pair on a failed start and stops before the next instance', () => {
    const first = commit('first');
    expect(send('gateway', first, 'alpha', 'beta').status).toBe(0);
    const second = commit('second');
    const result = run(
      'bash',
      [join(repo, 'deploy/dev/send.sh'), 'gateway', second, 'alpha', 'beta'],
      {
        env: { FAKE_DOCKER_FAIL: `dev-${second}` },
      },
    );
    expect(result.status, result.out).toBe(2);
    expect(result.out).toContain(`alpha: back to ${first}`);
    expect(current('alpha')).toBe(first);
    expect(current('beta')).toBe(first);
    expect(dockerLog()).not.toContain(`image=vaubaan-gateway:dev-${second} instance=beta`);
  });

  it('says a restore is needed, under the operator go, when the previous pair fails too', () => {
    const first = commit('first');
    expect(send('gateway', first, 'alpha').status).toBe(0);
    const second = commit('second');
    const result = run('bash', [join(repo, 'deploy/dev/send.sh'), 'gateway', second, 'alpha'], {
      env: { FAKE_DOCKER_FAIL: 'vaubaan-gateway:dev-' },
    });
    expect(result.status).toBe(3);
    expect(result.out).toContain("Restore under the operator's go");
    expect(current('alpha')).toBe(first);
  });

  it('never starts the previous pair once the new image migrated the store, and stops the new one', () => {
    const first = commit('first');
    expect(send('gateway', first, 'alpha', 'beta').status).toBe(0);
    const second = commit('second');
    const result = run(
      'bash',
      [join(repo, 'deploy/dev/send.sh'), 'gateway', second, 'alpha', 'beta'],
      { env: { FAKE_DOCKER_FAIL: `dev-${second}`, FAKE_DOCKER_MIGRATE: `dev-${second}` } },
    );
    expect(result.status, result.out).toBe(3);
    expect(result.out).toContain('migrated the store');
    expect(result.out).toContain('so that it does not restart in a loop');
    expect(result.out).toContain("Restore under the operator's go");
    const afterFirstDeploy = dockerLog().split(
      `image=vaubaan-gateway:dev-${second} instance=alpha`,
    )[1];
    expect(afterFirstDeploy).not.toMatch(
      new RegExp(`compose .* up .*image=vaubaan-gateway:dev-${first}`),
    );
    expect(dockerLog()).toMatch(
      new RegExp(`compose .* stop gateway \\[image=vaubaan-gateway:dev-${second} instance=alpha`),
    );
    expect(dockerLog()).not.toContain(`image=vaubaan-gateway:dev-${second} instance=beta`);
  });

  it('leaves the new image running when it migrated the store and still runs', () => {
    const first = commit('first');
    expect(send('gateway', first, 'alpha').status).toBe(0);
    const second = commit('second');
    const result = run('bash', [join(repo, 'deploy/dev/send.sh'), 'gateway', second, 'alpha'], {
      env: {
        FAKE_DOCKER_FAIL: `dev-${second}`,
        FAKE_DOCKER_MIGRATE: `dev-${second}`,
        FAKE_DOCKER_STATE: 'running',
      },
    });
    expect(result.status, result.out).toBe(3);
    expect(result.out).toContain(`${second} left running`);
    expect(dockerLog()).not.toMatch(/ stop gateway /);
  });

  it('refuses a tree that is not the archive of its commit', () => {
    const first = commit('first');
    mkdirSync(join(root, 'trees', first, 'apps/gateway'), { recursive: true });
    writeFileSync(join(root, 'trees', first, 'apps/gateway/build-commit.txt'), 'unknown\n');
    copyFileSync(join(HERE, 'host.sh'), join(work, 'host.sh'));
    const result = run('bash', [join(work, 'host.sh'), 'deploy', first, 'alpha'], { cwd: root });
    expect(result.status).toBe(1);
    expect(result.out).toContain('is not `git archive');
  });

  it('runs one deploy at a time on the host', () => {
    const first = commit('first');
    copyFileSync(join(HERE, 'host.sh'), join(work, 'host.sh'));
    writeFileSync(join(root, 'deploy.lock'), '');
    const holder = spawnSync(
      'flock',
      [
        join(root, 'deploy.lock'),
        'bash',
        '-c',
        `bash ${join(work, 'host.sh')} deploy ${first} alpha`,
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          FAKE_STATE: state,
          VAUBAAN_HOST_ROOT: root,
        },
      },
    );
    expect(holder.status).toBe(1);
    expect(`${holder.stdout}${holder.stderr}`).toContain('another deploy holds');
  });

  it('rolls an instance back to its previous pair, and status names both', () => {
    const first = commit('first');
    const second = commit('second');
    expect(send('gateway', first, 'alpha').status).toBe(0);
    expect(send('gateway', second, 'alpha').status).toBe(0);
    expect(send('rollback', 'alpha').status).toBe(0);
    expect(current('alpha')).toBe(first);
    expect(current('alpha', 'previous')).toBe(second);
    const status = host('status');
    expect(status.status).toBe(0);
    expect(status.out).toContain(`alpha\tcurrent ${first}\tprevious ${second}`);
    expect(status.out).toContain(`serves ${first.slice(0, 7)}`);
  });

  it('prints the compose variables of an instance pair, for a restore by hand', () => {
    const first = commit('first');
    expect(send('gateway', first, 'alpha').status).toBe(0);
    const env = host('env', 'alpha');
    expect(env.status).toBe(0);
    expect(env.out).toContain(`GATEWAY_IMAGE='vaubaan-gateway:dev-${first}'`);
    expect(env.out).toContain(`COMPOSE_FILE='${root}/trees/${first}/deploy/dev/compose.yaml'`);
    expect(env.out).toContain("COMPOSE_PROJECT_NAME='alpha'");
  });

  it('prunes only the trees, pins and own images no current or previous pair uses', () => {
    const first = commit('first');
    const second = commit('second');
    const third = commit('third');
    expect(send('gateway', first, 'alpha').status).toBe(0);
    expect(send('gateway', second, 'alpha').status).toBe(0);
    expect(send('gateway', third, 'alpha').status).toBe(0);
    writeFileSync(join(state, 'images'), `${readFileSync(join(state, 'images'), 'utf8')}caddy:2\n`);
    expect(host('prune').status).toBe(0);
    expect(existsSync(join(root, 'trees', first))).toBe(false);
    expect(existsSync(join(root, 'plugins', first))).toBe(false);
    for (const kept of [second, third]) {
      expect(existsSync(join(root, 'trees', kept))).toBe(true);
      expect(existsSync(join(root, 'plugins', kept))).toBe(true);
    }
    const images = readFileSync(join(state, 'images'), 'utf8');
    expect(images).not.toContain(`dev-${first}`);
    expect(images).toContain(`dev-${third}`);
    expect(images).toContain('caddy:2');
  });

  it('sends the broker of a tag with the compose files of main and starts it', () => {
    commit('first');
    git('tag', 'oauth-broker-v1.2.3');
    mkdirSync(join(root, 'broker'), { recursive: true });
    writeFileSync(join(root, 'broker/broker.env'), 'OAUTH_BROKER_CONFIG={}\n');
    const result = send('broker', '1.2.3');
    expect(result.status, result.out).toBe(0);
    const tree = join(root, 'trees/oauth-broker-v1.2.3');
    expect(existsSync(join(tree, 'apps/oauth-broker/Dockerfile'))).toBe(true);
    expect(existsSync(join(tree, 'deploy/dev/broker.compose.yaml'))).toBe(true);
    expect(readFileSync(join(root, 'broker/current'), 'utf8').trim()).toBe('1.2.3');
    expect(dockerLog()).toMatch(/^docker build .*-t vaubaan-oauth-broker:1\.2\.3/m);
  });
});
