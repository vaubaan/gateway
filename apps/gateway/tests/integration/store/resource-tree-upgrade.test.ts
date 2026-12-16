/**
 * The upgrade to the resource tree on real store files (handbook labels-migration, "After the
 * move" steps 1–4 and "Dry run before the deploy"; ADR a-plugin-declares-its-resource-tree-from-root).
 * The bar: nothing in prod breaks. Every call a mission could make before the upgrade still
 * passes after it, through the real doors; whatever is wider is in the report.
 *
 *   From an alpha.47 store (`writeAlpha47Store`, migrations up to 0057): the dry run leaves the
 *   file byte for byte and says the labels move runs first; then the upgraded gateway starts,
 *   (a) with `VAUBAAN_MIGRATE_LABELS=run`, or (b) by hand: a start, `migrate-labels`, a start.
 *   Either way `list_branches` (root's `read-repository`, carried from `read-code`), a clone at
 *   the git remote and the Depot space read pass; the start's report lies beside the store; a
 *   further start writes nothing. (Every key at both doors on route (b):
 *   `keys-survive-the-upgrade.test.ts`.)
 *
 *   From an alpha.50 store (`writeAlpha50Store`, migrations up to 0066, `*account` and
 *   `*open`): the dry run leaves the file byte for byte and reports the fold, the rights copied
 *   or widened and the widened missions; the gateway starts with the real GitHub and Vercel
 *   plugins; the calls that passed before pass, the widened missions are those the dry run
 *   listed, and a second start writes nothing.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { githubPlugin } from '@vaubaan/plugin-github';
import { createRegistry } from '@vaubaan/plugin-sdk';
import { vercelPlugin } from '@vaubaan/plugin-vercel';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { startInstance } from '../../../src/server/compose/boot';
import { buildRoot, getRoot, resetRoot, type GatewayRoot } from '../../../src/server/compose/root';
import { loadInstanceConfig } from '../../../src/server/config';
import { EXIT_OK, runMigrateLabelsCli } from '../../../src/server/migrate-labels/cli';
import { runResourceTreeCli } from '../../../src/server/resource-tree/dry-run';
import { openReadonlyDb } from '../../../src/server/store/db';
import { memoryStoreDeps } from '../../support/compose/testing';
import { DEPOT, depotPlugin } from '../../support/execution/testing';
import {
  env as alpha50Env,
  GITHUB_TOKEN as ALPHA_50_GITHUB_TOKEN,
  LABELS,
  MISSIONS,
  REPOSITORY as ALPHA_50_REPOSITORY,
  writeAlpha50Store,
  type MissionKey,
} from '../../support/store/alpha-50-store';
import {
  callTool,
  cloneWith,
  outcome,
  serveGitDoor,
  upstreams,
  type UpstreamCall,
} from '../../support/store/upgrade-doors';
import { FakeGithubHost } from '../git/fake-github-host';
import { env, GITHUB_TOKEN, REPOSITORY, SPACE, writeAlpha47Store } from './alpha-47-store';

// Real store files, starts, a command and git clones: past vitest's 5 s default.
vi.setConfig({ testTimeout: 60_000 });

const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

/** The dry run on `path`, as an operator runs it from the new image: the release's trees. */
async function dryRun(path: string): Promise<{ code: number; text: string }> {
  const out: string[] = [];
  const code = await runResourceTreeCli(
    ['--db', path],
    { stdout: (t) => out.push(t), stderr: (t) => out.push(t), uid: 1000 },
    { env: {} },
  );
  return { code, text: out.join('') };
}

/** The lines of one account's block of a report (`<name> (<service>)` to the blank line). */
function accountBlock(report: string, heading: string): string[] {
  const lines = report.split('\n');
  const start = lines.indexOf(heading);
  if (start < 0) return [];
  const end = lines.indexOf('', start);
  return lines.slice(start, end < 0 ? undefined : end);
}

/** GitHub's read-repository as the report names it: its catalog label, the id in brackets. */
const READ_REPOSITORY =
  'Read commits by id, tags, the branch list; clone or fetch with git (github.read-repository)';

/** The missions under WIDENED MISSIONS: `"<mission>" on <account>`. */
function widenedMissions(report: string): string[] {
  const lines = report.split('\n');
  const start = lines.findIndex((l) => l.startsWith('WIDENED MISSIONS'));
  if (start < 0) return [];
  const end = lines.indexOf('', start);
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .map((l) => l.replace(/^\s+- /, ''))
    .sort();
}

