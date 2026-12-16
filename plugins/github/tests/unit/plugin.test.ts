/**
 * Mandatory structural suite of the github plugin (spec §10) : the SDK kit,
 * catalog coverage of every declared tool, the fallback lint, the
 * macro-actions at their trust levels and the credential spec. The classifier branches are pinned in
 * `classify.test.ts`, the risks each tool touches in `risk-catalog.test.ts`,
 * upstream calls in `execute.test.ts`.
 */
import { describe, expect, test } from 'vitest';

import {
  catalogPathIssues,
  missionCardIssues,
  toolPrefixFor,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  assertCatalogCoverage,
  assertIdentifiersRefused,
  assertLevelsMatchExamples,
  assertSlicesOnDataModel,
  policyFromMacroActions,
} from '@vaubaan/plugin-sdk/testing';

import {
  SERVICE_ID,
  TOOL,
  TOOL_PREFIX,
  classifyGithub,
  githubCatalog,
  githubCredential,
  githubPlugin,
} from '../../src/index.ts';
import { appRepo, executeCtx } from './fixtures.ts';

const repo = { owner: 'acme', repo: 'app' };

/** The plugin's own samples (`src/examples.ts`), on `acme/app`. */
const samples = githubPlugin.examples;
const resources: readonly Resource[] = [appRepo];

