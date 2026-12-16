/**
 * The resource tree's start steps 3 and 4, planned (handbook labels-migration, "After the move"):
 * "open" folds into root, rights follow their permission's level, never narrowed, once.
 */
import { describe, expect, it } from 'vitest';

import {
  planResourceTree,
  widerRight,
  type ServiceTree,
  type TreeRight,
  type TreeSnapshot,
} from './plan';

const R = (over: Partial<TreeRight> = {}): TreeRight => ({
  gate: 'approval',
  quota: 5,
  periodSeconds: 86_400,
  rateLimit: 10,
  rateWindowSeconds: 60,
  ...over,
});

const GITHUB: ServiceTree = {
  grant: ['branch'],
  levelsOf: new Map<string, readonly string[]>([
    ['github.contents-write', ['branch']],
    ['github.pr-list', ['root']],
    ['github.branch-protection-write', ['branch']],
    ['github.merge-protected', ['branch']],
    ['github.pr-merge', ['branch']],
    ['github.uncategorized-write', ['root', 'branch']],
  ]),
  carries: new Map([['github.pr-merge', 'github.merge-protected']]),
  singleResource: false,
};

function snapshot(over: Partial<TreeSnapshot> = {}): TreeSnapshot {
  return {
    accounts: [{ id: 'acc', service: 'github' }],
    labels: [
      { id: 'root', accountId: 'acc', name: '*root', builtin: 'account', level: null },
      { id: 'open', accountId: 'acc', name: '*open', builtin: 'open', level: null },
      { id: 'main', accountId: 'acc', name: 'main', builtin: null, level: null },
    ],
    rights: [],
    picks: [],
    holdingOpen: [],
    missionNames: new Map([['m1', 'Ship it']]),
    accountNames: new Map([['acc', 'Acme web']]),
    liveResources: [],
    ran: new Set(),
    ...over,
  };
}

const trees = new Map([['github', GITHUB]]);

describe('the wider of two rights', () => {
  it('is free if either is, the larger amounts over the shorter windows', () => {
    expect(
      widerRight(
        R({ gate: 'auto', quota: 2, periodSeconds: 3600 }),
        R({ quota: 9, rateLimit: 30, rateWindowSeconds: 30 }),
      ),
    ).toEqual({
      gate: 'auto',
      quota: 9,
      periodSeconds: 3600,
      rateLimit: 30,
      rateWindowSeconds: 30,
    });
  });
});

describe('step 3: "open" folds into root', () => {
  it('lands each right of "open" on root, the wider where both hold it, and deletes "open"', () => {
    const plan = planResourceTree(
      snapshot({
        rights: [
          { labelId: 'open', riskId: 'github.pr-list', ...R({ gate: 'auto' }) },
          { labelId: 'root', riskId: 'github.pr-list', ...R({ quota: 50 }) },
          { labelId: 'open', riskId: 'github.docs-read', ...R() },
        ],
      }),
      trees,
    );
    const [account] = plan.accounts;
    expect(account?.fold).toEqual({ openId: 'open', rootId: 'root' });
    expect(account?.rights.map((c) => [c.labelId, c.riskId, c.after.gate, c.after.quota])).toEqual([
      ['root', 'github.pr-list', 'auto', 50],
      ['root', 'github.docs-read', 'approval', 5],
    ]);
  });

  it('makes a mission holding "open" while it grants something pick root; never when it grants nothing', () => {
    const holding = { holdingOpen: [{ missionId: 'm1', labelId: 'open' }] };
    const granted = planResourceTree(
      snapshot({ ...holding, rights: [{ labelId: 'open', riskId: 'github.pr-list', ...R() }] }),
      trees,
    );
    expect(granted.accounts[0]?.picks).toEqual([
      { missionId: 'm1', missionName: 'Ship it', labelId: 'root', why: 'open', through: ['open'] },
    ]);
    expect(planResourceTree(snapshot(holding), trees).accounts[0]?.picks).toEqual([]);
  });

  it('turns "open" into root on an account that has none', () => {
    const plan = planResourceTree(
      snapshot({
        labels: [{ id: 'open', accountId: 'acc', name: '*open', builtin: 'open', level: null }],
      }),
      trees,
    );
    expect(plan.accounts[0]?.fold).toEqual({ openId: 'open', rootId: null });
  });
});

