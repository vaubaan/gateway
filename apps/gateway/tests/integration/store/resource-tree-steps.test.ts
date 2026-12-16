/**
 * The resource tree's start steps 3 and 4 on a store file (handbook labels-migration, "After
 * the move" and "Dry run before the deploy"): the dry run reads a store, reports, and leaves
 * its file byte for byte as it was; the start's apply folds "open" into root, carries the
 * rights, records its run, and a second apply writes nothing.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { planAndReport } from '../../../src/server/resource-tree/at-start.ts';
import { runResourceTreeCli } from '../../../src/server/resource-tree/dry-run.ts';
import type { ServiceTree } from '../../../src/server/resource-tree/plan.ts';
import { openStore, SetCatalogIndex, type Store } from '../../../src/server/store';
import { ManualClock } from '../../../src/server/store/clock.ts';
import { openDb } from '../../../src/server/store/db.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';
import { StubEncryptor, TEST_RISK_IDS } from '../../support/store/testing';
import { AT, populateBeforeTree } from '../../support/store/tree-store.ts';

const TREES = new Map<string, ServiceTree>([
  [
    'supabase',
    {
      grant: ['project'],
      levelsOf: new Map<string, readonly string[]>([
        ['supabase.list-projects', ['root']],
        ['supabase.docs-search', ['root']],
        ['supabase.read-data', ['project']],
      ]),
      carries: new Map(),
      singleResource: false,
    },
  ],
  [
    'github',
    {
      grant: ['branch'],
      levelsOf: new Map<string, readonly string[]>([
        ['github.read-meta', ['root']],
        ['github.pr-list', ['root']],
      ]),
      carries: new Map(),
      singleResource: false,
    },
  ],
]);

const NOW = new Date('2026-12-16T09:00:00.000Z');
const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

describe('the resource tree start steps on a store file', () => {
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'resource-tree-'));
    path = join(dir, 'store.sqlite');
    const db = openDb({ path });
    runMigrations(
      db,
      loadMigrations().filter((m) => m.version < 67),
      new ManualClock(),
    );
    populateBeforeTree(db);
    const right = `INSERT INTO label_rights (label_id, risk_id, gate, quota, period_seconds, rate_limit, rate_window_seconds)
       VALUES (?, ?, ?, ?, 86400, 10, 60)`;
    db.prepare(right).run('acc-sb-open', 'supabase.docs-search', 'auto', 20);
    db.prepare(right).run('acc-gh-open', 'github.read-meta', 'auto', 500);
    db.prepare(right).run('acc-gh-prod', 'github.pr-list', 'approval', 7);
    db.prepare(
      "INSERT INTO label_migration_runs (id, ran_at, summary_json) VALUES ('run-1', ?, '{}')",
    ).run(AT);
    db.pragma('wal_checkpoint(TRUNCATE)');
    db.close();
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('dry run: reports the fold, the carried rights and the widened missions, and writes nothing to the store', async () => {
    const before = sha(path);
    const out: string[] = [];
    const code = await runResourceTreeCli(
      ['--db', path],
      { stdout: (t) => out.push(t), stderr: (t) => out.push(t), uid: 1000 },
      { trees: TREES, env: {}, now: () => NOW },
    );
    const text = out.join('');
    expect(code).toBe(0);
    expect(sha(path)).toBe(before);
    expect(text).toContain('(DRY RUN: nothing written)');
    expect(text).toContain('"open" folded into root and deleted');
    expect(text).toContain('WIDENED MISSIONS');
    expect(text).toContain('"one" on GitHub');
    expect(text).toMatch(/WIDENED root · github\.read-meta: free, 500 per 1 d/);
    expect(text).toMatch(/COPIED root · github\.pr-list: asks first, 7 per 1 d/);
    const files = readdirSync(dir).filter((f) => f.startsWith('resource-tree-dry-run-'));
    expect(files).toHaveLength(1);
  });

  it('apply: folds "open" into root, root picked where it held rights, recorded once; a second pass writes nothing', async () => {
    const store: Store = openStore({
      path,
      encryptor: new StubEncryptor(),
      catalog: new SetCatalogIndex(TEST_RISK_IDS),
    });
    try {
      const first = planAndReport({
        snapshot: store.resourceTree.snapshot(),
        trees: TREES,
        selfResources: [],
        now: NOW,
        dryRun: false,
      });
      store.resourceTree.apply(first.plan);
      const db = store.db;
      expect(db.prepare("SELECT COUNT(*) AS n FROM labels WHERE builtin = 'open'").get()).toEqual({
        n: 0,
      });
      expect(db.prepare('SELECT COUNT(*) AS n FROM mission_open_left_out').get()).toEqual({ n: 0 });
      expect(
        db
          .prepare(
            "SELECT risk_id, gate, quota FROM label_rights WHERE label_id = 'acc-gh-account' ORDER BY 1",
          )
          .all(),
      ).toEqual([
        { risk_id: 'github.pr-list', gate: 'approval', quota: 7 },
        { risk_id: 'github.read-meta', gate: 'auto', quota: 500 },
      ]);
      // m-1 held GitHub's "open", which granted something, and picks "prod": it picks root now.
      expect(
        db.prepare("SELECT label_id FROM mission_labels WHERE mission_id = 'm-1' ORDER BY 1").all(),
      ).toEqual([
        { label_id: 'acc-gh-account' },
        { label_id: 'acc-gh-prod' },
        { label_id: 'acc-sb-account' },
        { label_id: 'acc-sb-prod' },
      ]);
      // m-2 had unticked Supabase's "open": it picks nothing new.
      expect(
        db.prepare("SELECT label_id FROM mission_labels WHERE mission_id = 'm-2'").all(),
      ).toEqual([{ label_id: 'acc-sb-prod' }]);
      expect(db.pragma('foreign_key_check')).toEqual([]);

      const again = planAndReport({
        snapshot: store.resourceTree.snapshot(),
        trees: TREES,
        selfResources: [],
        now: NOW,
        dryRun: false,
      });
      expect(again.plan.accounts).toEqual([]);
      expect(again.plan.ran).toEqual([]);
      expect(again.report).toContain('Nothing to change.');
    } finally {
      await store.close();
    }
  });
});
