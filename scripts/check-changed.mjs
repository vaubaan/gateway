#!/usr/bin/env node
/**
 * `npm run check:changed`: the local check of a change, before each commit. Only
 * what the change can break, and only the change: what the working tree and the
 * index hold against HEAD, untracked files included. A commit already made is not
 * checked again, however long the branch.
 *
 *   npm run check:changed                        the change since HEAD
 *   npm run check:changed -- --base origin/main  everything since the merge base
 *                                                with that ref, working tree
 *                                                included: the full check of a
 *                                                branch, once before a release
 *
 * CI runs for releases only (.github/workflows/ci.yml, docs/workflow/coding-workflow.md).
 *
 *   1. type-check of the workspaces a changed file belongs to, and of every
 *      workspace that depends on them, transitively (scripts/type-check.mjs);
 *   2. ESLint (one run per workspace) and Prettier on the changed files;
 *   3. the Vitest tests related to the changed files (`vitest related`; with
 *      `--base`, `vitest --changed <base>`), the tests that run the changed code in a
 *      child process (`SPAWNING_TESTS`), and with `--base` only the structural tests,
 *      which read the whole tree and no import ties to a change;
 *   4. when the Next config, the gateway's dependencies or the Dockerfile changed, the
 *      Next build and the tests that read its standalone output (skipped without it);
 *   5. the harness linters on the docs, the workflows (actionlint with shellcheck, the
 *      version CI fetches, from its Docker image) when one changed, and shellcheck on
 *      the changed shell scripts and git hooks;
 *   6. with `--base` and when Docker is here, the static analysis exactly as CI runs it (scripts/sast.sh:
 *      the Semgrep image and the semgrep/semgrep-rules commit ci.yml pins, cloned once
 *      into the ignored .semgrep-rules/), over the whole tree: a rule finds what a
 *      changed file breaks elsewhere too.
 *
 * Each step runs even when an earlier one failed; the exit code is 1 if any
 * failed. A failing step names its exit code, its signal or why it could not start
 * (scripts/step-outcome.mjs).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { stepOutcome, summaryLine } from './step-outcome.mjs';

const ROOT = resolve(import.meta.dirname, '..');

function git(...args) {
  const run = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr.trim()}`);
  return run.stdout.trim();
}

/**
 * `--base <ref>`, or null: the only argument.
 * @param {string[]} args
 * @returns {string | null}
 */
function baseRef(args) {
  if (args.length === 0) return null;
  if (args.length === 2 && args[0] === '--base' && args[1] !== '') return args[1];
  process.stderr.write(
    'usage: npm run check:changed [-- --base <ref>]\n' +
      '  without --base, the change since HEAD (working tree and index);\n' +
      '  --base origin/main, everything since the merge base with origin/main.\n',
  );
  process.exit(2);
}

const ref = baseRef(process.argv.slice(2));
const base = ref === null ? git('rev-parse', 'HEAD') : git('merge-base', ref, 'HEAD');
const since = ref === null ? 'HEAD' : base.slice(0, 8);
const changed = [
  ...new Set(
    [
      git('diff', '--name-only', '--diff-filter=d', base),
      git('ls-files', '--others', '--exclude-standard'),
    ]
      .join('\n')
      .split('\n')
      .filter((path) => path !== '' && existsSync(join(ROOT, path))),
  ),
];
if (changed.length === 0) {
  process.stdout.write(`Nothing changed since ${since}.\n`);
  process.exit(0);
}

