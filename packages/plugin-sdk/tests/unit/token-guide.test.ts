import { describe, expect, test } from 'vitest';

import {
  alternativeOfFields,
  screenshotAttribution,
  unavailableOnAccount,
  type ApiKeyCredentialSpec,
  type CredentialSpec,
  type TokenGuide,
} from '../../src/credential.ts';
import { pluginIssues } from '../../src/define-plugin.ts';
import type { ServicePlugin } from '../../src/plugin.ts';
import { guideText } from '../../src/testing/guide.ts';
import { acmePlugin, acmeWithGitRemote } from '../fixtures/acme/acme-plugin.ts';

const GUIDE: TokenGuide = {
  steps: [
    { do: 'Open the tokens page.', url: 'https://acme.example/tokens' },
    { do: 'Create a token.', code: 'acme tokens create --all' },
  ],
  reach: {
    what: 'Workspaces',
    grant: 'All workspaces',
    why: 'Each mission narrows what an agent may do.',
  },
  permissions: [
    { name: 'Things', access: 'read', tools: ['acme__list_things'] },
    { name: 'Things', access: 'read-write', tools: ['acme__update_thing'] },
  ],
  expiry: { kind: 'service-reports' },
  docsUrl: 'https://acme.example/docs/tokens',
};

const TOKEN: ApiKeyCredentialSpec = {
  kind: 'api-key',
  label: 'personal access token',
  fields: [{ name: 'token', label: 'Token', secret: true }],
  createUrl: 'https://acme.example/tokens',
  guide: GUIDE,
  verify: () => Promise.resolve({ account: 'acme-bot', expiresAt: null }),
};

function withCredential(credential: CredentialSpec): ServicePlugin {
  return { ...acmePlugin, credential };
}

function withGuide(guide: unknown): ServicePlugin {
  return withCredential({ ...TOKEN, guide } as ApiKeyCredentialSpec);
}