describe('github plugin — structural kit', () => {
  test('61 tools declared, all prefixed ; the names are those of identity.ts', () => {
    expect(TOOL_PREFIX).toBe(toolPrefixFor(SERVICE_ID));
    expect(githubPlugin.id).toBe(SERVICE_ID);
    expect(githubPlugin.tools).toHaveLength(61);
    for (const t of githubPlugin.tools) expect(t.name.startsWith(TOOL_PREFIX)).toBe(true);
    // The 61 MCP tools, then the git remote's two.
    expect([
      ...githubPlugin.tools.map((t) => t.name),
      githubPlugin.gitRemote.fetchTool,
      githubPlugin.gitRemote.pushTool,
    ]).toEqual(Object.values(TOOL));
  });

  test('every permission sits at its group’s level, root or the branch, each reached by a sample (SDK 5.0)', () => {
    assertLevelsMatchExamples(githubPlugin);
    expect(githubPlugin.paths.root.word).toEqual({
      one: 'whole repository',
      other: 'whole repositories',
    });
    const levelOf = Object.fromEntries(
      (githubCatalog.catalog.macro_actions ?? []).map((a) => [a.id, a.level]),
    );
    expect(levelOf).toEqual({
      'read-repository': 'root',
      search: 'root',
      discuss: 'root',
      release: 'root',
      'administer-repository': 'root',
      read: 'branch',
      propose: 'branch',
      ship: 'branch',
      'run-ci': 'branch',
      administer: 'branch',
    });
    // The four splits carry the old id's rights; branch protection keeps its id, at the branch.
    const carried = Object.fromEntries(
      githubCatalog.catalog.risks
        .filter((r) => r.carries_rights_of !== undefined)
        .map((r) => [r.id, r.carries_rights_of]),
    );
    expect(carried).toEqual({
      'github.read-repository': 'github.read-code',
      'github.pr-write': 'github.create-pr',
      'github.git-push-tag': 'github.git-push',
      'github.force-push-tag': 'github.force-push',
    });
  });

  test('every catalog pattern and every sample slice is a path of the data model', () => {
    expect(catalogPathIssues(githubPlugin)).toEqual([]);
    // Cardinalities included : `[*]` names only an entity that declares `unbounded`.
    assertSlicesOnDataModel(githubPlugin, samples, { resources });
  });

  test('every tool classifies to slices a named risk covers ; no sample slice lands on the fallback', () => {
    const report = assertCatalogCoverage(githubPlugin);
    // The 61 MCP tools and the git remote's two.
    expect(report.toolsChecked).toBe(63);
    // The 35 named risks, in catalog order ; the fallback is not among them.
    expect(report.risksTouched).toEqual([
      'github.read-code',
      'github.read-repository',
      'github.read-meta',
      'github.search-global',
      'github.feature-branch-write',
      'github.merge-protected',
      'github.workflow-write-via-file',
      'github.workflow-start',
      'github.workflow-rerun',
      'github.workflow-cancel',
      'github.artifact-delete',
      'github.deployment-review',
      'github.bulk-file-write',
      'github.create-pr',
      'github.pr-write',
      'github.comment-write',
      'github.label-write',
      'github.issue-write',
      'github.create-release',
      'github.delete-release',
      'github.release-edit',
      'github.release-publish',
      'github.release-asset-upload',
      'github.release-asset-delete',
      'github.branch-protection-write',
      'github.secret-write',
      'github.secret-delete',
      'github.variable-write',
      'github.variable-delete',
      'github.git-push',
      'github.git-push-tag',
      'github.force-push',
      'github.force-push-tag',
      'github.branch-delete',
      'github.tag-write',
    ]);
    // The two mint risks of the App are deprecated : no call touches them (catalog v9).
    expect(report.risksUntouched).toEqual([
      'github.mint-install-token-clone',
      'github.mint-install-token-push',
    ]);
    expect(report.fallbackHits).toEqual([]);
  });

  // What is executed is what was classified (SDK kit) : every string argument of
  // every sample above is fed the hostile identifiers, through `classify` and
  // through `execute`. The finer cases are in this plugin's identifier tests.
  test('hostile identifiers are refused by classify and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(githubPlugin, samples, {
      resources,
      context: (fetch, missionResources) => executeCtx(fetch, missionResources),
    });
    expect(report.toolsChecked).toBe(61);
    // Found by running the samples : the arguments that are a segment of a request path.
    expect([...new Set(report.pathIdentifiers.map((p) => p.argument))].sort()).toEqual([
      'branch',
      'name',
      'owner',
      'path',
      'ref',
      'repo',
      'sha',
      'tag',
      'workflow_id',
    ]);
    // Whatever classify refused, execute sent nothing for.
    expect(report.refusedByClassify).toBeGreaterThan(0);
    expect(report.nothingSent).toBeGreaterThanOrEqual(report.refusedByClassify);
  });

  test('no tool is left out on purpose : the CI acts are declared (risk model §7.2bis)', () => {
    expect(githubPlugin).not.toHaveProperty('excludedTools');
    const names = githubPlugin.tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        TOOL.runWorkflow,
        TOOL.rerunWorkflowRun,
        TOOL.rerunFailedJobs,
        TOOL.cancelWorkflowRun,
      ]),
    );
  });

  test('the fallback is the one catalog risk the samples leave out', () => {
    const named = githubCatalog.catalog.risks.filter((r) => !r.fallback).map((r) => r.id);
    expect(named).toHaveLength(37);
    expect(githubCatalog.catalog.risks.filter((r) => r.fallback).map((r) => r.id)).toEqual([
      'github.uncategorized-write',
    ]);
  });

  test('writes outside the branch conventions do land on the fallback, slice by slice', () => {
    const report = assertCatalogCoverage(
      githubPlugin,
      {
        ...samples,
        github__create_or_update_file: [
          { args: { ...repo, branch: 'wip-x', path: 'a.ts', content: '', message: 'm' } },
        ],
        // A merge into a branch outside both conventions has no named risk of its own.
        github__merge_pull_request: [{ args: { ...repo, pull_number: 1, base: 'wip-y' } }],
      },
      { resources },
    );
    expect(report.fallbackHits).toEqual([
      "'github__create_or_update_file' sample #1 slice #1",
      "'github__merge_pull_request' sample #1 slice #1",
    ]);
  });
});

