/**
 * Identifiers that reach a request path : what the split reads is what
 * `execute` sends, or the call is refused by both.
 *
 * `encodeURIComponent` leaves `.` and `..` untouched and every URL parser
 * removes dot segments, so `DELETE …/domains/..` is sent as
 * `DELETE …/projects/{id}/`. Each identifier kind therefore has one grammar
 * (`pathIdent`, `domainName`, `readDeploymentTargets`), shared by the
 * split and the executor. A refused value costs no network call.
 */
import { describe, expect, test } from 'vitest';
import type { Part, PartsOutcome, Resource } from '@vaubaan/plugin-sdk';
import { mockFetch } from '@vaubaan/plugin-sdk/testing';

import { pathIdent } from '../../src/classify.ts';
import { domainName, readDeploymentTargets } from '../../src/call.ts';
import { vercelPlugin, VERCEL_API_BASE } from '../../src/index.ts';
import { ACTION } from '../../src/parts.ts';
import {
  app,
  credential,
  ctx,
  deploymentRoute,
  forwardedArgs,
  isMcpCall,
  mcpRoute,
  TEAM,
  executeOnProject,
  onProject,
} from './fixtures.ts';

/** Values no identifier position may let through. */
const HOSTILE: ReadonlyArray<readonly [label: string, value: string]> = [
  ['a double dot', '..'],
  ['a single dot', '.'],
  ['a dot segment inside', 'a/../b'],
  ['a separator', 'a/b'],
  ['an encoded double dot', '%2e%2e'],
  ['an encoded separator', '%2f'],
  ['a double dot and an encoded separator', '..%2f'],
  ['an empty string', ''],
  ['a 5000-character value', 'x'.repeat(5000)],
  ['a newline', 'a\nb'],
  ['a query and a fragment', 'a?x=1#y'],
  ['a backslash', 'a\\b'],
];

/** A part on the project of the case (`app`). */
const onApp = (action: string): Part => ({ type: 'project', resource: 'prj_abc', action });

/** A part on one environment of the project of the case. */
const inEnv = (env: string, action: string): Part => ({
  type: 'environment',
  resource: `prj_abc:${env}`,
  action,
});

/** The plugin's split, as the host calls it, the call naming its project as `onProject` says. */
function partsOf(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [app],
): PartsOutcome {
  return vercelPlugin.parts(tool, onProject(tool, args), resources);
}

function isDeclined(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [app],
): boolean {
  return 'declined' in partsOf(tool, args, resources);
}

/** `execute` declines the call itself and no request leaves. */
async function expectRefusedWithoutCall(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [app],
  label?: string,
): Promise<void> {
  const fetch = mockFetch([]);
  const result = await executeOnProject(ctx(fetch, resources), tool, args);
  expect(result.isError, label).toBe(true);
  expect(fetch.calls, label).toHaveLength(0);
}

/** Every identifier an argument places in a request path (or, for `name`, next to one). */
const POSITIONS: ReadonlyArray<{
  position: string;
  tool: string;
  args: (value: string) => Record<string, unknown>;
}> = [
  { position: 'delete_env_var id', tool: 'vercel__delete_env_var', args: (id) => ({ id }) },
  {
    position: 'verify_project_domain domain',
    tool: 'vercel__verify_project_domain',
    args: (domain) => ({ domain }),
  },
  {
    position: 'remove_project_domain domain',
    tool: 'vercel__remove_project_domain',
    args: (domain) => ({ domain }),
  },
  {
    position: 'add_project_domain name (request body)',
    tool: 'vercel__add_project_domain',
    args: (name) => ({ name }),
  },
  {
    position: 'projectId of a REST tool',
    tool: 'vercel__list_env_vars',
    args: (projectId) => ({ projectId }),
  },
  {
    position: 'projectId of a rewrapped tool',
    tool: 'vercel__get_project',
    args: (projectId) => ({ projectId }),
  },
  {
    position: 'get_deployment idOrUrl',
    tool: 'vercel__get_deployment',
    args: (idOrUrl) => ({ idOrUrl }),
  },
  {
    position: 'get_deployment_build_logs idOrUrl',
    tool: 'vercel__get_deployment_build_logs',
    args: (idOrUrl) => ({ idOrUrl }),
  },
  {
    position: 'get_runtime_logs deploymentId',
    tool: 'vercel__get_runtime_logs',
    args: (deploymentId) => ({ deploymentId }),
  },
  {
    position: 'get_access_to_vercel_url url',
    tool: 'vercel__get_access_to_vercel_url',
    args: (url) => ({ url }),
  },
  {
    position: 'web_fetch_vercel_url url',
    tool: 'vercel__web_fetch_vercel_url',
    args: (url) => ({ url }),
  },
];

