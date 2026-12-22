/**
 * scripts/ci-verdict.sh: a release reuses the verdict of a green manual run of ci.yml on the
 * same commit, and checks everything otherwise. A wrong `green=true` would let a commit
 * skip its checks, so every doubt answers `green=false`. `gh` is replaced by a stub on PATH
 * that prints the API answer the test gives it.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'ci-verdict.sh');
const SHA = '0123456789abcdef0123456789abcdef01234567';
const THIS_RUN = 42;
const bin = mkdtempSync(join(tmpdir(), 'ci-verdict-'));
afterAll(() => rmSync(bin, { recursive: true, force: true }));

/**
 * Runs the script with a `gh` that prints `answer`, or fails when `answer` is null.
 * @param {unknown} answer
 * @returns {string}
 */
function verdict(answer) {
  const gh = join(bin, 'gh');
  writeFileSync(
    gh,
    answer === null
      ? '#!/bin/sh\necho "gh: HTTP 403" >&2\nexit 1\n'
      : `#!/bin/sh\ncat <<'JSON'\n${JSON.stringify(answer)}\nJSON\n`,
  );
  chmodSync(gh, 0o755);
  const run = spawnSync('bash', [SCRIPT, 'vaubaan/gateway', SHA, String(THIS_RUN)], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
  });
  expect(run.status).toBe(0);
  return String(run.stdout).trim();
}

/**
 * A run as the API lists it, with `fields` changed.
 * @param {Record<string, unknown>} fields
 */
const run = (fields) => ({
  id: 7,
  head_sha: SHA,
  head_branch: 'feat/x',
  event: 'workflow_dispatch',
  conclusion: 'success',
  html_url: 'runs/7',
  ...fields,
});

describe('the verdict a release reuses', () => {
  it('is green when a manual run of this very commit passed', () => {
    expect(verdict({ workflow_runs: [run({})] })).toBe('green=true');
  });

  it('is not green from this run itself, another commit, a push, a pull request or a failure', () => {
    expect(verdict({ workflow_runs: [run({ id: THIS_RUN })] })).toBe('green=false');
    expect(verdict({ workflow_runs: [run({ head_sha: 'f'.repeat(40) })] })).toBe('green=false');
    expect(verdict({ workflow_runs: [run({ event: 'push' })] })).toBe('green=false');
    expect(verdict({ workflow_runs: [run({ event: 'pull_request' })] })).toBe('green=false');
    expect(verdict({ workflow_runs: [run({ conclusion: 'failure' })] })).toBe('green=false');
    expect(verdict({ workflow_runs: [] })).toBe('green=false');
  });

  it('checks everything when the runs cannot be read', () => {
    expect(verdict(null)).toBe('green=false');
    expect(verdict('not the API')).toBe('green=false');
  });
});
