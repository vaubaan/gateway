/**
 * The scopes of an `oauth2` way (intent connect-a-service-with-a-key-i-make-there,
 * "Grant exactly the permissions the plugin's tools use"): `scopeUses` says, for each
 * scope asked, the tools that need it or why the sign-in needs it; together they
 * serve every tool.
 */
import { describe, expect, test } from 'vitest';

import type { OAuth2BrokeredSpec } from '../../src/credential.ts';
import { pluginIssues } from '../../src/define-plugin.ts';
import { createRegistry } from '../../src/registry.ts';
import type { ServicePlugin } from '../../src/plugin.ts';
import { acmePlugin, acmeWithGitRemote } from '../fixtures/acme/acme-plugin.ts';

const READ = { name: 'things:read', access: 'read', tools: ['acme__list_things'] } as const;
const WRITE = {
  name: 'things:write',
  access: 'read-write',
  tools: ['acme__update_thing'],
} as const;
const REFRESH = { name: 'offline_access', signIn: 'Microsoft answers a refresh token for it.' };

function withScopes(
  scopeUses: readonly { readonly name: string; readonly [key: string]: unknown }[],
): ServicePlugin {
  return withUses(
    scopeUses.map((use) => use.name),
    scopeUses,
  );
}

function withUses(scopes: unknown, scopeUses: unknown): ServicePlugin {
  const credential = { kind: 'oauth2', broker: { provider: 'acme' }, scopes, scopeUses };
  return { ...acmePlugin, credential: credential as OAuth2BrokeredSpec };
}

describe('the scopes of an oauth2 way', () => {
  test('scopes that name the tools needing them, and a sign-in scope with its reason, pass', () => {
    expect(pluginIssues(withScopes([REFRESH, READ, WRITE]))).toEqual([]);
  });

  test('a tool no asked scope serves fails', () => {
    expect(pluginIssues(withScopes([READ]))).toEqual([
      "credential.scopeUses: no scope serves 'acme__update_thing'",
    ]);
  });

  test('a scope that names no tool and gives no sign-in reason fails', () => {
    expect(pluginIssues(withScopes([READ, WRITE, { name: 'profile' }]))).toEqual([
      'credential.scopeUses[2].access: expected one of read | read-write',
      'credential.scopeUses[2].tools: expected at least one tool, or { name, signIn } for a scope the sign-in needs',
    ]);
    expect(pluginIssues(withScopes([READ, WRITE, { name: 'profile', signIn: ' ' }]))).toEqual([
      'credential.scopeUses[2].signIn: expected one sentence saying what the sign-in needs it for',
    ]);
  });

  test('a sign-in scope names no tool, and no scope is asked twice', () => {
    const both = { ...REFRESH, access: 'read', tools: ['acme__list_things'] };
    expect(pluginIssues(withScopes([READ, WRITE, both]))).toEqual([
      'credential.scopeUses[2]: a sign-in scope names no tool and no access',
    ]);
    const twice = ['things:read', 'things:write', 'things:read'];
    expect(pluginIssues(withUses(twice, [READ, WRITE]))).toEqual([
      'credential.scopes: a scope is asked twice',
    ]);
  });

  test("read-write only where a tool it serves writes: a git remote's fetch only reads", () => {
    const git = (fetch: string, push: string) => ({
      ...acmeWithGitRemote(),
      credential: withScopes([
        READ,
        WRITE,
        { name: 'git:fetch', access: fetch, tools: ['acme__git_fetch'] },
        { name: 'git:push', access: push, tools: ['acme__git_push'] },
      ]).credential,
    });
    expect(pluginIssues(git('read', 'read-write'))).toEqual([]);
    expect(pluginIssues(git('read-write', 'read-write'))).toEqual([
      "credential.scopeUses[2].access: 'read-write' but every tool it names only reads (a git remote's fetch): ask 'read'",
    ]);
    // A tool outside the git remote is not judged: SDK 6 actions say no read or write.
    expect(pluginIssues(withScopes([{ ...READ, access: 'read-write' }, WRITE]))).toEqual([]);
  });

  test('an empty list of scopes is refused, and so is a scope nothing says the use of', () => {
    expect(pluginIssues(withScopes([]))).toEqual([
      'credential.scopes: expected the scopes the tools use, at least one',
    ]);
    expect(pluginIssues(withUses(['things:read', 'things:write'], undefined))).toEqual([
      'credential.scopeUses: expected what each scope is for, with its tools or its sign-in reason',
    ]);
    const unsaid = ['things:read', 'things:write', 'profile'];
    expect(pluginIssues(withUses(unsaid, [READ, WRITE]))).toEqual([
      "credential.scopeUses: nothing says what 'profile' is for",
    ]);
    expect(pluginIssues(withUses(['things:read'], [READ, WRITE]))).toEqual([
      "credential.scopeUses: 'things:write' is not a scope of credential.scopes",
    ]);
  });
});

describe('a build as a host loads it', () => {
  test('a host refuses a build that lists its scopes without scopeUses, as definePlugin does', () => {
    const built = withUses(['things:read', 'things:write'], undefined);
    expect(pluginIssues(built)).toContain(
      'credential.scopeUses: expected what each scope is for, with its tools or its sign-in reason',
    );
    expect(() => createRegistry([built])).toThrow(
      /credential\.scopeUses: expected what each scope/,
    );
  });
});