describe('vercel identifiers — a value that could leave its position is refused by the split and by execute', () => {
  test.each(POSITIONS.map((p) => [p.position, p] as const))(
    '%s : every hostile value is declined by the split and refused by execute before any network call',
    async (_position, { tool, args }) => {
      for (const [label, value] of HOSTILE) {
        expect(isDeclined(tool, args(value)), label).toBe(true);
        await expectRefusedWithoutCall(tool, args(value), [app], label);
      }
    },
  );

  test('a missing or non-string identifier is refused by both', async () => {
    for (const [tool, args] of [
      ['vercel__delete_env_var', { id: 42 }],
      ['vercel__delete_env_var', {}],
      ['vercel__verify_project_domain', { domain: ['a.com'] }],
      ['vercel__verify_project_domain', {}],
      ['vercel__remove_project_domain', { domain: null }],
      ['vercel__add_project_domain', { name: { a: 1 } }],
      ['vercel__add_project_domain', {}],
    ] as const) {
      const label = `${tool} ${JSON.stringify(args)}`;
      expect(isDeclined(tool, args), label).toBe(true);
      await expectRefusedWithoutCall(tool, args, [app], label);
    }
  });
});

describe('vercel identifiers — the dot-segment reproductions', () => {
  test('remove_project_domain `..` never becomes DELETE /v9/projects/{id}/', async () => {
    expect(partsOf('vercel__remove_project_domain', { domain: '..' })).toEqual({
      declined: 'domain: missing or malformed domain name',
    });
    await expectRefusedWithoutCall('vercel__remove_project_domain', { domain: '..' });
  });

  test('verify_project_domain `..` never becomes POST /v9/projects/{id}/verify', async () => {
    await expectRefusedWithoutCall('vercel__verify_project_domain', { domain: '..' });
  });

  test('delete_env_var `..` never becomes DELETE /v9/projects/{id}/env', async () => {
    expect(partsOf('vercel__delete_env_var', { id: '..' })).toEqual({
      declined: 'id: missing or malformed env var id',
    });
    await expectRefusedWithoutCall('vercel__delete_env_var', { id: '..' });
  });
});