describe('the token guide of an api-key credential', () => {
  test('a well-formed guide passes', () => {
    expect(pluginIssues(withCredential(TOKEN))).toEqual([]);
  });

  test('each permission names the tools that need it, and a tool no asked permission serves fails', () => {
    const [list] = GUIDE.permissions;
    expect(pluginIssues(withGuide({ ...GUIDE, permissions: [list] }))).toContain(
      "credential.guide.permissions: no permission serves 'acme__update_thing'",
    );
    const issues = pluginIssues(
      withGuide({
        ...GUIDE,
        permissions: [
          { name: 'Things', access: 'admin', tools: ['acme__list_things', 'acme__nothing'] },
        ],
      }),
    );
    expect(issues).toEqual(
      expect.arrayContaining([
        'credential.guide.permissions[0].access: expected one of read | read-write',
        "credential.guide.permissions[0].tools: 'acme__nothing' is not a tool of this plugin",
      ]),
    );
  });

  test('a permission no tool uses is not asked', () => {
    const permissions = [...GUIDE.permissions, { name: 'Billing', access: 'read', tools: [] }];
    expect(pluginIssues(withGuide({ ...GUIDE, permissions }))).toEqual([
      'credential.guide.permissions[2].tools: expected at least one tool: a permission no tool uses is not asked',
    ]);
  });

  test("read-write only where a tool it names writes: a git remote's fetch only reads", () => {
    const git = (fetch: string, mixed = false): ServicePlugin => ({
      ...acmeWithGitRemote(),
      credential: withGuide({
        ...GUIDE,
        permissions: [
          ...GUIDE.permissions,
          mixed
            ? { name: 'Git', access: 'read-write', tools: ['acme__git_fetch', 'acme__git_push'] }
            : { name: 'Git fetch', access: fetch, tools: ['acme__git_fetch'] },
          ...(mixed ? [] : [{ name: 'Git push', access: 'read-write', tools: ['acme__git_push'] }]),
        ],
      }).credential,
    });
    expect(pluginIssues(git('read'))).toEqual([]);
    expect(pluginIssues(git('read-write'))).toEqual([
      "credential.guide.permissions[2].access: 'read-write' but every tool it names only reads (a git remote's fetch): ask 'read'",
    ]);
    // One writing tool is enough to ask read-write; a tool outside the git remote is not judged.
    expect(pluginIssues(git('read-write', true))).toEqual([]);
    const readWriteForAReader = {
      ...GUIDE,
      permissions: [
        { name: 'Things', access: 'read-write', tools: ['acme__list_things'] },
        { name: 'Things', access: 'read-write', tools: ['acme__update_thing'] },
      ],
    };
    expect(pluginIssues(withGuide(readWriteForAReader))).toEqual([]);
  });

  test('a service whose tokens carry no permission choice says so in so many words', () => {
    const noPermissionChoice = 'A Railway token opens every project of its workspace.';
    expect(pluginIssues(withGuide({ ...GUIDE, permissions: [], noPermissionChoice }))).toEqual([]);
  });

  test('an empty list of permissions is refused, and so is a no-choice without its sentence', () => {
    expect(pluginIssues(withGuide({ ...GUIDE, permissions: [] }))).toEqual([
      'credential.guide.permissions: expected the permissions the tools use, or noPermissionChoice saying the service offers none',
    ]);
    expect(pluginIssues(withGuide({ ...GUIDE, permissions: [], noPermissionChoice: ' ' }))).toEqual(
      [
        "credential.guide.noPermissionChoice: expected one sentence saying the service's token offers no choice",
      ],
    );
    expect(
      pluginIssues(withGuide({ ...GUIDE, noPermissionChoice: 'The key opens the whole account.' })),
    ).toEqual(['credential.guide.noPermissionChoice: set only when the guide asks no permission']);
  });

  test('every step is a sentence to act on, its page https, its command not empty', () => {
    expect(pluginIssues(withGuide({ ...GUIDE, steps: [] }))).toContain(
      'credential.guide.steps: expected at least one step',
    );
    const issues = pluginIssues(
      withGuide({
        ...GUIDE,
        steps: ['Open the page.', { do: '', url: 'http://acme.example', code: '' }],
      }),
    );
    expect(issues).toEqual(
      expect.arrayContaining([
        'credential.guide.steps[0]: expected { do, path?, url?, code?, screenshot? }',
        'credential.guide.steps[1].do: expected one plain sentence',
        'credential.guide.steps[1].url: expected an https URL when present',
        'credential.guide.steps[1].code: expected a non-empty command when present',
      ]),
    );
  });

  test('the guide says how wide to grant, and why', () => {
    expect(pluginIssues(withGuide({ ...GUIDE, reach: undefined }))).toContain(
      'credential.guide.reach: expected { what, grant, why }',
    );
    expect(pluginIssues(withGuide({ ...GUIDE, reach: { ...GUIDE.reach, why: ' ' } }))).toContain(
      'credential.guide.reach.why: expected one plain sentence',
    );
  });

  test.each([
    [{ kind: 'service-reports' }, []],
    [{ kind: 'person-types', recommendedDays: 90 }, []],
    [{ kind: 'none', reason: 'Delete the key to end it.' }, []],
    [
      { kind: 'person-types', recommendedDays: 0 },
      ['credential.guide.expiry.recommendedDays: expected a positive number of days'],
    ],
    [
      { kind: 'none' },
      ['credential.guide.expiry.reason: expected one sentence saying how the token is ended'],
    ],
    [
      { kind: 'sometimes' },
      ['credential.guide.expiry.kind: expected one of service-reports | person-types | none'],
    ],
  ])('the expiry %j is checked by its kind', (expiry, expected) => {
    expect(pluginIssues(withGuide({ ...GUIDE, expiry }))).toEqual(expected);
  });

  test('the guide points to the service documentation over https', () => {
    expect(pluginIssues(withGuide({ ...GUIDE, docsUrl: 'http://acme.example' }))).toContain(
      'credential.guide.docsUrl: expected an https URL',
    );
  });

  test('a token way without its guide, label, token page or check at paste is refused', () => {
    const bare = { kind: 'api-key', fields: TOKEN.fields } as unknown as ApiKeyCredentialSpec;
    expect(pluginIssues(withCredential(bare))).toEqual([
      "credential.label: expected what the person creates, in the service's words",
      'credential.verify: expected the check at paste, a function',
      'credential.createUrl: expected the https URL of the token page',
      'credential.guide: expected { steps, reach, permissions, expiry, docsUrl }',
    ]);
  });

  test('label, createUrl and verify are checked for their shape', () => {
    const issues = pluginIssues(
      withCredential({
        ...TOKEN,
        label: '',
        createUrl: 'http://acme.example/tokens',
        verify: 'yes',
      } as unknown as ApiKeyCredentialSpec),
    );
    expect(issues).toEqual([
      "credential.label: expected what the person creates, in the service's words",
      'credential.verify: expected the check at paste, a function',
      'credential.createUrl: expected the https URL of the token page',
    ]);
  });
});