describe('step 4: rights follow their permission to its level', () => {
  const noOpen = snapshot().labels.filter((l) => l.builtin !== 'open');

  it('gives a split permission the right of the one it was split from, on the labels at its level', () => {
    const plan = planResourceTree(
      snapshot({
        labels: noOpen,
        rights: [{ labelId: 'main', riskId: 'github.merge-protected', ...R({ quota: 3 }) }],
      }),
      trees,
    );
    expect(plan.accounts[0]?.rights).toMatchObject([
      { labelId: 'main', riskId: 'github.pr-merge', before: null, why: 'carried' },
    ]);
    expect(plan.accounts[0]?.rights[0]?.after.quota).toBe(3);
  });

  it('lifts to root a permission at root now that a label of the owner held, and its missions pick root', () => {
    const plan = planResourceTree(
      snapshot({
        labels: noOpen,
        rights: [{ labelId: 'main', riskId: 'github.pr-list', ...R({ gate: 'auto' }) }],
        picks: [{ missionId: 'm1', labelId: 'main' }],
      }),
      trees,
    );
    const [account] = plan.accounts;
    expect(account?.rights).toMatchObject([
      {
        labelId: 'root',
        riskId: 'github.pr-list',
        why: 'moved-to-root',
        from: [{ why: 'moved-to-root', labelName: 'main', riskId: 'github.pr-list' }],
      },
    ]);
    expect(account?.picks).toMatchObject([
      { missionId: 'm1', labelId: 'root', why: 'moved-to-root', through: ['main'] },
    ]);
  });

  it('never lifts on an account of one resource, whose calls naming nothing reach that resource', () => {
    const plan = planResourceTree(
      snapshot({
        labels: noOpen,
        rights: [{ labelId: 'main', riskId: 'github.pr-list', ...R() }],
        picks: [{ missionId: 'm1', labelId: 'main' }],
        liveResources: [{ accountId: 'acc', ref: 'acme/web:main' }],
      }),
      new Map([['github', { ...GITHUB, singleResource: true }]]),
    );
    expect(plan.accounts).toEqual([]);
  });

  it("copies root's branch protection to the branch labels that write on branches", () => {
    const plan = planResourceTree(
      snapshot({
        labels: noOpen,
        rights: [
          { labelId: 'root', riskId: 'github.branch-protection-write', ...R({ quota: 1 }) },
          { labelId: 'main', riskId: 'github.merge-protected', ...R() },
        ],
      }),
      trees,
    );
    expect(plan.accounts[0]?.rights).toContainEqual(
      expect.objectContaining({
        labelId: 'main',
        riskId: 'github.branch-protection-write',
        why: 'branch-protection',
      }),
    );
  });

  it('runs each carry rule once: a second pass on what the first wrote changes nothing', () => {
    const first = planResourceTree(
      snapshot({
        labels: noOpen,
        rights: [{ labelId: 'main', riskId: 'github.merge-protected', ...R() }],
      }),
      trees,
    );
    expect(first.ran.map((r) => r.riskId)).toContain('github.pr-merge');
    const again = planResourceTree(
      snapshot({
        labels: noOpen,
        rights: [],
        ran: new Set(first.ran.map((r) => `${r.service}|${r.riskId}`)),
      }),
      trees,
    );
    expect(again.accounts).toEqual([]);
    expect(again.ran).toEqual([]);
  });

  it('leaves the accounts of a plugin not loaded for a later start, and says so', () => {
    const plan = planResourceTree(
      snapshot({ accounts: [{ id: 'acc', service: 'github' }], labels: noOpen }),
      new Map(),
    );
    expect(plan.waiting).toEqual(['github']);
    expect(plan.ran).toEqual([]);
  });

  it('records no rule of a service while one of its accounts has no label yet (the move not run)', () => {
    const before = planResourceTree(snapshot({ labels: [] }), trees);
    expect(before.accounts).toEqual([]);
    expect(before.ran).toEqual([]);
    const after = planResourceTree(
      snapshot({
        labels: noOpen,
        rights: [{ labelId: 'root', riskId: 'github.read-code', ...R() }],
      }),
      trees,
    );
    expect(after.ran.map((r) => r.riskId)).toContain('github.pr-merge');
  });
});