describe('vercel identifiers — legitimate shapes keep working, and the request names what the split reads', () => {
  test.each([
    'www.example.com',
    'example.com',
    '*.example.com',
    'xn--bcher-kva.example',
    'a-b.c-d.example.co.uk',
    'localhost',
  ])('domain %s is read whole by the split and sent as one path segment', async (domain) => {
    // A domain is no resource on SDK 6: the part names the project, and the domain is read by
    // `domainName`, the grammar the split and execute share, into the path sent.
    expect(partsOf('vercel__remove_project_domain', { domain })).toEqual({
      parts: [onApp(ACTION.domainWrite)],
    });
    expect(domainName(domain)).toBe(domain);
    const fetch = mockFetch([{ method: 'DELETE', url: /./, body: {} }]);
    await executeOnProject(ctx(fetch), 'vercel__remove_project_domain', { domain });
    expect(fetch.calls.map((c) => c.url)).toEqual([
      `${VERCEL_API_BASE}/v9/projects/prj_abc/domains/${domain}?teamId=${TEAM}`,
    ]);
    // What a URL parser makes of it is the same path : no segment was removed.
    expect(new URL(fetch.calls[0]!.url).pathname).toBe(`/v9/projects/prj_abc/domains/${domain}`);
  });

  test('a value that is not a domain name is refused by both', async () => {
    for (const domain of [
      '.com',
      'example..com',
      'example.com.',
      '-a.com',
      'a-.com',
      'a b.com',
      'exa_mple.com',
      'a.*.com',
    ]) {
      expect(isDeclined('vercel__verify_project_domain', { domain }), domain).toBe(true);
      await expectRefusedWithoutCall('vercel__verify_project_domain', { domain }, [app], domain);
    }
  });

  test('a domain longer than 253 characters is refused', async () => {
    const domain = `${'a'.repeat(60)}.`.repeat(5) + 'com';
    expect(isDeclined('vercel__add_project_domain', { name: domain })).toBe(true);
    await expectRefusedWithoutCall('vercel__add_project_domain', { name: domain });
  });

  test('an env var id is read by the split and sent as the same single segment', async () => {
    const id = 'Ab12Cd34Ef56Gh78';
    expect(partsOf('vercel__delete_env_var', { id })).toEqual({
      parts: [
        inEnv('production', ACTION.envVarWrite),
        inEnv('preview', ACTION.envVarWrite),
        inEnv('development', ACTION.envVarWrite),
        onApp(ACTION.envVarFanOut),
      ],
    });
    expect(pathIdent(id)).toBe(id);
    const fetch = mockFetch([{ method: 'DELETE', url: /./, body: {} }]);
    await executeOnProject(ctx(fetch), 'vercel__delete_env_var', { id });
    expect(fetch.calls.map((c) => c.url)).toEqual([
      `${VERCEL_API_BASE}/v9/projects/prj_abc/env/${id}?teamId=${TEAM}`,
    ]);
  });

  test('a deployment id and a deployment hostname are looked up as one path segment', async () => {
    for (const key of [
      'dpl_5WJWYSyB7BpgTj3EuwF37WMRBXBtPQ2iTMJHJBJyRfd',
      'my-app-abc123.vercel.app',
    ]) {
      const fetch = mockFetch([
        deploymentRoute(key, { id: 'dpl_own', projectId: 'prj_abc', ownerId: TEAM }),
        mcpRoute,
      ]);
      const result = await executeOnProject(ctx(fetch), 'vercel__get_runtime_logs', {
        deploymentId: key,
      });
      expect(result.isError).toBeUndefined();
      expect(forwardedArgs(fetch.calls.find(isMcpCall)!).deploymentId).toBe('dpl_own');
    }
    // A deployment is no resource on SDK 6: an id and a hostname split alike, on the project,
    // and `readDeploymentTargets`, the reading the split and execute share, gives the key looked up.
    for (const idOrUrl of ['dpl_abc', 'my-app-abc123.vercel.app']) {
      expect(partsOf('vercel__get_deployment', { idOrUrl }), idOrUrl).toEqual({
        parts: [onApp(ACTION.readDeployment), onApp(ACTION.readProject)],
      });
      expect(readDeploymentTargets('vercel__get_deployment', { idOrUrl }), idOrUrl).toEqual({
        targets: [{ arg: 'idOrUrl', key: idOrUrl, href: null }],
      });
      const fetch = mockFetch([
        deploymentRoute(idOrUrl, { id: 'dpl_own', projectId: 'prj_abc', ownerId: TEAM }),
        mcpRoute,
      ]);
      await executeOnProject(ctx(fetch), 'vercel__get_deployment', { idOrUrl });
      expect(fetch.calls[0]!.url, idOrUrl).toBe(
        `${VERCEL_API_BASE}/v13/deployments/${idOrUrl}?teamId=${TEAM}`,
      );
    }
  });
});

describe('vercel identifiers — the deployment segment is read like execute reads it', () => {
  test('a `url` that execute refuses (no scheme) is declined by the split too', async () => {
    expect(isDeclined('vercel__get_access_to_vercel_url', { url: 'dep-foo' })).toBe(true);
    await expectRefusedWithoutCall('vercel__get_access_to_vercel_url', { url: 'dep-foo' });
  });

  test.each([
    ['vercel__list_deployments', { idOrUrl: 'dpl_foreign' }],
    ['vercel__list_toolbar_threads', { url: 'https://other.vercel.app/' }],
    ['vercel__get_project', { deploymentId: 'dpl_foreign' }],
    ['vercel__deploy_to_vercel', { url: 'https://other.vercel.app/' }],
    ['vercel__get_deployment', { idOrUrl: 'dpl_x', deploymentId: 'dpl_foreign' }],
    ['vercel__get_runtime_logs', { deploymentId: 'dpl_x', idOrUrl: 'dpl_foreign' }],
  ] as const)(
    '%s %j : a deployment argument the tool does not declare is refused, never forwarded unverified',
    async (tool, args) => {
      expect(isDeclined(tool, args)).toBe(true);
      await expectRefusedWithoutCall(tool, args);
    },
  );

  test('a required deployment argument that is missing is declined by the split, as by execute', async () => {
    expect(isDeclined('vercel__get_deployment', {})).toBe(true);
    await expectRefusedWithoutCall('vercel__get_deployment', {});
    // Optional : `get_runtime_logs` without `deploymentId` reads the whole project.
    expect(partsOf('vercel__get_runtime_logs', {})).toEqual({
      parts: [onApp(ACTION.readDeployment), onApp(ACTION.readProject)],
    });
    expect(readDeploymentTargets('vercel__get_runtime_logs', {})).toEqual({ targets: [] });
    const fetch = mockFetch([mcpRoute]);
    await executeOnProject(ctx(fetch), 'vercel__get_runtime_logs', {});
    expect(fetch.calls.filter((c) => !isMcpCall(c))).toEqual([]);
    expect(forwardedArgs(fetch.calls.find(isMcpCall)!).deploymentId).toBeUndefined();
  });
});