/** @returns {{ dir: string, name: string, deps: string[] }[]} */
function workspaces() {
  /** @type {{ workspaces: string[] }} */
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  return manifest.workspaces.flatMap((pattern) => {
    const parent = pattern.replace(/\/\*$/, '');
    return readdirSync(join(ROOT, parent), { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() && existsSync(join(ROOT, parent, entry.name, 'package.json')),
      )
      .map((entry) => {
        const dir = join(parent, entry.name);
        const pkg = JSON.parse(readFileSync(join(ROOT, dir, 'package.json'), 'utf8'));
        const deps = Object.keys({
          ...pkg.dependencies,
          ...pkg.devDependencies,
          ...pkg.peerDependencies,
        });
        return { dir, name: pkg.name, deps };
      });
  });
}

const all = workspaces();
const touched = new Set(
  all.filter(({ dir }) => changed.some((path) => path.startsWith(`${dir}/`))).map((w) => w.name),
);
// A change outside every workspace (root config, shared tsconfig, lockfile)
// can reach any of them: all are checked.
const outside = changed.some(
  (path) =>
    !all.some(({ dir }) => path.startsWith(`${dir}/`)) &&
    /^(package(-lock)?\.json|tsconfig[^/]*\.json)$/.test(path),
);
for (let grew = true; grew;) {
  grew = false;
  for (const w of all) {
    if (!touched.has(w.name) && w.deps.some((dep) => touched.has(dep))) {
      touched.add(w.name);
      grew = true;
    }
  }
}
const dirs = outside
  ? all.map((w) => w.dir)
  : all.filter((w) => touched.has(w.name)).map((w) => w.dir);

const results = [];
function step(title, command, args) {
  process.stdout.write(`\n▶ ${title}\n`);
  const run = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit' });
  const outcome = stepOutcome(run);
  if (!outcome.ok) process.stdout.write(`\n▲ ${title}: ${outcome.detail}\n`);
  results.push({ title, ...outcome });
}

process.stdout.write(`${changed.length} files changed since ${since}.\n`);
if (dirs.length > 0) {
  step(`type-check: ${dirs.join(', ')}`, process.execPath, ['scripts/type-check.mjs', ...dirs]);
}
const lintable = changed.filter((path) => /\.(c|m)?(j|t)sx?$/.test(path));
// One ESLint per workspace (and one for the files outside any): the type-aware rules load each
// workspace's program, and one process over a whole branch outgrew the memory of a shared
// machine and was killed without a word (2026-12-23).
const lintGroups = new Map();
for (const path of lintable) {
  const owner = all.find(({ dir }) => path.startsWith(`${dir}/`))?.dir ?? '.';
  lintGroups.set(owner, [...(lintGroups.get(owner) ?? []), path]);
}
for (const [owner, files] of lintGroups) {
  step(`eslint ${owner} (${files.length})`, process.execPath, [
    '--max-old-space-size=6144',
    'node_modules/eslint/bin/eslint.js',
    '--max-warnings=0',
    '--no-warn-ignored',
    ...files,
  ]);
}
step('prettier', process.execPath, [
  'node_modules/prettier/bin/prettier.cjs',
  '--check',
  '--ignore-unknown',
  ...changed,
]);
// The tests that import a changed file, and the changed tests themselves. With `--base`,
// Vitest reads the change from git itself.
step(
  'vitest (related to the change)',
  process.execPath,
  ref === null
    ? ['node_modules/vitest/vitest.mjs', 'related', '--run', '--passWithNoTests', ...changed]
    : ['node_modules/vitest/vitest.mjs', 'run', '--changed', base, '--passWithNoTests'],
);
// The structural tests read the whole tree without importing it (no hard-coded
// configuration, no forbidden import…): neither `related` nor `--changed` selects them.
// The whole tree is not the change: they run with `--base`, before a release.
if (ref !== null) {
  step('vitest (structural rules over the tree)', process.execPath, [
    'node_modules/vitest/vitest.mjs',
    'run',
    'apps/gateway/tests/unit/structural',
  ]);
}
// Tests that run code in a child process (plain Node, a CLI): Vitest sees no import from the
// test to that code, so `--changed` never selects them. Each names the sources it runs.
const SPAWNING_TESTS = [
  {
    test: 'packages/plugin-cli/tests/unit/plain-node.test.ts',
    inputs: /^(packages\/(plugin-cli|plugin-sdk)\/src\/|plugins\/_template\/)/,
  },
];
const spawning = SPAWNING_TESTS.filter(({ inputs }) => changed.some((path) => inputs.test(path)));
if (spawning.length > 0) {
  step('vitest (tests that run the changed code in a child process)', process.execPath, [
    'node_modules/vitest/vitest.mjs',
    'run',
    ...spawning.map(({ test }) => test),
  ]);
}
step('harness lint', 'npx', ['vaubaan-harness', 'lint']);

// What only a Next build shows (the standalone tree the image copies): built and checked,
// as CI's e2e job does, when the build's inputs changed.
const BUILD_INPUTS = /^(apps\/gateway\/(next\.config\.ts|package\.json)|deploy\/docker\/)/;
if (changed.some((path) => BUILD_INPUTS.test(path))) {
  step('next build of the gateway', 'npm', [
    'run',
    '-s',
    'build',
    '--workspace',
    '@vaubaan/gateway-app',
  ]);
  step('vitest (the standalone output and the demo)', process.execPath, [
    'node_modules/vitest/vitest.mjs',
    'run',
    '--project',
    'shared',
    '--no-isolate',
    'apps/gateway/tests/integration/standalone-',
    'apps/gateway/tests/integration/demo/',
  ]);
}

/** The actionlint version CI fetches (scripts/fetch-tool.sh), or null. */
function actionlintVersion() {
  const fetchTool = readFileSync(join(ROOT, 'scripts/fetch-tool.sh'), 'utf8');
  return /actionlint\/x64\)\s*\n\s*version=([\d.]+)/.exec(fetchTool)?.[1] ?? null;
}