describe('github catalog — macro-actions at a trust level', () => {
  const gates = (trustLevels: Parameters<typeof policyFromMacroActions>[1]) =>
    Object.fromEntries(
      policyFromMacroActions(githubPlugin, trustLevels).map((l) => [l.risk_id, l.gate]),
    );

  test('five groups at root, five on the branch ; catalog version 25', () => {
    expect(githubCatalog.catalog.macro_actions.map((a) => a.id)).toEqual([
      'read-repository',
      'search',
      'discuss',
      'release',
      'administer-repository',
      'read',
      'propose',
      'ship',
      'run-ci',
      'administer',
    ]);
    expect(githubCatalog.catalog.catalog_version).toBe(25);
  });

  test('run-ci : starting, re-running and cancelling ask first under Careful and Trusting, run freely only under Autonomous', () => {
    for (const trustLevel of ['careful', 'trusting'] as const) {
      expect(gates({ 'run-ci': trustLevel })).toMatchObject({
        'github.workflow-start': 'approval',
        'github.workflow-rerun': 'approval',
        'github.workflow-cancel': 'approval',
      });
    }
    expect(gates({ 'run-ci': 'autonomous' })).toMatchObject({
      'github.workflow-start': 'auto',
      'github.workflow-rerun': 'auto',
      'github.workflow-cancel': 'auto',
    });
  });

  // Intent let-my-agent-build-and-debug-my-ci, "Fetch what a run produced".
  test('deleting an artifact is a permission of its own, outside Read : Repairable, at a price, in Run CI', () => {
    const deletion = githubCatalog.catalog.risks.find((r) => r.id === 'github.artifact-delete');
    expect(deletion?.vector.reversibility).toBe('costly');
    const verbOf = (id: string) =>
      githubCatalog.catalog.macro_actions.find((a) => a.entries.some((e) => e.risk_id === id))?.id;
    expect(verbOf('github.artifact-delete')).toBe('run-ci');
    expect(Object.keys(gates({ read: 'autonomous' }))).not.toContain('github.artifact-delete');
    // Row 3, like the other Run CI acts : asked first under Careful and Trusting, free under Autonomous.
    expect(gates({ 'run-ci': 'careful' })['github.artifact-delete']).toBe('approval');
    expect(gates({ 'run-ci': 'trusting' })['github.artifact-delete']).toBe('approval');
    expect(gates({ 'run-ci': 'autonomous' })['github.artifact-delete']).toBe('auto');
  });

  test('read at Careful reads the mission repositories only ; the global search is a macro-action of its own', () => {
    expect(gates({ read: 'careful' })).toEqual({ 'github.read-code': 'auto' });
    expect(gates({ 'read-repository': 'careful' })).toEqual({
      'github.read-meta': 'auto',
      'github.read-repository': 'auto',
    });
    expect(gates({ search: 'careful' })).toEqual({ 'github.search-global': 'approval' });
  });

  test('propose at Careful writes on feature branches and proposes them, never on protected branches or admin surfaces', () => {
    const propose = gates({ propose: 'careful' });
    for (const id of [
      'github.feature-branch-write',
      'github.git-push',
      'github.bulk-file-write',
      'github.create-pr',
    ]) {
      expect(propose[id], id).toBe('auto');
    }
    // Pull requests, comments, labels and issues are the whole repository's : Discuss, at root.
    expect(gates({ discuss: 'careful' })).toEqual({
      'github.pr-write': 'auto',
      'github.comment-write': 'auto',
      'github.label-write': 'auto',
      'github.issue-write': 'auto',
    });
    // A force-push or a branch deletion is costly : it asks first.
    expect(propose['github.force-push']).toBe('approval');
    expect(propose['github.branch-delete']).toBe('approval');
    for (const id of [
      'github.merge-protected',
      'github.branch-protection-write',
      'github.workflow-write-via-file',
      'github.create-release',
      'github.delete-release',
      'github.tag-write',
      'github.workflow-start',
      'github.workflow-rerun',
      'github.workflow-cancel',
      'github.artifact-delete',
    ]) {
      expect(Object.keys(propose)).not.toContain(id);
    }
  });

  test('ship at Trusting merges on a protected branch ; release at Trusting : tags, releases and their files ask first, deleting a release left out at Careful', () => {
    expect(gates({ ship: 'trusting' })).toEqual({ 'github.merge-protected': 'approval' });
    expect(gates({ release: 'trusting' })).toEqual({
      'github.tag-write': 'approval',
      // A tag push is reversible : free, the tag itself asks first (`tag-write`).
      'github.git-push-tag': 'auto',
      'github.force-push-tag': 'approval',
      'github.create-release': 'approval',
      'github.delete-release': 'approval',
      'github.release-edit': 'approval',
      'github.release-publish': 'approval',
      'github.release-asset-upload': 'approval',
      'github.release-asset-delete': 'approval',
    });
    expect(Object.keys(gates({ release: 'careful' }))).not.toContain('github.delete-release');
  });

  test('administer : branch protection and workflow files on the branch, secrets and variables at root, ask first below Autonomous', () => {
    for (const trustLevel of ['careful', 'trusting'] as const) {
      expect(gates({ administer: trustLevel })).toEqual({
        'github.branch-protection-write': 'approval',
        'github.workflow-write-via-file': 'approval',
      });
      expect(gates({ 'administer-repository': trustLevel })).toEqual({
        'github.secret-write': 'approval',
        'github.secret-delete': 'approval',
        'github.variable-write': 'approval',
        'github.variable-delete': 'approval',
      });
    }
  });

  test('no macro-action of the catalog holds the fallback — the creator ticks "Anything else"', () => {
    const all = gates({
      'read-repository': 'autonomous',
      search: 'autonomous',
      discuss: 'autonomous',
      release: 'autonomous',
      'administer-repository': 'autonomous',
      read: 'autonomous',
      propose: 'autonomous',
      ship: 'autonomous',
      'run-ci': 'autonomous',
      administer: 'autonomous',
    });
    expect(Object.keys(all)).not.toContain('github.uncategorized-write');
    expect(gates({ 'anything-else': 'careful' })).toEqual({
      'github.uncategorized-write': 'approval',
    });
  });
});