/** The missions under WIDENED THROUGH A LABEL THEY PICK: `"<mission>" on <account> (<labels>)`. */
function reachedMissions(report: string): string[] {
  const lines = report.split('\n');
  const start = lines.findIndex((l) => l.startsWith('WIDENED THROUGH A LABEL THEY PICK'));
  if (start < 0) return [];
  const end = lines.indexOf('', start);
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .map((l) => l.replace(/^\s+- /, ''))
    .sort();
}

/** Every row the start steps may write, to tell that a start wrote nothing. */
function treeState(path: string): unknown {
  const db = openReadonlyDb(path);
  try {
    return Object.fromEntries(
      [
        'SELECT * FROM labels ORDER BY id',
        'SELECT * FROM label_rights ORDER BY label_id, risk_id',
        'SELECT * FROM mission_labels ORDER BY mission_id, label_id',
        'SELECT * FROM mission_open_left_out ORDER BY mission_id, account_id',
        'SELECT * FROM resource_tree_carries ORDER BY service, risk_id',
        'SELECT mission_id, number FROM mission_versions ORDER BY mission_id, number',
        "SELECT COUNT(*) AS n FROM audit WHERE act = 'account-sorting-changed'",
      ].map((sql) => [sql, db.prepare(sql).all()]),
    );
  } finally {
    db.close();
  }
}

/** The start reports beside the store (the dry run's excluded). */
const startReports = (dir: string) =>
  readdirSync(dir)
    .filter((f) => f.startsWith('resource-tree-') && !f.startsWith('resource-tree-dry-run-'))
    .sort();