/** The Semgrep image and the rules commit the CI pins (ci.yml), or null when unreadable. */
function sastPins() {
  const workflow = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  const image = /SEMGREP_IMAGE:\s*(\S+)/.exec(workflow)?.[1];
  const ref = /repository: semgrep\/semgrep-rules\s+ref: ([0-9a-f]{40})/.exec(workflow)?.[1];
  return image && ref ? { image, ref } : null;
}

const docker = spawnSync('docker', ['info'], { stdio: 'ignore' }).status === 0;

// The workflows, as CI's actionlint reads them, with shellcheck on every `run:`: the
// official image carries shellcheck, which a developer's machine may not.
const workflowsChanged = changed.some((path) => path.startsWith('.github/'));
const actionlint = actionlintVersion();
if (workflowsChanged && docker && actionlint !== null) {
  step(`actionlint ${actionlint} with shellcheck`, 'docker', [
    'run',
    '--rm',
    '-v',
    `${ROOT}:/repo`,
    '-w',
    '/repo',
    `rhysd/actionlint:${actionlint}`,
    '-color',
  ]);
}
// The changed shell scripts and git hooks, with the shellcheck of the same image (CI uses the
// runner's). A hook has no shebang: it runs under sh.
const present = (path) => existsSync(join(ROOT, path));
const shellGroups = [
  {
    label: 'shell scripts',
    args: [],
    files: changed.filter((p) => p.endsWith('.sh') && present(p)),
  },
  {
    label: 'git hooks',
    args: ['-s', 'sh'],
    files: changed.filter((p) => /^\.husky\/[^/_][^/]*$/.test(p) && present(p)),
  },
];
for (const group of shellGroups) {
  if (group.files.length === 0 || !docker || actionlint === null) continue;
  step(`shellcheck on ${group.files.length} ${group.label}`, 'docker', [
    'run',
    '--rm',
    '-v',
    `${ROOT}:/repo`,
    '-w',
    '/repo',
    '--entrypoint',
    'shellcheck',
    `rhysd/actionlint:${actionlint}`,
    ...group.args,
    ...group.files,
  ]);
}
const pins = sastPins();
if (ref === null) {
  process.stdout.write(
    '\n(structural rules and static analysis read the whole tree: run with --base origin/main before a release)\n',
  );
} else if (!docker || pins === null) {
  process.stdout.write(
    `\n(static analysis skipped: ${docker ? 'pins not found in ci.yml' : 'no Docker'}; CI runs it)\n`,
  );
} else {
  const rules = join(ROOT, '.semgrep-rules');
  if (!existsSync(rules)) {
    spawnSync(
      'git',
      ['clone', '-q', '--filter=blob:none', 'https://github.com/semgrep/semgrep-rules', rules],
      { stdio: 'inherit' },
    );
  }
  spawnSync('git', ['-C', rules, 'fetch', '-q', 'origin', pins.ref], { stdio: 'inherit' });
  spawnSync('git', ['-C', rules, 'checkout', '-q', pins.ref], { stdio: 'inherit' });
  // A worktree's .git points into the main repository: mount it where it says.
  const gitDir = git('rev-parse', '--git-common-dir');
  step('static analysis (scripts/sast.sh)', 'docker', [
    'run',
    '--rm',
    '--network',
    'none',
    '-v',
    `${ROOT}:/src`,
    '-v',
    `${resolve(ROOT, gitDir)}:${resolve(ROOT, gitDir)}`,
    '-w',
    '/src',
    pins.image,
    'sh',
    '-c',
    'git config --global --add safe.directory "*" && scripts/sast.sh /src/.semgrep-rules',
  ]);
}

process.stdout.write('\n');
for (const result of results) process.stdout.write(`${summaryLine(result)}\n`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