describe('a preset, its categories and access words', () => {
  const categorised = GUIDE.permissions.map((p) => ({ ...p, category: 'Things' }));

  test('a preset with categorised permissions and the service access words passes', () => {
    const guide = {
      ...GUIDE,
      preset: 'Full access',
      accessWords: { read: 'Read only', readWrite: 'Read and write' },
      permissions: categorised,
    };
    expect(pluginIssues(withGuide(guide))).toEqual([]);
  });

  test('a category on some permissions only fails', () => {
    const [first, second] = GUIDE.permissions;
    const permissions = [{ ...first, category: 'Things' }, second];
    expect(pluginIssues(withGuide({ ...GUIDE, permissions }))).toEqual([
      'credential.guide.permissions: a category on every permission or on none (1 of 2)',
    ]);
  });

  test('a preset never comes with noPermissionChoice, and is a name', () => {
    expect(
      pluginIssues(
        withGuide({ ...GUIDE, permissions: [], noPermissionChoice: 'None.', preset: 'All' }),
      ),
    ).toContain('credential.guide.preset: a preset sets permissions: not with noPermissionChoice');
    expect(pluginIssues(withGuide({ ...GUIDE, preset: '' }))).toEqual([
      "credential.guide.preset: expected the name of the service's preset, such as 'Full access'",
    ]);
  });

  test('access words are two names', () => {
    expect(pluginIssues(withGuide({ ...GUIDE, accessWords: { read: 'Read only' } }))).toEqual([
      "credential.guide.accessWords: expected { read, readWrite }, the service's two words",
    ]);
  });
});

