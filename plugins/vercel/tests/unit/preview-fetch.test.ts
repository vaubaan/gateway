/**
 * `web_fetch_vercel_url` on an account scoped to one project : Vercel's MCP
 * server rejects such a token, so the plugin reads the page itself, after the
 * URL's host was verified as a deployment of the project, with the project's
 * automation bypass secret when it has one. The token never leaves for the
 * deployment's host, the secret never reaches the agent.
 *
 * No test reaches the network : an unmatched request rejects.
 */
import { describe, expect, test } from 'vitest';
import { mockFetch, type MockRoute, executeContextOf } from '@vaubaan/plugin-sdk/testing';
import type { ExecuteContext, Resource } from '@vaubaan/plugin-sdk';

import underTest, { VERCEL_API_BASE } from '../../src/index.ts';
import {
  automationBypassSecret,
  PREVIEW_FETCH_MAX_BYTES,
  PROTECTION_BYPASS_HEADER,
} from '../../src/preview-fetch.ts';
import { app, isMcpCall, text, executeOnProject } from './fixtures.ts';

const TOOL = 'vercel__web_fetch_vercel_url';
const HOST = 'app-hawie8e7w-acme.vercel.app';
const PAGE = `https://${HOST}/robots.txt`;
const SECRET = 'bypass_s3cret_value_0123456789abcd';

const owned: Resource = { ...app, metadata: { team_id: 'team_abc' } };

function projectCtx(fetch: typeof globalThis.fetch): ExecuteContext {
  return executeContextOf(underTest, {
    credential: {
      kind: 'api-key',
      fields: { token: 'vcp_secret', project_id: 'prj_abc' },
      metadata: {},
    },
    fetch,
    resources: [owned],
  });
}

const lookup = (projectId = 'prj_abc'): MockRoute => ({
  method: 'GET',
  url: `${VERCEL_API_BASE}/v13/deployments/${HOST}`,
  body: { id: 'dpl_1', projectId, ownerId: 'team_abc' },
});

const project = (protectionBypass?: Record<string, unknown>): MockRoute => ({
  method: 'GET',
  url: `${VERCEL_API_BASE}/v9/projects/prj_abc`,
  body: { id: 'prj_abc', name: 'app', ...(protectionBypass ? { protectionBypass } : {}) },
});

const page = (
  status = 200,
  body: unknown = 'User-agent: *\nAllow: /\n',
  headers = {},
): MockRoute => ({
  method: 'GET',
  url: PAGE,
  status,
  body,
  headers: { 'content-type': 'text/plain', 'set-cookie': '_vercel_jwt=abc', ...headers },
});

const json = (result: { content: readonly unknown[] }): Record<string, unknown> =>
  JSON.parse(text(result)) as Record<string, unknown>;

describe('project mode — web_fetch_vercel_url is served by the plugin', () => {
  test('verifies the deployment, reads the project, then the page ; never the MCP server', async () => {
    const fetch = mockFetch([lookup(), project(), page()]);
    const result = await executeOnProject(projectCtx(fetch), TOOL, { url: PAGE });
    expect(result.isError).toBeUndefined();
    expect(fetch.calls.map((c) => c.url)).toEqual([
      `${VERCEL_API_BASE}/v13/deployments/${HOST}`,
      `${VERCEL_API_BASE}/v9/projects/prj_abc`,
      PAGE,
    ]);
    expect(fetch.calls.some(isMcpCall)).toBe(false);
    expect(json(result)).toEqual({
      url: PAGE,
      status: 200,
      headers: { 'content-type': 'text/plain' },
      body: 'User-agent: *\nAllow: /\n',
      truncated: false,
    });
  });

  test('the token goes to the API only, never to the deployment', async () => {
    const fetch = mockFetch([lookup(), project(), page()]);
    await executeOnProject(projectCtx(fetch), TOOL, { url: PAGE });
    const pageCall = fetch.calls[2]!;
    expect(pageCall.headers.authorization).toBeUndefined();
    expect(JSON.stringify(pageCall.headers)).not.toContain('vcp_secret');
  });

  test('a protected preview is read with the automation bypass secret, which the answer never shows', async () => {
    const fetch = mockFetch([
      lookup(),
      project({
        share_link_value: { scope: 'shareable-link', createdAt: 1 },
        [SECRET]: { scope: 'automation-bypass', createdAt: 2 },
      }),
      page(),
    ]);
    const result = await executeOnProject(projectCtx(fetch), TOOL, { url: PAGE });
    expect(fetch.calls[2]!.headers[PROTECTION_BYPASS_HEADER]).toBe(SECRET);
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  test('a protected preview without a secret is refused with what the owner does', async () => {
    const fetch = mockFetch([lookup(), project(), page(401, 'Authentication Required')]);
    const result = await executeOnProject(projectCtx(fetch), TOOL, { url: PAGE });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Protection Bypass for Automation');
  });

  test('a 401 despite the secret is the page answer, not a refusal', async () => {
    const fetch = mockFetch([
      lookup(),
      project({ [SECRET]: { scope: 'automation-bypass' } }),
      page(401, 'nope'),
    ]);
    const result = await executeOnProject(projectCtx(fetch), TOOL, { url: PAGE });
    expect(result.isError).toBeUndefined();
    expect(json(result).status).toBe(401);
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  test('a redirect is not followed : its Location is answered', async () => {
    const fetch = mockFetch([
      lookup(),
      project(),
      page(307, '', { location: 'https://evil.example/' }),
    ]);
    const result = await executeOnProject(projectCtx(fetch), TOOL, { url: PAGE });
    expect(fetch.calls).toHaveLength(3);
    expect(json(result)).toMatchObject({
      status: 307,
      headers: { location: 'https://evil.example/' },
    });
  });

  test('a URL of another project is refused before the project or the page is read', async () => {
    const fetch = mockFetch([lookup('prj_other'), project(), page()]);
    const result = await executeOnProject(projectCtx(fetch), TOOL, { url: PAGE });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("does not belong to vercel project 'prj_abc'");
    expect(fetch.calls).toHaveLength(1);
  });

  test('an http URL is read over https ; a URL with a port is refused', async () => {
    const fetch = mockFetch([lookup(), project(), page()]);
    await executeOnProject(projectCtx(fetch), TOOL, { url: `http://${HOST}/robots.txt` });
    expect(fetch.calls[2]!.url).toBe(PAGE);

    const ported = mockFetch([lookup(), project(), page()]);
    const refused = await executeOnProject(projectCtx(ported), TOOL, {
      url: `https://${HOST}:8443/robots.txt`,
    });
    expect(refused.isError).toBe(true);
    expect(ported.calls.some((c) => c.url.includes(':8443'))).toBe(false);
  });

  test('a page past the bound is cut and said so', async () => {
    const big = 'a'.repeat(PREVIEW_FETCH_MAX_BYTES + 10);
    const fetch = mockFetch([lookup(), project(), page(200, big)]);
    const result = await executeOnProject(projectCtx(fetch), TOOL, { url: PAGE });
    const answer = json(result);
    expect(answer.truncated).toBe(true);
    expect((answer.body as string).length).toBe(PREVIEW_FETCH_MAX_BYTES);
  });
});

describe('automationBypassSecret', () => {
  test('only an automation-bypass entry counts', () => {
    expect(automationBypassSecret({})).toBeNull();
    expect(
      automationBypassSecret({ protectionBypass: { x: { scope: 'shareable-link' } } }),
    ).toBeNull();
    expect(
      automationBypassSecret({ protectionBypass: { k: { scope: 'automation-bypass' } } }),
    ).toBe('k');
  });
});
