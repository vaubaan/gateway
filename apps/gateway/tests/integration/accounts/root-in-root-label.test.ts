/**
 * The account itself in the built-in label root (risk model §2.3, §4.7; intent "Read the account
 * itself in the root label, never in Unsorted"): on a GitHub 6.0.0 account, the repository is
 * the root resource, which discovery lists with the branches. Labels hold the branches; the
 * engine judges a part on the repository by the root label (`parts-gateway.ts` `holdingsOf`).
 *
 * What is proven here, over the real composition root:
 *
 *   - the sorting view puts the repository in the root label, marked `root`, caught by no rule:
 *     a rule matching it (`name *`) takes the branches only;
 *   - no rule leaves it in Unsorted: a rule on the branches' level leaves nothing unsorted;
 *   - a hand placement (an exact rule on its name, as "Put in…" wrote one) moves it nowhere:
 *     the edit's preview names no move and no Unsorted for it;
 *   - the mission says the same (`resourcesByLabel`): issuance lists it in the root label, and
 *     the mission page and the kit read a label of branches with its branches only;
 *   - a mission picking root alone holds the repository, so its git remote is given where an
 *     agent and a person read it: the catalog's `git_remote`, the mission card's section, the kit.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { GatewayRoot } from '../../../src/server/compose/root';
import type { SortingDraft } from '../../../src/server/accounts/sorting-service';
import { missionCardSection } from '../../../src/server/missions/card-section';
import { sortInto } from '../missions/labelled';
import { ADA, buildTestRoot, seedInstance, type SeededInstance } from '../missions/support';

const REPOSITORY = 'acme/app';

describe('the account itself, in the root label', () => {
  let root: GatewayRoot;
  let seeded: SeededInstance;

  beforeEach(async () => {
    root = await buildTestRoot();
    seeded = await seedInstance(root, ADA.issuer, {
      github: { repository: REPOSITORY, branches: ['main', 'feat/a'] },
    });
    // As GitHub 6.0.0's discovery lists them: the repository first, the root, then its branches.
    await root.store.accounts.syncDiscoveredResources(seeded.github.account.id, [
      { ref: REPOSITORY, displayName: REPOSITORY, serviceLabel: null, level: 'repository' },
      ...['main', 'feat/a'].map((branch) => ({
        ref: `${REPOSITORY}:${branch}`,
        displayName: branch,
        serviceLabel: null,
        level: 'branch',
        parent: REPOSITORY,
      })),
    ]);
  });
  afterEach(async () => {
    await root.close();
  });

  const ada = async () => ({
    user: seeded.ada,
    groups: await root.store.groups.groupsOf(seeded.ada.id),
  });
  const view = async () => {
    const found = await root.accounts.sorting.view(await ada(), seeded.github.account.id);
    if (!found.ok) throw new Error(found.reason);
    return found.value;
  };

  it('puts the repository in the root label, which a rule matching it does not take', async () => {
    sortInto(root, seeded.github.account, { work: { when: ['name *'] } });
    const sorting = await view();
    const rootLabel = sorting.labels.find((l) => l.builtin === 'root');
    expect(sorting.resources.find((r) => r.ref === REPOSITORY)).toEqual({
      ref: REPOSITORY,
      name: REPOSITORY,
      label: rootLabel?.name,
      rule: null,
      root: true,
    });
    expect(sorting.resources.filter((r) => r.label === 'work').map((r) => r.ref)).toEqual([
      `${REPOSITORY}:feat/a`,
      `${REPOSITORY}:main`,
    ]);
    expect(sorting.labels.find((l) => l.name === 'work')?.resources).toBe(2);
    expect(sorting.rules[0]?.catches).toBe(2);
  });

  it('never counts it in Unsorted', async () => {
    sortInto(root, seeded.github.account, { work: { when: ['level branch'] } });
    const sorting = await view();
    expect(sorting.unsorted).toEqual([]);
    expect(sorting.resources.find((r) => r.ref === REPOSITORY)?.root).toBe(true);
  });

  it('moves it nowhere by hand: an exact rule on its name places nothing', async () => {
    sortInto(root, seeded.github.account, { work: { when: ['name *'] } });
    const before = await view();
    const draft: SortingDraft = {
      revision: before.revision,
      labels: before.labels
        .filter((l) => l.builtin === null)
        .map((l) => ({ id: l.id, name: l.name })),
      rules: [
        {
          label: 'work',
          operator: 'or',
          conditions: [{ field: 'name', glob: REPOSITORY, negated: false }],
        },
        ...before.rules.map(({ label, operator, conditions }) => ({ label, operator, conditions })),
      ],
    };
    const preview = await root.accounts.sorting.preview(
      await ada(),
      seeded.github.account.id,
      draft,
    );
    if (!preview.ok) throw new Error(JSON.stringify(preview));
    expect(preview.value.moves).toEqual([]);
    expect(preview.value.unsorted).toEqual([]);
    expect(preview.value.rules[0]).toEqual({ catches: 0, shadowed: false });
  });

  it("says the same on the mission: the repository is in the root label, not in the branches' label", async () => {
    sortInto(root, seeded.github.account, {
      work: {
        when: ['name *'],
        with: { rights: { 'github.read-code': { quota: 5, periodSeconds: 86_400 } } },
      },
    });
    const branches = [`${REPOSITORY}:feat/a`, `${REPOSITORY}:main`];
    // Issuance: the labels a mission may pick, each with the resources the rules put in it.
    const context = await root.missions.service.issuanceContext(seeded.ada);
    const labels = context.find((a) => a.id === seeded.github.account.id)?.labels ?? [];
    const refsOf = (pick: (l: (typeof labels)[number]) => boolean) =>
      labels
        .filter(pick)
        .flatMap((l) => l.resources.map((r) => r.ref))
        .sort();
    expect(refsOf((l) => l.name === 'work')).toEqual(branches);
    expect(refsOf((l) => l.builtin === 'root')).toEqual([REPOSITORY]);

    const issued = await root.missions.service.issue(seeded.ada, {
      name: 'Read the branches',
      accounts: [{ account_id: seeded.github.account.id, labels: ['work'] }],
    });
    if (!issued.ok) throw new Error(JSON.stringify(issued));
    // The kit: the agent reads the branches in its label, not the repository.
    expect(issued.kit.agent_instructions).toContain(
      'the label "work" (now: `acme/app:feat/a`, `acme/app:main`);',
    );
    // The mission page: what the rules put in its picked label now.
    const detail = await root.missions.service.get(seeded.ada, issued.mission.id);
    const work = detail?.accounts[0]?.labels.find((l) => l.name === 'work');
    expect(work?.resources.map((r) => r.ref).sort()).toEqual(branches);
  });

  it('gives the git remote of the repository to a mission picking root alone', async () => {
    sortInto(
      root,
      seeded.github.account,
      { work: { when: ['name *'] } },
      { rights: { 'github.read-repository': { quota: 5, periodSeconds: 86_400 } } },
    );
    const issued = await root.missions.service.issue(seeded.ada, {
      name: 'Clone the repository',
      accounts: [{ account_id: seeded.github.account.id, labels: ['*root'] }],
    });
    if (!issued.ok) throw new Error(JSON.stringify(issued));
    const remote = `${root.config.publicUrl.origin}/git/github/${REPOSITORY}.git`;

    // The catalog: the repository, the one resource of the root label, carries its remote.
    const response = await root.execution.handlers.catalog(
      new Request(`${root.config.publicUrl.origin}/mcp/catalog`, {
        headers: { authorization: `Bearer ${issued.token.secret}` },
      }),
    );
    const catalog = (await response.json()) as {
      accounts: { service: string; resources: { ref: string; git_remote?: string }[] }[];
    };
    const github = catalog.accounts.find((c) => c.service === 'github');
    expect(github?.resources.map(({ ref, git_remote }) => ({ ref, git_remote }))).toEqual([
      { ref: REPOSITORY, git_remote: remote },
    ]);

    // The mission card: its GitHub section gives the remote.
    const detail = await root.missions.service.get(seeded.ada, issued.mission.id);
    const account = detail?.accounts.find((a) => a.id === seeded.github.account.id);
    expect(account?.resources.map((r) => r.ref)).toEqual([REPOSITORY]);
    const section = missionCardSection({
      registry: root.registry,
      publicUrl: root.config.publicUrl,
      service: 'github',
      items: (account?.resources ?? []).map((r) => ({ ref: r.ref, name: r.ref })),
    });
    expect(section?.lines).toContainEqual({ text: REPOSITORY, value: remote });

    // The kit: the clone line and the Git section of the instructions.
    expect(issued.kit.git).toContain(`git clone '${remote}'`);
    expect(issued.kit.agent_instructions).toContain(
      `This gateway is your git remote: \`${remote}\``,
    );
  });
});