describe('the alternatives of an api-key credential', () => {
  const SPLIT: ApiKeyCredentialSpec = {
    ...TOKEN,
    fields: [
      { name: 'token', label: 'Token', secret: true },
      { name: 'workspace_id', label: 'Workspace ID', secret: false },
      { name: 'project_id', label: 'Project ID', secret: false },
    ],
    alternatives: [
      {
        id: 'workspace',
        label: 'Workspace',
        fields: ['workspace_id'],
        steps: [{ do: 'Copy the workspace ID.' }],
      },
      {
        id: 'project',
        label: 'One project',
        help: 'For a token scoped to one project.',
        fields: ['project_id'],
        steps: [{ do: 'Copy the project ID.' }],
      },
    ],
  };
  const [WORKSPACE, PROJECT] = SPLIT.alternatives!;

  function withAlternatives(alternatives: unknown): ServicePlugin {
    return withCredential({ ...SPLIT, alternatives } as ApiKeyCredentialSpec);
  }

  test('well-formed alternatives pass', () => {
    expect(pluginIssues(withCredential(SPLIT))).toEqual([]);
  });

  test('a choice has two to four alternatives', () => {
    expect(pluginIssues(withAlternatives([WORKSPACE]))).toContain(
      'credential.alternatives: expected 2 to 4 alternatives',
    );
  });

  test('each has a unique slug, a label, steps, and fields of its own the spec declares', () => {
    const issues = pluginIssues(
      withAlternatives([
        WORKSPACE,
        { ...PROJECT, id: 'workspace', label: '', steps: [], fields: ['workspace_id', 'nope'] },
      ]),
    );
    expect(issues).toEqual(
      expect.arrayContaining([
        "credential.alternatives[1].id: 'workspace' is already the id of another alternative",
        'credential.alternatives[1].label: expected a few words',
        'credential.alternatives[1].steps: expected at least one step',
        "credential.alternatives[1].fields: 'workspace_id' already belongs to another alternative",
        "credential.alternatives[1].fields: 'nope' is not a field of this spec",
      ]),
    );
    expect(pluginIssues(withAlternatives([WORKSPACE, { ...PROJECT, id: 'Project X' }]))).toContain(
      "credential.alternatives[1].id: expected a lowercase slug such as 'team'",
    );
  });

  test('every alternative asks for a secret, shared or its own', () => {
    const issues = pluginIssues(
      withAlternatives([{ ...WORKSPACE, fields: ['workspace_id', 'token'] }, PROJECT]),
    );
    expect(issues).toContain('credential.alternatives[1]: asks for no secret field');
  });

  describe('unavailableTools', () => {
    const tool = acmePlugin.tools[0]!.name;
    const declared = {
      tools: [tool],
      reason: 'A project key cannot.',
      next: 'A workspace key can.',
    };

    test('a well-formed declaration passes', () => {
      expect(
        pluginIssues(withAlternatives([WORKSPACE, { ...PROJECT, unavailableTools: declared }])),
      ).toEqual([]);
    });

    test('names tools of the plugin, one sentence each, on fields kept in clear', () => {
      const issues = pluginIssues(
        withAlternatives([
          WORKSPACE,
          { ...PROJECT, unavailableTools: { tools: ['acme__nope'], reason: '', next: 'x' } },
        ]),
      );
      expect(issues).toEqual(
        expect.arrayContaining([
          "credential.alternatives[1].unavailableTools.tools: 'acme__nope' is not a tool of this plugin",
          'credential.alternatives[1].unavailableTools.reason: expected one sentence',
        ]),
      );
      expect(
        pluginIssues(
          withAlternatives([
            WORKSPACE,
            { ...PROJECT, unavailableTools: { ...declared, tools: [] } },
          ]),
        ),
      ).toContain(
        'credential.alternatives[1].unavailableTools: expected { tools, reason, next } with at least one tool',
      );
    });

    test('the alternative is read from the fields kept in clear', () => {
      const spec = {
        ...SPLIT,
        alternatives: [WORKSPACE!, { ...PROJECT!, unavailableTools: declared }],
      };
      expect(alternativeOfFields(spec, { project_id: 'p1' })?.id).toBe(PROJECT!.id);
      expect(alternativeOfFields(spec, { workspace_id: 'w1' })?.id).toBe(WORKSPACE!.id);
      expect(alternativeOfFields(spec, {})).toBeUndefined();
      expect(alternativeOfFields(spec, { project_id: 'p1', workspace_id: 'w1' })).toBeUndefined();
      expect(unavailableOnAccount(spec, { project_id: 'p1' }, tool)).toEqual({
        reason: declared.reason,
        next: declared.next,
      });
      expect(unavailableOnAccount(spec, { workspace_id: 'w1' }, tool)).toBeNull();
      expect(unavailableOnAccount(spec, { project_id: 'p1' }, 'acme__other')).toBeNull();
    });
  });
});