describe('the upgrade of an alpha.47 store to the resource tree', () => {
  let host: FakeGithubHost;
  let services: ReturnType<typeof upstreams>;

  beforeAll(async () => {
    host = await FakeGithubHost.start();
    await host.createRepository(REPOSITORY);
    host.acceptToken(GITHUB_TOKEN, { metadata: 'read', contents: 'read' });
    services = upstreams(host.fetch);
  });
  afterAll(async () => {
    await host?.close();
  });

  const rootDeps = (path: string, extra: Record<string, string> = {}) => ({
    loadConfig: () => loadInstanceConfig({ env: { ...env(path), ...extra } }),
    logWrite: () => undefined,
    buildRegistry: async () => createRegistry([depotPlugin().plugin, githubPlugin]),
    serviceFetch: services.fetch,
    requestRestart: memoryStoreDeps.requestRestart,
    bundled: memoryStoreDeps.bundled,
    passwords: memoryStoreDeps.passwords,
  });

  /** The three calls the alpha.47 mission made before the upgrade, through the real doors. */
  const expectEveryCallPasses = async (root: GatewayRoot, bearer: string) => {
    const before = services.calls.length;
    expect(
      outcome(
        await callTool(root, bearer, 'github__list_branches', { owner: 'acme', repo: 'app' }),
      ),
    ).toBe('passed');
    expect(services.calls.slice(before).map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET https://api.github.com/repos/${REPOSITORY}/branches`,
    ]);
    expect(
      outcome(
        await callTool(root, bearer, `${DEPOT}__read_item`, { space: SPACE, item: 'readme' }),
      ),
    ).toBe('passed');
    const door = await serveGitDoor(root.git.handle);
    try {
      const clone = await cloneWith(`${door.base}${REPOSITORY}.git`, bearer);
      expect(clone).toEqual({ code: 0, stderr: '' });
    } finally {
      await door.close();
    }
  };

  describe('route (a): VAUBAAN_MIGRATE_LABELS=run', () => {
    let dir: string;
    let path: string;
    let bearer: string;
    let dry: { code: number; text: string };
    let unchanged: boolean;

    beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), 'tree-upgrade-47a-'));
      path = join(dir, 'gateway.sqlite');
      bearer = (await writeAlpha47Store(path)).live[0]!.bearer;
      const before = sha(path);
      dry = await dryRun(path);
      unchanged = sha(path) === before;
      expect(await startInstance(rootDeps(path, { VAUBAAN_MIGRATE_LABELS: 'run' }))).toBe('ready');
    }, 120_000);
    afterAll(async () => {
      await resetRoot();
      rmSync(dir, { recursive: true, force: true });
    });

    it('dry run: the store stays byte for byte; the labels move would run first, then the tree plan', () => {
      expect(dry.code).toBe(EXIT_OK);
      expect(unchanged).toBe(true);
      expect(dry.text).toContain('(copied, never written)');
      expect(dry.text).toContain('The labels move never ran on it: planned on the copy first.');
      expect(dry.text).toContain('Resource tree start steps (DRY RUN: nothing written)');
      // The Depot is no plugin of the release: its step 4 waits for the start that loads it.
      expect(dry.text).toContain(`Waiting for their plugin (step 4 at a later start): ${DEPOT}.`);
      expect(dry.text).toContain(`COPIED root · ${READ_REPOSITORY}`);
    });

    it('the start runs the move then the tree steps: the report beside the store says what the dry run said', () => {
      const reports = startReports(dir);
      expect(reports).toHaveLength(1);
      const report = readFileSync(join(dir, reports[0]!), 'utf8');
      expect(report).not.toContain('DRY RUN');
      const heading = `${REPOSITORY} (github)`;
      expect(accountBlock(report, heading)).not.toEqual([]);
      expect(accountBlock(report, heading)).toEqual(accountBlock(dry.text, heading));
      expect(widenedMissions(report)).toEqual(widenedMissions(dry.text));
    });

    it('every call the mission made before still passes: list_branches, a clone, the Depot read', async () => {
      await expectEveryCallPasses(await getRoot(), bearer);
    });

    it('a further start writes nothing: no second report, no row changed', async () => {
      const state = treeState(path);
      await resetRoot();
      expect(await startInstance(rootDeps(path, { VAUBAAN_MIGRATE_LABELS: 'run' }))).toBe('ready');
      expect(startReports(dir)).toHaveLength(1);
      expect(treeState(path)).toEqual(state);
      await expectEveryCallPasses(await getRoot(), bearer);
    });
  });

  describe('route (b): a start, migrate-labels by hand, a start', () => {
    let dir: string;
    let path: string;
    let bearer: string;
    let root: GatewayRoot | undefined;

    beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), 'tree-upgrade-47b-'));
      path = join(dir, 'gateway.sqlite');
      bearer = (await writeAlpha47Store(path)).live[0]!.bearer;
      await (await buildRoot(rootDeps(path))).close();
      // The first start found no label: no tree step ran, none recorded (handbook, the trap).
      expect(startReports(dir)).toEqual([]);
      const err: string[] = [];
      const code = await runMigrateLabelsCli(['--db', path], {
        stdout: () => undefined,
        stderr: (t) => err.push(t),
        uid: 1000,
      });
      expect(err).toEqual([]);
      expect(code).toBe(EXIT_OK);
      root = await buildRoot(rootDeps(path));
    }, 120_000);
    afterAll(async () => {
      await root?.close();
      rmSync(dir, { recursive: true, force: true });
    });

    it('the start after the command runs the tree steps and writes its report beside the store', () => {
      const reports = startReports(dir);
      expect(reports).toHaveLength(1);
      const report = readFileSync(join(dir, reports[0]!), 'utf8');
      expect(report).toContain(`${REPOSITORY} (github)`);
      expect(report).toContain(`COPIED root · ${READ_REPOSITORY}`);
    });

    it('every call the mission made before still passes: list_branches, a clone, the Depot read', async () => {
      await expectEveryCallPasses(root!, bearer);
    });

    it('a further start writes nothing: no second report, no row changed', async () => {
      const state = treeState(path);
      await root?.close();
      root = await buildRoot(rootDeps(path));
      expect(startReports(dir)).toHaveLength(1);
      expect(treeState(path)).toEqual(state);
    });
  });
});