describe('vercel identifiers — values that only travel in a JSON body or a query', () => {
  test('firewall ruleId with any hostile value : parts on the project, URL unchanged, id in the JSON body', async () => {
    for (const [label, ruleId] of HOSTILE.filter(([, value]) => value !== '')) {
      expect(partsOf('vercel__remove_firewall_rule', { ruleId }), label).toEqual({
        parts: [onApp(ACTION.firewallRuleWrite)],
      });
      const fetch = mockFetch([{ method: 'PATCH', url: /./, body: {} }]);
      await executeOnProject(ctx(fetch), 'vercel__remove_firewall_rule', { ruleId });
      expect(
        fetch.calls.map((c) => c.url),
        label,
      ).toEqual([
        `${VERCEL_API_BASE}/v1/security/firewall/config?teamId=${TEAM}&projectId=prj_abc`,
      ]);
      expect(fetch.calls[0]!.json, label).toEqual({ action: 'rules.remove', id: ruleId });
    }
  });

  test('manage_ip_blocking insert ignores `id` : the parts do not depend on it, nor does the request', async () => {
    const insert = { operation: 'insert', ip: '1.2.3.4', id: 'ip_other' };
    const remove = { operation: 'remove', id: 'ip_1' };
    for (const args of [insert, remove]) {
      expect(partsOf('vercel__manage_ip_blocking', args), args.operation).toEqual({
        parts: [onApp(ACTION.ipRuleWrite)],
      });
    }
    const sent = async (args: Record<string, unknown>): Promise<unknown> => {
      const fetch = mockFetch([{ method: 'PATCH', url: /./, body: {} }]);
      await executeOnProject(ctx(fetch), 'vercel__manage_ip_blocking', args);
      expect(fetch.calls).toHaveLength(1);
      return fetch.calls[0]!.json;
    };
    expect(await sent(insert)).toEqual({ action: 'ip.insert', value: { ip: '1.2.3.4' } });
    expect(await sent(remove)).toEqual({ action: 'ip.remove', id: 'ip_1' });
  });

  test('an env var key that is not path-safe splits on its environment and is sent in the body only', async () => {
    const key = 'A/../B';
    expect(partsOf('vercel__upsert_env_var', { key, value: 'v', target: ['preview'] })).toEqual({
      parts: [inEnv('preview', ACTION.envVarWrite)],
    });
    const fetch = mockFetch([{ method: 'POST', url: /./, body: {} }]);
    await executeOnProject(ctx(fetch), 'vercel__upsert_env_var', {
      key,
      value: 'v',
      target: ['preview'],
    });
    expect(fetch.calls.map((c) => c.url)).toEqual([
      `${VERCEL_API_BASE}/v10/projects/prj_abc/env?teamId=${TEAM}&upsert=true`,
    ]);
    expect((fetch.calls[0]!.json as { key?: unknown }).key).toBe(key);
  });
});

describe('vercel identifiers — a project ref that is not a path-safe identifier is never used', () => {
  const odd: Resource = { service: 'vercel', ref: 'a/b', displayName: 'odd' };
  const dotted: Resource = { service: 'vercel', ref: '..', displayName: 'dots' };

  test.each([odd, dotted])(
    'resource ref $ref : named or implied, the call is refused',
    async (res) => {
      for (const args of [{}, { projectId: res.ref }]) {
        expect(isDeclined('vercel__list_env_vars', args, [res])).toBe(true);
        await expectRefusedWithoutCall('vercel__list_env_vars', args, [res]);
        expect(isDeclined('vercel__get_project', args, [res])).toBe(true);
        await expectRefusedWithoutCall('vercel__get_project', args, [res]);
      }
    },
  );

  test('discovery refuses a project id that is not a path-safe identifier', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${VERCEL_API_BASE}/v2/teams/${TEAM}`, body: { id: TEAM } },
      {
        method: 'GET',
        url: (u) => u.startsWith(`${VERCEL_API_BASE}/v10/projects?`),
        body: {
          projects: [
            { id: 'prj_ok', name: 'ok' },
            { id: '../x', name: 'odd' },
          ],
        },
      },
    ]);
    await expect(vercelPlugin.discoverResources({ credential, fetch })).rejects.toThrow(
      /not a path-safe identifier/,
    );
  });
});