describe('github credential spec — a fine-grained token', () => {
  test('the one way of connecting is a pasted fine-grained token, with its guide', () => {
    expect(githubCredential.kind).toBe('api-key');
    expect(githubCredential.fields.map((f) => [f.name, f.secret])).toEqual([
      ['token', true],
      ['repository', false],
    ]);
    expect(githubCredential.createUrl).toBe(
      'https://github.com/settings/personal-access-tokens/new?name=Vaubaan' +
        '&description=Vaubaan%20gateway%3A%20one%20repository%2C%20the%20permissions%20its%20tools%20use' +
        '&actions=write&administration=write&statuses=read&contents=write&deployments=write' +
        '&issues=write' +
        '&pull_requests=write&secrets=write&actions_variables=write&workflows=write',
    );
    // In the order of GitHub's token page, alphabetical, so the guide reads down it.
    expect(githubCredential.guide?.permissions.map((p) => p.name)).toEqual([
      'Actions',
      'Administration',
      'Commit statuses',
      'Contents',
      'Deployments',
      'Issues',
      'Metadata',
      'Pull requests',
      'Secrets',
      'Variables',
      'Workflows',
    ]);
  });

  test('the two mint risks of the App are deprecated, never removed', () => {
    const deprecated = githubCatalog.catalog.risks.filter((r) => r.deprecated).map((r) => r.id);
    expect(deprecated).toEqual([
      'github.mint-install-token-clone',
      'github.mint-install-token-push',
    ]);
    expect(githubPlugin.tools.map((t) => t.name)).not.toContain('github__mint_install_token');
  });

  test('classifier refuses a repository other than the one of the account', () => {
    const account = { fields: { repository: 'acme/app' } };
    expect(
      classifyGithub('github__list_branches', { owner: 'acme', repo: 'lib' }, [appRepo], account),
    ).toEqual({
      denied: "github repository 'acme/lib' is not the repository of this account, acme/app.",
    });
    const ok = classifyGithub(
      'github__list_branches',
      { owner: 'acme', repo: 'app' },
      [appRepo],
      account,
    );
    expect('slices' in ok).toBe(true);
  });
});

describe('github plugin — its section of the mission card', () => {
  const remoteOf = (ref: string) => `https://gw.example/git/github/${ref}.git`;

  test('one git remote for the repository whose branches are held, and nothing of the rights', () => {
    const section = githubPlugin.missionCard?.({
      items: [
        { ref: 'acme-org/web:main', name: 'main' },
        { ref: 'acme-org/web:feat/x', name: 'feat/x' },
      ],
      gitRemoteOf: remoteOf,
    });
    expect(section).toEqual({
      title: 'Git remote',
      lines: [
        { text: 'acme-org/web', value: 'https://gw.example/git/github/acme-org/web.git' },
        { text: 'The mission key is the password; nothing else is needed.' },
      ],
    });
    expect(missionCardIssues(section)).toEqual([]);
  });

  test('no section without a remote to give', () => {
    expect(
      githubPlugin.missionCard?.({
        items: [{ ref: 'acme-org/web:main', name: 'main' }],
        gitRemoteOf: () => null,
      }),
    ).toBeNull();
    expect(githubPlugin.missionCard?.({ items: [], gitRemoteOf: remoteOf })).toBeNull();
  });
});
