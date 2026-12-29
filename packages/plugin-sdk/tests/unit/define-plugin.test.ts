import { describe, expect, test } from 'vitest';

import {
  PluginDefinitionError,
  RETIRED_TOKEN_HANDOUTS_ISSUE,
  definePlugin,
  pluginIssues,
} from '../../src/define-plugin.ts';
import type { ServicePlugin } from '../../src/plugin.ts';
import {
  CredentialKindMismatch,
  expectCredentialKind,
  isBrokeredSpec,
  type OAuth2ScopeUse,
} from '../../src/credential.ts';
import { apiKeyCredentialFixture } from '../../src/testing/guide.ts';
import { acmePlugin, acmeWithGitRemote } from '../fixtures/acme/acme-plugin.ts';

/** The scopes an oauth2 Acme asks: one per tool, as the scope rules want. */
const ACME_SCOPE_USES: readonly OAuth2ScopeUse[] = [
  { name: 'things:read', access: 'read', tools: ['acme__list_things'] },
  { name: 'things:write', access: 'read-write', tools: ['acme__update_thing'] },
];
const ACME_SCOPES = ACME_SCOPE_USES.map((use) => use.name);

describe('definePlugin', () => {
  test('the fixture is well-formed and frozen', () => {
    expect(pluginIssues(acmePlugin)).toEqual([]);
    expect(Object.isFrozen(acmePlugin)).toBe(true);
  });

  test('collects every issue and throws once', () => {
    const broken = {
      ...acmePlugin,
      id: 'Acme',
      version: '1',
      tools: [
        { ...acmePlugin.tools[0]!, name: 'other__x' },
        acmePlugin.tools[0]!,
        acmePlugin.tools[0]!,
      ],
    } as ServicePlugin;
    const err = (() => {
      try {
        definePlugin(broken);
      } catch (e) {
        return e as PluginDefinitionError;
      }
      return undefined;
    })();
    expect(err).toBeInstanceOf(PluginDefinitionError);
    expect(err!.issues).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^id: expected a lowercase slug/),
        expect.stringMatching(/^version: expected semver/),
        expect.stringMatching(/tools\[0\]\.name 'other__x' must start with 'Acme__'/),
        expect.stringMatching(/tools\[2\]\.name 'acme__list_things' is declared twice/),
      ]),
    );
  });

  test('summary is optional, and a paragraph when present', () => {
    expect(pluginIssues({ ...acmePlugin, summary: 'One account is one Acme account.' })).toEqual(
      [],
    );
    expect(pluginIssues({ ...acmePlugin, summary: '   ' })).toEqual([
      'summary: expected a non-empty string when present',
    ]);
    expect(pluginIssues({ ...acmePlugin, summary: 'x'.repeat(601) })).toEqual([
      'summary: expected at most 600 characters',
    ]);
  });

  test('icon is optional, and the path data of one SVG path when present', () => {
    expect(pluginIssues({ ...acmePlugin, icon: 'M12 2 22 22H2Z' })).toEqual([]);
    expect(pluginIssues({ ...acmePlugin, icon: 'm4.5 3.25h15a1 1 0 0 1 1 1v15z' })).toEqual([]);
    const issue = 'icon: expected the path data of one SVG path (`M…`) when present';
    expect(pluginIssues({ ...acmePlugin, icon: '' })).toEqual([issue]);
    expect(pluginIssues({ ...acmePlugin, icon: '   ' })).toEqual([issue]);
    expect(pluginIssues({ ...acmePlugin, icon: '<svg><path d="M0 0"/></svg>' })).toEqual([issue]);
    expect(pluginIssues({ ...acmePlugin, icon: 'url(javascript:alert(1))' })).toEqual([issue]);
    expect(pluginIssues({ ...acmePlugin, icon: 'M0 0"/><script>' })).toEqual([issue]);
  });

  test('iconColor is optional, and one #RRGGBB colour when present', () => {
    expect(pluginIssues({ ...acmePlugin, iconColor: '#635BFF' })).toEqual([]);
    expect(pluginIssues({ ...acmePlugin, iconColor: '#3fcf8e' })).toEqual([]);
    const issue = 'iconColor: expected a colour as `#RRGGBB` when present';
    expect(pluginIssues({ ...acmePlugin, iconColor: '' })).toEqual([issue]);
    expect(pluginIssues({ ...acmePlugin, iconColor: '#fff' })).toEqual([issue]);
    expect(pluginIssues({ ...acmePlugin, iconColor: 'rebeccapurple' })).toEqual([issue]);
    expect(pluginIssues({ ...acmePlugin, iconColor: '#635BFF; background: url(x)' })).toEqual([
      issue,
    ]);
  });

  test('the SDK 6 members are required: resource types, actions, the actions of each tool, parts', () => {
    const { resourceTypes: _types, ...withoutTypes } = acmePlugin;
    expect(pluginIssues(withoutTypes as ServicePlugin)).toEqual(['SDK 6: declare resourceTypes']);
    expect(() => definePlugin(withoutTypes as ServicePlugin)).toThrow(PluginDefinitionError);
    const { actions: _a, toolActions: _t, ...withoutActions } = acmePlugin;
    expect(pluginIssues(withoutActions as ServicePlugin)).toEqual([
      'SDK 6: declare actions, toolActions',
    ]);
    const { parts: _parts, ...withoutParts } = acmePlugin;
    expect(pluginIssues(withoutParts as ServicePlugin)).toEqual([
      'parts: expected a function',
      'SDK 6: declare parts',
    ]);
  });

  test('secretArguments is optional; it names declared arguments of declared tools', () => {
    const tool = 'acme__update_thing';
    expect(pluginIssues({ ...acmePlugin, secretArguments: { [tool]: ['name'] } })).toEqual([]);
    expect(
      pluginIssues({
        ...acmePlugin,
        secretArguments: [] as unknown as Record<string, readonly string[]>,
      }),
    ).toEqual(['secretArguments: expected an object keyed by tool name when present']);
    expect(pluginIssues({ ...acmePlugin, secretArguments: { acme__nope: ['name'] } })).toEqual([
      "secretArguments['acme__nope'] is not a tool of this plugin",
    ]);
    expect(pluginIssues({ ...acmePlugin, secretArguments: { [tool]: [] } })).toEqual([
      `secretArguments['${tool}']: expected a non-empty list of argument names`,
    ]);
    expect(pluginIssues({ ...acmePlugin, secretArguments: { [tool]: ['password'] } })).toEqual([
      `secretArguments['${tool}']: 'password' is not an argument of the tool`,
    ]);
  });

  test('excludedTools is optional; it names tools the plugin does not declare, one sentence each', () => {
    const reason = 'It runs whatever the service does with it.';
    expect(pluginIssues({ ...acmePlugin, excludedTools: { acme__dispatch: reason } })).toEqual([]);
    expect(
      pluginIssues({
        ...acmePlugin,
        excludedTools: ['acme__dispatch'] as unknown as Record<string, string>,
      }),
    ).toEqual(['excludedTools: expected a record tool → reason']);
    expect(pluginIssues({ ...acmePlugin, excludedTools: { acme__update_thing: reason } })).toEqual([
      "excludedTools: 'acme__update_thing' is a declared tool of this plugin, it cannot be excluded",
    ]);
    expect(pluginIssues({ ...acmePlugin, excludedTools: { acme__dispatch: '  ' } })).toEqual([
      'excludedTools.acme__dispatch: expected one sentence saying why',
    ]);
  });

  test('examples is optional; it maps tools of the plugin to well-formed sample calls', () => {
    const tool = 'acme__update_thing';
    const sample = { args: { space: 'blue', thing_id: 't1', name: 'x' } };
    expect(pluginIssues({ ...acmePlugin, examples: { [tool]: [sample] } })).toEqual([]);
    expect(
      pluginIssues({ ...acmePlugin, examples: [] as unknown as ServicePlugin['examples'] }),
    ).toEqual(['examples: expected a record tool → sample calls']);
    expect(pluginIssues({ ...acmePlugin, examples: { acme__nope: [{ args: {} }] } })).toEqual([
      "examples: 'acme__nope' is not a tool of this plugin",
    ]);
    expect(pluginIssues({ ...acmePlugin, examples: { [tool]: [] } })).toEqual([
      `examples.${tool}: expected a non-empty list of sample calls`,
    ]);
    const malformed = {
      [tool]: [{ args: 'x' }, { args: {}, resources: 'all', expectDenied: 'yes' }],
    } as unknown as ServicePlugin['examples'];
    expect(pluginIssues({ ...acmePlugin, examples: malformed })).toEqual([
      `examples.${tool}[0].args: expected an object`,
      `examples.${tool}[1].resources: expected a list when present`,
      `examples.${tool}[1].expectDenied: expected a boolean when present`,
    ]);
  });

  test('resourceRevealingTools is optional; it names MCP tools of the plugin, once each, none creating', () => {
    const name = acmePlugin.tools[0]!.name;
    expect(pluginIssues({ ...acmePlugin, resourceRevealingTools: [name] })).toEqual([]);
    expect(pluginIssues({ ...acmePlugin, resourceRevealingTools: [] })).toEqual([
      'resourceRevealingTools: expected a non-empty list of tool names when present',
    ]);
    expect(pluginIssues({ ...acmePlugin, resourceRevealingTools: ['acme__list_nothing'] })).toEqual(
      ["resourceRevealingTools: 'acme__list_nothing' is not a tool of this plugin"],
    );
    expect(pluginIssues({ ...acmePlugin, resourceRevealingTools: [name, name] })).toEqual([
      `resourceRevealingTools: '${name}' is listed twice`,
    ]);
    expect(
      pluginIssues({
        ...acmePlugin,
        createdResources: () => [],
        creatingTools: [name],
        resourceRevealingTools: [name],
      }),
    ).toEqual([`resourceRevealingTools: '${name}' is a creating tool already`]);
  });

  test('a plugin that declares creatingTools reads the created resource (createdResources)', () => {
    const name = acmePlugin.tools[0]!.name;
    expect(pluginIssues({ ...acmePlugin, creatingTools: [name] })).toEqual([
      'createdResources: required when creatingTools is declared (read the created resource from the answer)',
    ]);
    expect(() => definePlugin({ ...acmePlugin, creatingTools: [name] })).toThrow(
      PluginDefinitionError,
    );
    // The hook alone is harmless (nothing calls it); a non-function is refused.
    expect(pluginIssues({ ...acmePlugin, createdResources: () => [] })).toEqual([]);
    expect(
      pluginIssues({
        ...acmePlugin,
        createdResources: 'nope' as unknown as ServicePlugin['createdResources'],
      }),
    ).toEqual(['createdResources: expected a function when present']);
  });

  test('toolTitles is optional; a title names a declared tool and reads as a headline', () => {
    const [tool] = acmePlugin.tools;
    const name = tool!.name;
    expect(pluginIssues({ ...acmePlugin, toolTitles: { [name]: 'List things' } })).toEqual([]);
    expect(pluginIssues({ ...acmePlugin, toolTitles: {} })).toEqual([]);
    expect(
      pluginIssues({ ...acmePlugin, toolTitles: [] as unknown as Record<string, string> }),
    ).toEqual(['toolTitles: expected an object keyed by tool name when present']);
    expect(pluginIssues({ ...acmePlugin, toolTitles: { acme__no_such_tool: 'Do it' } })).toEqual([
      "toolTitles['acme__no_such_tool'] is not a tool of this plugin",
    ]);
    expect(pluginIssues({ ...acmePlugin, toolTitles: { [name]: '  ' } })).toEqual([
      `toolTitles['${name}']: expected a non-empty string`,
    ]);
    expect(pluginIssues({ ...acmePlugin, toolTitles: { [name]: 'list things.' } })).toEqual([
      `toolTitles['${name}']: a title has no final period`,
      `toolTitles['${name}']: a title starts with a capital letter`,
    ]);
    expect(pluginIssues({ ...acmePlugin, toolTitles: { [name]: `L${'x'.repeat(60)}` } })).toEqual([
      `toolTitles['${name}']: expected at most 60 characters`,
    ]);
    expect(pluginIssues({ ...acmePlugin, toolTitles: { [name]: 'List\nthings' } })).toEqual([
      `toolTitles['${name}']: expected a single line without surrounding spaces`,
    ]);
  });

  test('manualRevocation is optional, and a sentence or two when present; revoke is a function', () => {
    const sentence = 'Delete the API key in the Acme dashboard, under API keys.';
    expect(pluginIssues({ ...acmePlugin, manualRevocation: sentence })).toEqual([]);
    expect(pluginIssues({ ...acmePlugin, manualRevocation: ' ' })).toEqual([
      'manualRevocation: expected a non-empty string when present',
    ]);
    expect(pluginIssues({ ...acmePlugin, manualRevocation: 'x'.repeat(401) })).toEqual([
      'manualRevocation: expected at most 400 characters',
    ]);
    expect(pluginIssues({ ...acmePlugin, revoke: async () => undefined })).toEqual([]);
    expect(pluginIssues({ ...acmePlugin, revoke: 'yes' } as unknown as ServicePlugin)).toEqual([
      'revoke: expected a function when present',
    ]);
  });

  test('an oauth2 revocation block names an https endpoint and one of the two request shapes', () => {
    const oauth = (extra: Record<string, unknown>): ServicePlugin => ({
      ...acmePlugin,
      credential: {
        kind: 'oauth2',
        authorizationUrl: 'https://auth.example/authorize',
        tokenUrl: 'https://auth.example/token',
        scopes: ACME_SCOPES,
        scopeUses: ACME_SCOPE_USES,
        pkce: true,
        clientAuthMethod: 'client_secret_basic',
        refreshable: true,
        clientRegistration: { registrationUrl: 'https://auth.example/register' },
        ...extra,
      },
    });
    const url = 'https://auth.example/revoke';
    expect(pluginIssues(oauth({ revocation: { url, format: 'token-form' } }))).toEqual([]);
    expect(pluginIssues(oauth({ revocation: { url, format: 'client-credentials-json' } }))).toEqual(
      [],
    );
    expect(
      pluginIssues(oauth({ revocation: { url: 'http://auth.example/revoke', format: 'rfc7009' } })),
    ).toEqual([
      'credential.revocation.url: expected an https URL',
      'credential.revocation.format: expected one of token-form | client-credentials-json',
    ]);
    expect(pluginIssues(oauth({ revocation: 'https://auth.example/revoke' }))).toEqual([
      'credential.revocation: expected { url, format }',
    ]);
    // The JSON shape carries the client secret and a refresh token: both must exist.
    for (const extra of [{ clientAuthMethod: 'none' }, { refreshable: false }]) {
      expect(
        pluginIssues(oauth({ ...extra, revocation: { url, format: 'client-credentials-json' } })),
      ).toEqual([
        "credential.revocation.format: 'client-credentials-json' needs a confidential client and refresh tokens",
      ]);
    }
  });

  test('an oauth2 spec names the registration endpoint of the client the gateway registers itself', () => {
    // No administrator declares an OAuth client (ADR gmail-over-imap-with-an-app-password).
    const oauth = (clientRegistration: unknown): ServicePlugin =>
      ({
        ...acmePlugin,
        credential: {
          kind: 'oauth2',
          authorizationUrl: 'https://auth.example/authorize',
          tokenUrl: 'https://auth.example/token',
          scopes: ACME_SCOPES,
          scopeUses: ACME_SCOPE_USES,
          pkce: true,
          clientAuthMethod: 'client_secret_basic',
          refreshable: true,
          ...(clientRegistration === undefined ? {} : { clientRegistration }),
        },
      }) as ServicePlugin;
    expect(pluginIssues(oauth({ registrationUrl: 'https://auth.example/register' }))).toEqual([]);
    expect(pluginIssues(oauth(undefined))).toEqual([
      'credential.clientRegistration: expected { registrationUrl }',
    ]);
    expect(pluginIssues(oauth({ registrationUrl: 'http://auth.example/register' }))).toEqual([
      'credential.clientRegistration.registrationUrl: expected an https URL',
    ]);
  });

  test('an oauth2 spec names one client source: a registered client or a broker (ADR google-calendar-through-an-oauth-broker D3)', () => {
    const brokered = (credential: Record<string, unknown>): ServicePlugin =>
      ({
        ...acmePlugin,
        credential: {
          kind: 'oauth2',
          scopes: ACME_SCOPES,
          scopeUses: ACME_SCOPE_USES,
          ...credential,
        },
      }) as unknown as ServicePlugin;
    expect(pluginIssues(brokered({ broker: { provider: 'google' } }))).toEqual([]);
    expect(pluginIssues(brokered({ broker: { provider: 'Google' } }))).toEqual([
      "credential.broker: expected { provider } with a lowercase slug such as 'google'",
    ]);
    expect(pluginIssues(brokered({ broker: 'google' }))).toEqual([
      "credential.broker: expected { provider } with a lowercase slug such as 'google'",
    ]);
    expect(
      pluginIssues(
        brokered({
          broker: { provider: 'google' },
          clientRegistration: { registrationUrl: 'https://auth.example/register' },
        }),
      ),
    ).toEqual(['credential: declare one client source, clientRegistration or broker, not both']);
    // The service's endpoints, PKCE and the client are the broker's.
    expect(
      pluginIssues(
        brokered({
          broker: { provider: 'google' },
          tokenUrl: 'https://auth.example/token',
          refreshable: true,
        }),
      ),
    ).toEqual([
      'credential.tokenUrl: a brokered spec leaves it to the broker',
      'credential.refreshable: a brokered spec leaves it to the broker',
    ]);
    expect(
      isBrokeredSpec({ kind: 'oauth2', broker: { provider: 'google' }, scopes: [], scopeUses: [] }),
    ).toBe(true);
  });

  test('a plugin that still declares tokenHandouts is refused: no tool hands a token', () => {
    const [tool] = acmePlugin.tools;
    const [action] = acmePlugin.actions;
    const withHandouts = {
      ...acmePlugin,
      tokenHandouts: [{ tool: tool!.name, riskIds: [action!.id] }],
    } as unknown as ServicePlugin;
    expect(pluginIssues(withHandouts)).toEqual([RETIRED_TOKEN_HANDOUTS_ISSUE]);
    expect(pluginIssues(acmePlugin)).toEqual([]);
  });

  describe('a plugin still carrying a 5.x member SDK 6 retired is refused by name', () => {
    const cases: readonly (readonly [string, unknown, string])[] = [
      [
        'resourceCreatingTools',
        ['acme__update_thing'],
        'resourceCreatingTools: removed in SDK 6, use creatingTools',
      ],
      ['classify', () => ({ kind: 'parts', parts: [] }), 'classify: removed in SDK 6, use parts'],
      [
        'catalog',
        { risks: [] },
        'catalog: removed in SDK 6, declare actions (src/actions.yaml) and toolActions',
      ],
      ['paths', [], 'paths: removed in SDK 6, declare resourceTypes'],
      ['dataModel', { kinds: [] }, 'dataModel: removed in SDK 6, declare resourceTypes'],
    ];
    test.each(cases)('%s', (key, value, issue) => {
      const carrying: ServicePlugin = { ...acmePlugin, [key]: value };
      expect(pluginIssues(carrying)).toEqual([issue]);
      expect(() => definePlugin(carrying)).toThrow(issue);
    });

    test('an undefined value is still a key carried', () => {
      const carrying = { ...acmePlugin, classify: undefined } as unknown as ServicePlugin;
      expect(pluginIssues(carrying)).toEqual(['classify: removed in SDK 6, use parts']);
    });
  });

  test('a git remote pushes under declared actions, and its abilities name declared actions', () => {
    const remote = (extra: Record<string, unknown>): ServicePlugin => {
      const plugin = acmeWithGitRemote();
      return {
        ...plugin,
        gitRemote: {
          ...plugin.gitRemote!,
          abilities: [{ risk_id: 'acme.read-things', words: 'clone and fetch' }],
          ...extra,
        },
      };
    };
    expect(pluginIssues(remote({}))).toEqual([]);
    expect(pluginIssues(remote({ pushRisk: ['acme.thing-write', 'acme.push-tag'] }))).toEqual([
      "gitRemote.pushRisk 'acme.push-tag' is not a declared action",
    ]);
    expect(
      pluginIssues(remote({ abilities: [{ risk_id: 'acme.force-push', words: 'force-push' }] })),
    ).toEqual(["gitRemote.abilities[0].risk_id 'acme.force-push' is not a declared action"]);
  });

  test('an upload link is made by an MCP tool and audited under a tool that is not one', () => {
    const upload = (extra: Record<string, unknown>): ServicePlugin => ({
      ...acmePlugin,
      objectUpload: {
        linkTool: 'acme__update_thing',
        uploadTool: 'acme__upload',
        put: async () => ({}),
        ...extra,
      },
    });
    expect(pluginIssues(upload({}))).toEqual([]);
    expect(pluginIssues(upload({ linkTool: 'acme__nowhere' }))).toEqual([
      "objectUpload.linkTool 'acme__nowhere' must be an MCP tool of the plugin",
    ]);
    expect(pluginIssues(upload({ uploadTool: 'acme__list_things' }))).toEqual([
      "objectUpload.uploadTool 'acme__list_things' must not be an MCP tool",
    ]);
    expect(pluginIssues(upload({ uploadTool: 'other__upload' }))).toEqual([
      "objectUpload.uploadTool must be a tool name starting with 'acme__'",
    ]);
    expect(pluginIssues(upload({ put: 'later' }))).toEqual([
      'objectUpload.put: expected a function',
    ]);
  });

  test('optional hooks must be functions when present', () => {
    const bad = { ...acmePlugin, refresh: 'now' } as unknown as ServicePlugin;
    expect(pluginIssues(bad)).toEqual(['refresh: expected a function when present']);
    const card = { ...acmePlugin, missionCard: { title: 'Remote' } } as unknown as ServicePlugin;
    expect(pluginIssues(card)).toEqual(['missionCard: expected a function when present']);
    const good: ServicePlugin = {
      ...acmePlugin,
      refresh: (ctx) => Promise.resolve(ctx.credential),
    };
    expect(pluginIssues(good)).toEqual([]);
  });

  test('credential spec rules per kind', () => {
    const noSecret: ServicePlugin = {
      ...acmePlugin,
      credential: apiKeyCredentialFixture([{ name: 'account', label: 'Account', secret: false }]),
    };
    expect(pluginIssues(noSecret)).toEqual([expect.stringMatching(/at least one secret field/)]);

    const oauthNoRefresh: ServicePlugin = {
      ...acmePlugin,
      credential: {
        kind: 'oauth2',
        authorizationUrl: 'http://insecure.example/authorize',
        tokenUrl: 'https://auth.example/token',
        scopes: ACME_SCOPES,
        scopeUses: ACME_SCOPE_USES,
        pkce: false,
        clientAuthMethod: 'none',
        refreshable: true,
        clientRegistration: { registrationUrl: 'https://auth.example/register' },
      },
    };
    const oauthIssues = pluginIssues(oauthNoRefresh);
    expect(oauthIssues).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/credential.authorizationUrl: expected an https URL/),
        expect.stringMatching(/public client .* must use PKCE/),
      ]),
    );
    // `refreshable: true` without `refresh()` is fine : the host performs the
    // standard refresh_token grant from the spec.
    expect(oauthIssues.filter((m) => /refresh/.test(m))).toEqual([]);

    const ssh: ServicePlugin = {
      ...acmePlugin,
      credential: { kind: 'ssh-key', algorithm: 'ed25519', fields: [] },
    };
    expect(pluginIssues(ssh)).toEqual([]);

    // A host account declares its kind and nothing else: no field, no guide, no check.
    const host: ServicePlugin = { ...acmePlugin, credential: { kind: 'host' } };
    expect(pluginIssues(host)).toEqual([]);
    const hostWithField = {
      ...acmePlugin,
      credential: { kind: 'host', fields: [{ name: 'token', label: 'Token', secret: true }] },
    } as unknown as ServicePlugin;
    expect(pluginIssues(hostWithField)).toEqual([
      'credential: a host account declares nothing but its kind (fields)',
    ]);

    const unknownKind = {
      ...acmePlugin,
      credential: { kind: 'magic' },
    } as unknown as ServicePlugin;
    expect(pluginIssues(unknownKind)).toEqual([
      expect.stringMatching(/credential.kind: expected one of/),
    ]);
  });

  test('missing functions are reported', () => {
    const noExec = {
      ...acmePlugin,
      execute: undefined,
      refresh: 'nope',
    } as unknown as ServicePlugin;
    expect(pluginIssues(noExec)).toEqual(
      expect.arrayContaining([
        'execute: expected a function',
        'refresh: expected a function when present',
      ]),
    );
  });
});

describe('expectCredentialKind', () => {
  const apiKey = { kind: 'api-key', fields: { api_key: 'k' }, metadata: {} } as const;
  test('returns the narrowed secret', () => {
    expect(expectCredentialKind('acme', apiKey, 'api-key').fields.api_key).toBe('k');
  });
  test('throws CredentialKindMismatch otherwise', () => {
    expect(() => expectCredentialKind('acme', apiKey, 'oauth2')).toThrow(CredentialKindMismatch);
    expect(() => expectCredentialKind('acme', apiKey, 'oauth2')).toThrow(
      /expects a 'oauth2' credential, got 'api-key'/,
    );
  });
  test('a host secret carries its kind and no material', () => {
    const host = { kind: 'host', metadata: {} } as const;
    expect(expectCredentialKind('acme', host, 'host')).toEqual({ kind: 'host', metadata: {} });
    expect(() => expectCredentialKind('acme', host, 'api-key')).toThrow(CredentialKindMismatch);
  });
});
