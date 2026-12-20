/**
 * A label offers the actions of its type only (risk model §4.7): on an SDK 6 account a right
 * on another type's action is refused at save, so what a label's rights show is what a mission
 * picking it carries, line for line (Refacto, 2026-12-20). GitHub 6.0.0: the repository is the
 * root, its branches the type an owner's label holds.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { GatewayRoot } from '../../../src/server/compose/root';
import { LabelWriteError } from '../../../src/server/store';
import { DAY_SECONDS } from '../../../src/lib/labels/rights';
import { sortInto } from '../missions/labelled';
import { ADA, buildTestRoot, seedInstance, type SeededInstance } from '../missions/support';

const right = { gate: 'auto' as const, quota: 50, periodSeconds: DAY_SECONDS };

describe('a label offers the actions of its type only', () => {
  let root: GatewayRoot;
  let seeded: SeededInstance;

  beforeEach(async () => {
    root = await buildTestRoot();
    seeded = await seedInstance(root, ADA.issuer, {
      github: { repository: 'acme/app', branches: ['main', 'feat/a'] },
    });
  });
  afterEach(async () => {
    await root.close();
  });

  const refusal = (write: () => unknown): LabelWriteError => {
    try {
      write();
    } catch (err) {
      if (err instanceof LabelWriteError) return err;
      throw err;
    }
    throw new Error('the write passed');
  };

  /** The account's one label `work` on its branches, and the root label, with these rights. */
  const write = (rights: readonly { label: string; riskId: string }[]) =>
    root.store.accountSorting.replaceSorting(seeded.github.account.id, {
      labels: [{ name: 'work', level: 'branch' }],
      rules: [
        {
          label: 'work',
          operator: 'or',
          conditions: [{ field: 'name', glob: '*', negated: false }],
        },
      ],
      rights: rights.map((r) => ({ ...r, ...right })),
    });

  it("refuses a branch label a right on the repository's action, naming it; nothing is written", () => {
    const account = seeded.github.account;
    write([{ label: 'work', riskId: 'github.branch-write' }]);
    const before = root.store.accountSorting.sortingOf(account.id);

    const err = refusal(() => write([{ label: 'work', riskId: 'github.read-repository' }]));
    expect(err.reason).toBe('wrong-type');
    expect(err.message).toContain('work: github.read-repository is an action of root');
    expect(err.message).toContain('this label holds branch');
    expect(root.store.accountSorting.sortingOf(account.id)).toEqual(before);
  });

  it("refuses the root label a branch's action, and gives it the repository's", () => {
    const account = seeded.github.account;
    expect(refusal(() => write([{ label: '*root', riskId: 'github.branch-write' }])).reason).toBe(
      'wrong-type',
    );
    write([{ label: '*root', riskId: 'github.read-repository' }]);
    expect(root.store.accountSorting.sortingOf(account.id).rights.map((r) => r.riskId)).toEqual([
      'github.read-repository',
    ]);
  });

  it("a mission carries what the label's rights show, line for line", async () => {
    const account = seeded.github.account;
    sortInto(root, account, {
      work: {
        when: ['name *'],
        with: { rights: { 'github.branch-write': right, 'github.read-code': right } },
      },
    });
    const issued = await root.missions.service.issue(seeded.ada, {
      name: 'Ship on branches',
      accounts: [{ account_id: account.id, labels: ['work'] }],
    });
    if (!issued.ok) throw new Error('mission refused');
    const shown = issued.preview.accounts[0]?.labels.flatMap((l) => l.rights.map((r) => r.risk_id));
    expect(shown?.sort()).toEqual(issued.mission.lines.map((l) => l.riskId).sort());
    expect(shown?.sort()).toEqual(['github.branch-write', 'github.read-code']);
  });

  it("opening a label gives it its level's actions only: the mission's lines are the preview", async () => {
    const ada = { user: seeded.ada, groups: await root.store.groups.groupsOf(seeded.ada.id) };
    // GitHub 6.0.0 (a label of branches) and Vercel 5.x (a label of projects).
    for (const [account, label] of [
      [seeded.github.account, 'work'],
      [seeded.vercel.account, 'projects'],
    ] as const) {
      sortInto(root, account, { [label]: { when: ['name *'] } });
      const opened = await root.accounts.sorting.openLabel(ada, account.id, label, 'trusting');
      expect(opened.ok, account.service).toBe(true);
      const issued = await root.missions.service.issue(seeded.ada, {
        name: `Opened on ${account.service}`,
        accounts: [{ account_id: account.id, labels: [label] }],
      });
      if (!issued.ok) throw new Error(`${account.service}: mission refused`);
      const shown = issued.preview.accounts[0]?.labels.flatMap((l) =>
        l.rights.map((r) => r.risk_id),
      );
      expect(shown?.length, account.service).toBeGreaterThan(0);
      expect(shown?.sort(), account.service).toEqual(
        issued.mission.lines.map((l) => l.riskId).sort(),
      );
    }
  });
});
