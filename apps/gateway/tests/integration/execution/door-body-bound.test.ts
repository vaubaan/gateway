/**
 * The execution door reads a request's body once, within the MCP SDK's own bound, before
 * anything parses it (spec §4.1): over the bound it answers the SDK's 413 without parsing a
 * byte, a streamed body with no declared length stops being read past the bound, and under
 * it the SDK is handed the parsed body, so a normal call and a body that is not JSON answer
 * as they always did.
 */
import { DEFAULT_MAX_REQUEST_BODY_SIZE } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  executionInstance,
  line,
  TEST_PUBLIC_URL,
  type ExecutionInstance,
  type IssuedMission,
} from '../../support/execution/testing';

const TOO_LARGE = `Payload Too Large: Request body must not exceed ${DEFAULT_MAX_REQUEST_BODY_SIZE} bytes`;
/** One chunk of a streamed body, a quarter of the bound. */
const CHUNK_BYTES = DEFAULT_MAX_REQUEST_BODY_SIZE / 4;

function post(token: string, body: BodyInit, headers: Record<string, string> = {}): Request {
  return new Request(`${TEST_PUBLIC_URL}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
      ...headers,
    },
    body,
    duplex: 'half',
  } as RequestInit);
}

/** The calls to `JSON.parse` that parsed a request body (the gateway parses small rows too). */
function bodyParses(parse: { mock: { calls: unknown[][] } }): number {
  return parse.mock.calls.filter(([text]) => typeof text === 'string' && text.length >= CHUNK_BYTES)
    .length;
}

/** A `tools/list` padded past the bound: valid JSON, so a parse would succeed if one ran. */
function oversizedList(): string {
  return JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/list',
    params: { _meta: { pad: 'x'.repeat(DEFAULT_MAX_REQUEST_BODY_SIZE) } },
  });
}

describe('execution door: the request body is read once, within the SDK bound', () => {
  let instance: ExecutionInstance;
  let mission: IssuedMission;

  beforeEach(async () => {
    instance = await executionInstance();
    mission = await instance.issue({ policy: [line('depot.read')] });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await instance.close();
  });

  it('answers 413 to a body over the bound before any parse (no json(), no JSON.parse)', async () => {
    const body = oversizedList();
    const request = post(mission.token, body);
    const json = vi.spyOn(Request.prototype, 'json');
    const parse = vi.spyOn(JSON, 'parse');

    const response = await instance.root.execution.handlers.mcp(request);
    const parsesDuringTheCall = bodyParses(parse);

    expect(response.status).toBe(413);
    expect(json).not.toHaveBeenCalled();
    expect(parsesDuringTheCall).toBe(0);
    expect(await response.json()).toEqual({
      jsonrpc: '2.0',
      error: { code: -32000, message: TOO_LARGE },
      id: null,
    });
  });

  it('stops reading a streamed body with no declared length once past the bound', async () => {
    const chunk = new TextEncoder().encode('x'.repeat(CHUNK_BYTES));
    const total = 12;
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulled === total) return controller.close();
        pulled += 1;
        controller.enqueue(chunk);
      },
    });
    const request = post(mission.token, stream);
    expect(request.headers.get('content-length')).toBeNull();
    const parse = vi.spyOn(JSON, 'parse');

    const response = await instance.root.execution.handlers.mcp(request);
    const parsesDuringTheCall = bodyParses(parse);

    expect(response.status).toBe(413);
    expect(parsesDuringTheCall).toBe(0);
    // Four chunks fill the bound; the fifth crosses it and the read stops there.
    expect(pulled).toBeLessThan(total);
    expect(pulled * CHUNK_BYTES).toBeLessThanOrEqual(
      DEFAULT_MAX_REQUEST_BODY_SIZE + 2 * CHUNK_BYTES,
    );
  });

  it('serves a normal call under the bound end to end, the body parsed once', async () => {
    const { status, body } = await instance.rpc(mission.token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    });
    expect(status).toBe(200);
    expect((body.result?.tools as { name: string }[]).map((t) => t.name)).toContain(
      'depot__read_item',
    );
  });

  it('answers a body that is not JSON as it always did: 400, parse error', async () => {
    const response = await instance.root.execution.handlers.mcp(post(mission.token, '{"jsonrpc":'));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      jsonrpc: '2.0',
      error: { code: -32700, message: 'Parse error: Invalid JSON' },
      id: null,
    });
  });
});
