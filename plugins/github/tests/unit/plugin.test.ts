/**
 * Mandatory structural suite of the github plugin (spec §10) : the SDK kit, the
 * credential spec and the mission card. The split is pinned in `split.test.ts`,
 * the actions each tool reaches in `sdk6.test.ts`, upstream calls in `execute.test.ts`.
 */
import { describe, expect, test } from 'vitest';

import { missionCardIssues, toolPrefixFor, type Resource } from '@vaubaan/plugin-sdk';
import { assertIdentifiersRefused } from '@vaubaan/plugin-sdk/testing';

import {
  SERVICE_ID,
  TOOL,
  TOOL_PREFIX,
  githubCredential,
  githubPlugin,
  partsOfGithub,
} from '../../src/index.ts';
import { appRepo, executeCtx } from './fixtures.ts';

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

  // What is executed is what was split (SDK kit) : every string argument of
  // every sample above is fed the hostile identifiers, through `parts` and
  // through `execute`. The finer cases are in this plugin's identifier tests.
  test('hostile identifiers are refused by the split and by execute, or named exactly', async () => {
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
    // Whatever the split refused, execute sent nothing for.
    expect(report.refusedBySplit).toBeGreaterThan(0);
    expect(report.nothingSent).toBeGreaterThanOrEqual(report.refusedBySplit);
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

  test('the two mint actions of the App are deprecated, never removed', () => {
    const deprecated = githubPlugin.actions.filter((a) => a.deprecated).map((a) => a.id);
    expect(deprecated).toEqual([
      'github.mint-install-token-clone',
      'github.mint-install-token-push',
    ]);
    expect(githubPlugin.tools.map((t) => t.name)).not.toContain('github__mint_install_token');
  });

  test('the split refuses a repository other than the one of the account', () => {
    const account = { fields: { repository: 'acme/app' } };
    expect(
      partsOfGithub('github__list_branches', { owner: 'acme', repo: 'lib' }, [appRepo], account),
    ).toEqual({
      declined: "'acme/lib' is not a known repository",
      unknown: { type: 'repository', ref: 'acme/lib' },
    });
    const ok = partsOfGithub(
      'github__list_branches',
      { owner: 'acme', repo: 'app' },
      [appRepo],
      account,
    );
    expect('parts' in ok).toBe(true);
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
