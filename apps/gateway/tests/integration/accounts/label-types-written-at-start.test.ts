/**
 * The start writes down the type of every label still without one, with nothing else changed
 * (handbook labels-migration, "One resource type per label"; the bridge to the release that
 * requires a label's type): root holds `root`, an owner's label on a plugin granting one level
 * holds that level, on every account, revoked ones included. A resource discovery listed
 * without a type is still caught by its rule; the mission calls as before; nothing is audited;
 * a second start writes nothing. What the store writes from now on carries a type.
 *
 * Real composition root on the `:memory:` store, the Depot fixture (one level: `space`).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { labelTypesAtStart } from '../../../src/server/accounts/label-types-at-start';
import { resourcesByLabel } from '../../../src/server/accounts/label-placement';
import { silentLogger } from '../../../src/server/logging';
import {
  executionInstance,
  line,
  type ExecutionInstance,
  type IssuedMission,
} from '../../support/execution/testing';
import { rightsOfLines, sortAccount } from '../../support/store/labels';

const DEPOT_READ = 'depot.read';

describe('the start writes down the type of every label', () => {
  let instance: ExecutionInstance;
  beforeEach(async () => {
    instance = await executionInstance();
  });
  afterEach(async () => {
    await instance.close();
  });

  const step = () =>
    labelTypesAtStart({
      store: instance.root.store,
      registry: instance.root.registry,
      selfResources: [],
      audit: instance.root.store.auditWriter,
      logger: silentLogger,
    });

  const levels = (accountId: string) =>
    Object.fromEntries(
      instance.root.store.accountSorting.sortingOf(accountId).labels.map((l) => [l.name, l.level]),
    );

  async function issueStaging(): Promise<IssuedMission> {
    const { root, account } = instance;
    sortAccount(root.store, account.id, {
      labels: {
        staging: {
          when: ['identifier app-staging', 'identifier scratch'],
          rights: rightsOfLines([line(DEPOT_READ)]),
        },
      },
    });
    const issued = await root.missions.service.issue(instance.ada, {
      name: 'Staging',
      accounts: [{ account_id: account.id, labels: ['staging'] }],
      expires_at: null,
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    return { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix };
  }

  it('writes what the store already read, and every call answers as before', async () => {
    const { root, account } = instance;
    const mission = await issueStaging();
    // As a store of an earlier release holds them: no type on the labels, nor on `scratch`.
    root.store.db.prepare('UPDATE labels SET level = NULL WHERE account_id = ?').run(account.id);
    root.store.db
      .prepare("UPDATE account_resources SET level = NULL WHERE account_id = ? AND ref = 'scratch'")
      .run(account.id);
    const answers = async () => ({
      scratch: (await instance.call(mission, 'depot__read_item', { space: 'scratch', item: 'a' }))
        .error?.data,
      prod: (await instance.call(mission, 'depot__read_item', { space: 'app-prod', item: 'a' }))
        .error?.data,
    });
    const before = await answers();
    expect(before.scratch).toBeUndefined();
    const auditBefore = (await root.store.audit.list({ kind: 'admin' })).length;

    const done = await step();
    expect(done).toEqual([
      {
        accountId: account.id,
        filled: [
          { labelId: expect.any(String) as string, name: '*root', level: 'root' },
          { labelId: expect.any(String) as string, name: 'staging', level: 'space' },
        ],
        typed: [],
        split: [],
      },
    ]);
    expect(levels(account.id)).toEqual({ '*root': 'root', staging: 'space' });
    // `scratch`, listed without a type, is still caught by the typed rule.
    expect(await answers()).toEqual(before);
    expect((await root.store.audit.list({ kind: 'admin' })).length).toBe(auditBefore);
    expect(await step()).toEqual([]);
  });

  it("writes a one-level plugin's type on its resources stored without one; every resource stays in its label", async () => {
    const { root, account } = instance;
    const mission = await issueStaging();
    root.store.db
      .prepare('UPDATE account_resources SET level = NULL WHERE account_id = ?')
      .run(account.id);
    const paths = root.registry.get(account.service)?.plugin.paths ?? null;
    const placement = async () =>
      Object.fromEntries(
        [
          ...resourcesByLabel(
            paths,
            root.store.accountSorting.sortingOf(account.id),
            await root.store.accounts.listResources(account.id),
            () => false,
          ),
        ].map(([labelId, resources]) => [labelId, resources.map((r) => r.ref).sort()]),
      );
    const resourceLevels = async () =>
      (await root.store.accounts.listResources(account.id)).map((r) => r.level);
    const answers = async () =>
      Promise.all(
        ['scratch', 'app-staging', 'app-prod'].map(
          async (space) =>
            (await instance.call(mission, 'depot__read_item', { space, item: 'a' })).error?.data,
        ),
      );
    const before = { placement: await placement(), answers: await answers() };
    expect((await resourceLevels()).every((level) => level === null)).toBe(true);
    const auditBefore = (await root.store.audit.list({ kind: 'admin' })).length;

    await step();
    expect((await resourceLevels()).every((level) => level === 'space')).toBe(true);
    expect(await placement()).toEqual(before.placement);
    expect(await answers()).toEqual(before.answers);
    expect((await root.store.audit.list({ kind: 'admin' })).length).toBe(auditBefore);
  });

  it('types a revoked account too, and only root while its plugin is not loaded', async () => {
    const { root, account } = instance;
    sortAccount(root.store, account.id, { labels: { staging: { when: ['identifier scratch'] } } });
    root.store.db.prepare('UPDATE labels SET level = NULL WHERE account_id = ?').run(account.id);
    root.store.db.prepare("UPDATE accounts SET status = 'revoked' WHERE id = ?").run(account.id);
    await step();
    expect(levels(account.id)).toEqual({ '*root': 'root', staging: 'space' });

    root.store.db.prepare('UPDATE labels SET level = NULL WHERE account_id = ?').run(account.id);
    root.store.db.prepare("UPDATE accounts SET service = 'unloaded' WHERE id = ?").run(account.id);
    await step();
    expect(levels(account.id)).toEqual({ '*root': 'root', staging: null });
  });

  it('writes a type on what the store writes from now on', async () => {
    const { root, account } = instance;
    expect(levels(account.id)).toEqual({ '*root': 'root' });
    const ada = { user: instance.ada, groups: await root.store.groups.groupsOf(instance.ada.id) };
    const saved = await root.accounts.sorting.save(ada, account.id, {
      labels: [{ name: 'staging' }],
      rules: [
        {
          label: 'staging',
          operator: 'or',
          future: 'auto',
          conditions: [{ field: 'identifier', glob: 'scratch', negated: false }],
        },
      ],
      revision: root.store.accountSorting.revisionOf(account.id),
    });
    expect(saved).toMatchObject({ ok: true });
    expect(levels(account.id)).toEqual({ '*root': 'root', staging: 'space' });
  });
});
