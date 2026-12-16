/**
 * Test helper: the doors a mission calls through, for the upgrade tests of the resource tree
 * (`resource-tree-upgrade.test.ts`). A tool call at the MCP door, a real `git clone` at the git
 * remote (served on a local listener), and the upstreams the calls reach: GitHub's REST reads
 * and writes the git host fake (`FakeGithubHost`) does not answer (`list_branches`, a pull
 * request, a branch protection), and Vercel's MCP server (the docs search). No request leaves
 * the machine.
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { VERCEL_MCP_URL } from '@vaubaan/plugin-vercel';

import type { GatewayRoot } from '../../../src/server/compose/root';
import { TEST_PUBLIC_URL, type RpcBody } from '../execution/testing';

let nextId = 1;

/** One `tools/call` at the MCP door with the mission's key. */
export async function callTool(
  root: Pick<GatewayRoot, 'execution'>,
  bearer: string,
  name: string,
  args: Record<string, unknown>,
): Promise<RpcBody> {
  const response = await root.execution.handlers.mcp(
    new Request(`${TEST_PUBLIC_URL}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: nextId++,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    }),
  );
  const text = await response.text();
  return (text ? JSON.parse(text) : {}) as RpcBody;
}

/** What a test asserts of an answer: passed, or the refusal's code. */
export function outcome(body: RpcBody): string {
  if (body.error !== undefined) {
    const reason = body.error.data?.code ?? body.error.data?.reason ?? body.error.message;
    return `refused: ${String(reason)}`;
  }
  if (body.result === undefined) return 'no answer';
  if (body.result.isError === true) return `tool error: ${JSON.stringify(body.result.content)}`;
  return 'passed';
}

/** A request one of the fakes below answered. */
export interface UpstreamCall {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

async function bodyOf(init: RequestInit | undefined): Promise<unknown> {
  if (typeof init?.body !== 'string') return null;
  try {
    return JSON.parse(init.body) as unknown;
  } catch {
    return init.body;
  }
}

/**
 * `RootDeps.serviceFetch`: GitHub's branch list, pull request and branch protection, and
 * Vercel's MCP server, answered here; anything else goes to `next` (the git host fake).
 */
export function upstreams(next: typeof fetch): { fetch: typeof fetch; calls: UpstreamCall[] } {
  const calls: UpstreamCall[] = [];
  const answer: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? 'GET';
    const record = async () => {
      calls.push({ method, url: `${url.origin}${url.pathname}`, body: await bodyOf(init) });
    };
    if (url.origin === 'https://api.github.com') {
      const repo = /^\/repos\/([^/]+)\/([^/]+)\/(.+)$/.exec(url.pathname);
      const rest = repo?.[3] ?? '';
      if (repo && rest === 'branches' && method === 'GET') {
        await record();
        return json(
          ['main', 'feature/login', 'feature/signup'].map((name) => ({
            name,
            commit: { sha: '0'.repeat(40), url: '' },
            protected: false,
          })),
        );
      }
      if (repo && rest === 'pulls' && method === 'POST') {
        await record();
        const body = (await bodyOf(init)) as { head?: string; base?: string } | null;
        return json(
          {
            number: 7,
            state: 'open',
            html_url: `https://github.com/${repo[1]}/${repo[2]}/pull/7`,
            head: { ref: body?.head },
            base: { ref: body?.base },
          },
          201,
        );
      }
      const protection = /^branches\/(.+)\/protection$/.exec(rest);
      if (repo && protection && method === 'PUT') {
        await record();
        return json({ url: `${url.origin}${url.pathname}` });
      }
    }
    if (`${url.origin}${url.pathname}` === VERCEL_MCP_URL && method === 'POST') {
      const request = (await bodyOf(init)) as {
        id?: number;
        method?: string;
        params?: { name?: string };
      } | null;
      if (request?.id === undefined) return new Response(null, { status: 202 });
      if (request.method === 'tools/call') await record();
      const result =
        request.method === 'initialize'
          ? {
              protocolVersion: '2025-06-18',
              capabilities: { tools: {} },
              serverInfo: { name: 'vercel', version: '1' },
            }
          : { content: [{ type: 'text', text: `docs on ${request.params?.name ?? '?'}` }] };
      return new Response(
        `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: request.id, result })}\n\n`,
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      );
    }
    return next(input, init);
  };
  return { fetch: answer, calls };
}

/** The git door of a root on a local listener, for the real `git` client. */
export async function serveGitDoor(
  handle: (request: Request) => Promise<Response>,
): Promise<{ readonly base: string; close(): Promise<void> }> {
  const server = createServer((req, res) => {
    void (async () => {
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
      }
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const init: RequestInit & { duplex?: 'half' } = {
        method: req.method,
        headers,
        ...(hasBody
          ? { body: Readable.toWeb(req) as ReadableStream<Uint8Array>, duplex: 'half' }
          : {}),
      };
      const response = await handle(new Request(`http://127.0.0.1${req.url ?? '/'}`, init));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) {
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          res.write(chunk);
        }
      }
      res.end();
    })().catch((err: unknown) => {
      if (!res.headersSent) res.writeHead(500);
      res.end(String(err));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}/git/github/`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** `git clone` of `url` with the mission's key, as the setup kit's credential helper gives it. */
export async function cloneWith(
  url: string,
  key: string,
): Promise<{ readonly code: number; readonly stderr: string }> {
  const home = mkdtempSync(join(tmpdir(), 'vaubaan-upgrade-clone-'));
  const config: Record<string, string> = {
    'credential.helper':
      '!f() { echo username=mission; echo "password=$VAUBAAN_MISSION_TOKEN"; }; f',
    'init.defaultBranch': 'main',
  };
  const entries = Object.entries(config);
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    NODE_ENV: process.env.NODE_ENV ?? 'test',
    HOME: home,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_COUNT: String(entries.length),
    VAUBAAN_MISSION_TOKEN: key,
  };
  entries.forEach(([k, v], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = k;
    env[`GIT_CONFIG_VALUE_${i}`] = v;
  });
  try {
    return await new Promise((resolve) => {
      execFile(
        'git',
        ['clone', '-q', url, join(home, 'work')],
        { cwd: home, env, timeout: 60_000 },
        (error, _stdout, stderr) => {
          const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
          resolve({ code, stderr: String(stderr) });
        },
      );
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}