describe('the upgrade of an alpha.50 store to the resource tree', () => {
  let dir: string;
  let path: string;
  let host: FakeGithubHost;
  let services: ReturnType<typeof upstreams>;
  let bearers: Record<MissionKey, string>;
  let picksBefore: { mission_id: string; label_id: string }[];
  let dry: { code: number; text: string };
  let unchanged: boolean;
  let root: GatewayRoot | undefined;

  const picks = () => {
    const db = openReadonlyDb(path);
    try {
      return db
        .prepare('SELECT mission_id, label_id FROM mission_labels ORDER BY mission_id, label_id')
        .all() as { mission_id: string; label_id: string }[];
    } finally {
      db.close();
    }
  };

  const boot = () =>
    buildRoot({
      loadConfig: () => loadInstanceConfig({ env: alpha50Env(path) }),
      logWrite: () => undefined,
      buildRegistry: async () => createRegistry([githubPlugin, vercelPlugin]),
      serviceFetch: services.fetch,
      requestRestart: memoryStoreDeps.requestRestart,
      bundled: memoryStoreDeps.bundled,
      passwords: memoryStoreDeps.passwords,
    });

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'tree-upgrade-50-'));
    path = join(dir, 'gateway.sqlite');
    host = await FakeGithubHost.start();
    await host.createRepository(ALPHA_50_REPOSITORY);
    host.acceptToken(ALPHA_50_GITHUB_TOKEN, {
      metadata: 'read',
      contents: 'write',
      pull_requests: 'write',
      administration: 'write',
    });
    services = upstreams(host.fetch);
    bearers = await writeAlpha50Store(path);
    picksBefore = picks();
    const before = sha(path);
    dry = await dryRun(path);
    unchanged = sha(path) === before;
    root = await boot();
  }, 120_000);
  afterAll(async () => {
    await root?.close();
    await host?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('dry run: the store stays byte for byte', () => {
    expect(dry.code).toBe(EXIT_OK);
    expect(unchanged).toBe(true);
    // The move ran on this gateway: only the tree plan.
    expect(dry.text).not.toContain('The labels move never ran on it');
  });

  it('dry run: reports the fold, the rights copied or widened, and the widened missions', () => {
    const github = accountBlock(dry.text, `${ALPHA_50_REPOSITORY} (github)`);
    const vercel = accountBlock(dry.text, 'Vercel web (vercel)');
    // GitHub's "open" held nothing; Vercel's held the docs search, folded with the wider right.
    expect(github).toContain('  "open" folded into root and deleted');
    expect(vercel).toContain('  "open" folded into root and deleted');
    expect(vercel.join('\n')).toMatch(
      /WIDENED root · Read the team and its project list \(vercel\.read-account\): free, 100 per 1 d, 60 per 60 s \(was asks first, 10 per 1 d, 60 per 60 s; from "open": vercel\.read-account\)/,
    );
    // read-public carries read-account at root: the docs search keeps its right.
    expect(vercel.join('\n')).toMatch(
      /COPIED root · Look up the docs and domain prices \(vercel\.read-public\): free, 100 per 1 d/,
    );
    // read-repository carries read-code, and moved to root from the branch labels: the widest
    // (prod's narrower read-code widens nothing, so it is not named).
    expect(github.join('\n')).toContain(
      `COPIED root · ${READ_REPOSITORY}: free, 300 per 1 d, 120 per 60 s (new; carried from the permission it was split from: root: github.read-code; its calls name no resource now: features: github.read-code)`,
    );
    // pr-write moved to root from the branch labels' create-pr.
    expect(github.join('\n')).toMatch(/COPIED root · [^(]+\(github\.pr-write\): free, 50 per 1 d/);
    // Branch protection, now on the branch, copied from root to the labels writing on branches.
    for (const label of ['prod', 'features']) {
      expect(github.join('\n')).toContain(
        `COPIED ${label} · Modify branch protection (github.branch-protection-write): free, 5 per 1 d, 10 per 60 s (new; root's branch protection, now on the branch label: root: github.branch-protection-write)`,
      );
    }
    expect(widenedMissions(dry.text)).toEqual([
      `"${MISSIONS.docs.name}" on Vercel web`,
      `"${MISSIONS.feature.name}" on ${ALPHA_50_REPOSITORY}`,
    ]);
    // A right copied or widened on a label reaches the missions already picking it: named too.
    expect(reachedMissions(dry.text)).toEqual([
      `"${MISSIONS.feature.name}" on ${ALPHA_50_REPOSITORY} (features)`,
      `"${MISSIONS.lead.name}" on ${ALPHA_50_REPOSITORY} (features, prod, root)`,
    ]);
    expect(github.join('\n')).toContain(
      `COPIED root · Open or edit a pull request (github.pr-write): free, 50 per 1 d, 60 per 60 s (new; its calls name no resource now: features: github.create-pr)\n    reaches the missions picking root: "${MISSIONS.lead.name}"`,
    );
    // "root adds" names only what decides at root: read-code and branch protection, now at the
    // branch, are left out.
    expect(github).toContain(
      `  MISSION "${MISSIONS.feature.name}" now picks root (through features); root adds: Open or edit a pull request (github.pr-write), ${READ_REPOSITORY}`,
    );
    expect(vercel).toContain(
      `  MISSION "${MISSIONS.docs.name}" now picks root (it held "open", which is now root); root adds: Read the team and its project list (vercel.read-account), Look up the docs and domain prices (vercel.read-public)`,
    );
    expect(dry.text).toContain('2 mission(s) now pick root.');
  });

  it('the start widens exactly the missions the dry run listed, and its report says what the dry run said', () => {
    const before = new Set(picksBefore.map((p) => `${p.mission_id}|${p.label_id}`));
    const added = picks()
      .filter((p) => !before.has(`${p.mission_id}|${p.label_id}`))
      .map((p) => `${p.mission_id}|${p.label_id}`)
      .sort();
    expect(added).toEqual([
      `${MISSIONS.docs.id}|${LABELS.vcRoot}`,
      `${MISSIONS.feature.id}|${LABELS.ghRoot}`,
    ]);
    const reports = startReports(dir);
    expect(reports).toHaveLength(1);
    const report = readFileSync(join(dir, reports[0]!), 'utf8');
    expect(widenedMissions(report)).toEqual(widenedMissions(dry.text));
    for (const heading of [`${ALPHA_50_REPOSITORY} (github)`, 'Vercel web (vercel)']) {
      expect(accountBlock(report, heading)).toEqual(accountBlock(dry.text, heading));
    }
  });

  describe('every call that passed before still passes', () => {
    const github = (key: MissionKey, tool: string, args: Record<string, unknown>) =>
      callTool(root!, bearers[key], `github__${tool}`, { owner: 'acme', repo: 'app', ...args });
    const reached = (from: number): string[] =>
      services.calls.slice(from).map((c: UpstreamCall) => `${c.method} ${c.url}`);

    it("list_branches, on root's read-repository carried from read-code", async () => {
      const from = services.calls.length;
      expect(outcome(await github('lead', 'list_branches', {}))).toBe('passed');
      expect(reached(from)).toEqual([
        `GET https://api.github.com/repos/${ALPHA_50_REPOSITORY}/branches`,
      ]);
    });

    it("a pull request between two held branches: root's pr-write, the branches' create-pr", async () => {
      for (const [key, head, base] of [
        ['lead', 'feature/login', 'main'],
        ['feature', 'feature/login', 'feature/signup'],
      ] as const) {
        const from = services.calls.length;
        expect({
          key,
          outcome: outcome(await github(key, 'create_pull_request', { title: 't', head, base })),
        }).toEqual({ key, outcome: 'passed' });
        expect(reached(from)).toEqual([
          `POST https://api.github.com/repos/${ALPHA_50_REPOSITORY}/pulls`,
        ]);
      }
    });

    it("branch protection on main, on prod's right copied from root", async () => {
      const from = services.calls.length;
      const answer = await github('lead', 'update_branch_protection', {
        branch: 'main',
        required_status_checks: null,
        enforce_admins: true,
        required_pull_request_reviews: null,
        restrictions: null,
      });
      expect(outcome(answer)).toBe('passed');
      expect(reached(from)).toEqual([
        `PUT https://api.github.com/repos/${ALPHA_50_REPOSITORY}/branches/main/protection`,
      ]);
    });

    it('the Vercel docs search, on root\'s read-public, for the mission that held "open"', async () => {
      const from = services.calls.length;
      const answer = await callTool(root!, bearers.docs, 'vercel__search_vercel_documentation', {
        topic: 'routing',
      });
      expect(outcome(answer)).toBe('passed');
      expect(reached(from)).toEqual(['POST https://mcp.vercel.com/']);
    });

    it('stays refused for the mission that had left "open" out', async () => {
      const answer = await callTool(root!, bearers.deploy, 'vercel__search_vercel_documentation', {
        topic: 'routing',
      });
      expect(outcome(answer)).toMatch(/^refused: /);
    });
  });

  it('a second start writes nothing: no second report, no row changed', async () => {
    const state = treeState(path);
    await root?.close();
    root = await boot();
    expect(startReports(dir)).toHaveLength(1);
    expect(treeState(path)).toEqual(state);
  });
});