describe('the menu path and the screenshot of a step', () => {
  const SHOT = {
    source: 'https://acme.example/docs/tokens',
    licence: 'CC-BY-4.0',
    taken: '2026-11',
    alt: 'The new token form with its permissions',
  } as const;
  const WITH_SHOT: TokenGuide = {
    ...GUIDE,
    steps: [
      { do: 'Open the page and start a new token.', path: ['Settings', 'Tokens', 'New token'] },
      { do: 'Tick the permissions below.', screenshot: 'token-form.webp' },
    ],
    screenshots: { 'token-form.webp': SHOT },
  };

  test('a path of menu labels and a declared screenshot pass', () => {
    expect(pluginIssues(withGuide(WITH_SHOT))).toEqual([]);
  });

  test('a path has 1 to 8 menu labels of at most 40 characters, none empty', () => {
    const issues = (path: unknown) =>
      pluginIssues(withGuide({ ...GUIDE, steps: [{ do: 'Open it.', path }] }));
    expect(issues([])).toContain(
      'credential.guide.steps[0].path: expected 1 to 8 menu labels when present',
    );
    expect(issues(Array.from({ length: 9 }, () => 'Menu'))).toContain(
      'credential.guide.steps[0].path: expected 1 to 8 menu labels when present',
    );
    expect(issues(['Settings', ' ', 'x'.repeat(41)])).toEqual([
      'credential.guide.steps[0].path[1]: expected a menu label of 1 to 40 characters',
      'credential.guide.steps[0].path[2]: expected a menu label of 1 to 40 characters',
    ]);
  });

  test('every screenshot a step names is declared, and every declared one is named once', () => {
    expect(pluginIssues(withGuide({ ...WITH_SHOT, screenshots: undefined }))).toEqual([
      "credential.guide.screenshots: 'token-form.webp' is named by a step but not declared",
    ]);
    expect(
      pluginIssues(
        withGuide({ ...WITH_SHOT, screenshots: { ...WITH_SHOT.screenshots, 'spare.png': SHOT } }),
      ),
    ).toEqual(["credential.guide.screenshots['spare.png']: declared but named by no step"]);
    expect(
      pluginIssues(
        withGuide({
          ...WITH_SHOT,
          steps: [...WITH_SHOT.steps, { do: 'Look again.', screenshot: 'token-form.webp' }],
        }),
      ),
    ).toEqual(["credential.guide.screenshots['token-form.webp']: named by 2 steps, expected one"]);
  });

  test('a screenshot is a png or webp slug with a source, an allowed licence, a month and an alt', () => {
    const issues = pluginIssues(
      withGuide({
        ...GUIDE,
        steps: [{ do: 'Look.', screenshot: 'Token Form.jpg' }],
        screenshots: {
          'Token Form.jpg': {
            source: 'http://acme.example',
            licence: 'CC-BY-NC-4.0',
            taken: '2026-13',
            alt: '',
          },
        },
      }),
    );
    expect(issues).toEqual([
      "credential.guide.steps[0].screenshot: expected a file name such as 'token-form.webp'",
      "credential.guide.screenshots['Token Form.jpg']: expected a file name such as 'token-form.webp' (.png or .webp)",
      "credential.guide.screenshots['Token Form.jpg'].source: expected the https URL of the page it was taken from, or 'ours'",
      "credential.guide.screenshots['Token Form.jpg'].licence: expected one of CC-BY-4.0 | MIT | Apache-2.0 | ours (a licence that forbids commercial use or changes never ships)",
      "credential.guide.screenshots['Token Form.jpg'].taken: expected the month it was taken, YYYY-MM",
      "credential.guide.screenshots['Token Form.jpg'].alt: expected what the image shows, 1 to 200 characters",
    ]);
  });

  test("'ours' is a source and a licence together", () => {
    expect(
      pluginIssues(
        withGuide({
          ...WITH_SHOT,
          screenshots: { 'token-form.webp': { ...SHOT, licence: 'ours' } },
        }),
      ),
    ).toEqual([
      "credential.guide.screenshots['token-form.webp'].licence: 'ours' goes with the source 'ours', and only with it",
    ]);
  });

  test('the attribution under the image is derived from the declaration', () => {
    expect(
      screenshotAttribution('GitHub', { ...SHOT, source: 'https://docs.github.com/en/x' }),
    ).toBe('GitHub docs, 2026-11 · from docs.github.com (CC BY 4.0)');
    expect(screenshotAttribution('GitHub', { ...SHOT, source: 'ours', licence: 'ours' })).toBe(
      'Taken by the Vaubaan team, 2026-11',
    );
  });

  test('guideText reads the menu path of every step', () => {
    expect(guideText(WITH_SHOT)).toContain('Settings Tokens New token Open the page');
  });
});
