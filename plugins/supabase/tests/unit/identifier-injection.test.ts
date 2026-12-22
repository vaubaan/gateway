/**
 * Identifiers that reach a request : what the split reads is what `execute`
 * sends, or the call is refused by both.
 *
 * `encodeURIComponent` leaves `.` and `..` untouched and every URL parser
 * removes dot segments, so `DELETE …/functions/..` is sent as
 * `DELETE …/projects/{ref}/` and `…/object/public/../../bucket/x` as
 * `…/bucket/x`. Each identifier kind therefore has one grammar, shared by the
 * split and the executor (`readIdentifiers`). A refused value costs no
 * network call — not even the `service_role` key lookup of the data plane.
 *
 * The SQL of `execute_sql` / `apply_migration` is out of scope here
 * (docs/decisions/pivot-to-risk-based-model.md).
 */
import { describe, expect, test } from 'vitest';

import type { ExecuteContext, Part, PartsOutcome, Resource } from '@vaubaan/plugin-sdk';
import { mockFetch, type MockRoute, executeContextOf } from '@vaubaan/plugin-sdk/testing';

import { namingProject } from './naming-project.ts';
import { readIdentifiers } from '../../src/classify.ts';
import underTest, { SUPABASE_API_BASE } from '../../src/index.ts';
import { ACTION } from '../../src/parts.ts';
import { supabasePlugin } from './naming-project.ts';
import { resultText, sentQuery } from './support.ts';

const REF = 'tlqgxnezmthbpzhdwxgi';
const MGMT = `${SUPABASE_API_BASE}/projects/${REF}`;
const DATA = `https://${REF}.supabase.co`;
const UUID = '6f1c2a3e-9b7d-4c5a-8e21-0d3f4a5b6c7d';

const project: Resource = {
  service: 'supabase',
  ref: REF,
  displayName: 'Acme / app',
};

const execCtx = (
  fetch: typeof globalThis.fetch,
  resources: readonly Resource[] = [project],
): ExecuteContext =>
  executeContextOf(underTest, {
    credential: { kind: 'api-key', fields: { access_token: 'sbp_access' }, metadata: {} },
    fetch,
    resources,
  });

const API_KEYS_URL = `${MGMT}/api-keys`;

/** Supabase answering anything : a test then reads what was sent. */
const upstream: readonly MockRoute[] = [
  { method: 'GET', url: API_KEYS_URL, body: [{ name: 'service_role', api_key: 'sr.jwt' }] },
  { url: /./, body: {} },
];

/** Values no identifier position may let through. */
const HOSTILE: ReadonlyArray<readonly [label: string, value: string]> = [
  ['a double dot', '..'],
  ['a single dot', '.'],
  ['a dot segment inside', 'a/../b'],
  ['an encoded double dot', '%2e%2e'],
  ['an encoded separator', '%2f'],
  ['a double dot and an encoded separator', '..%2f'],
  ['an empty string', ''],
  ['a 5000-character value', 'x'.repeat(5000)],
  ['a newline', 'a\nb'],
  ['a query and a fragment', 'a?x=1#y'],
  ['a backslash', 'a\\b'],
];

/** A separator is legitimate inside an object path only. */
const SEPARATOR = ['a separator', 'a/b'] as const;

interface Position {
  readonly position: string;
  readonly tool: string;
  readonly args: (value: unknown) => Record<string, unknown>;
  /** Extra hostile values of this position, on top of `HOSTILE`. */
  readonly also?: ReadonlyArray<readonly [string, string]>;
}

const one = (
  tool: string,
  arg: string,
  rest: Record<string, unknown> = {},
  also: Position['also'] = [SEPARATOR],
): Position => ({
  position: `${tool.replace('supabase__', '')} ${arg}`,
  tool,
  args: (value) => ({ ...rest, [arg]: value }),
  also,
});

const file = { content_base64: 'AA' };
const PATH_HOSTILE: Position['also'] = [
  ['a leading double dot', '../other/x.png'],
  ['a climb to another bucket', 'a/../../bucket/victim'],
  ['a leading separator', '/a.png'],
  ['an empty segment', 'a//b.png'],
  ['a trailing separator', 'a/'],
  ['a dot segment at the end', 'a/.'],
];

/** Every identifier an argument places in a URL path, a query or a host. */
const POSITIONS: readonly Position[] = [
  one('supabase__get_project', 'project_ref'),
  one('supabase__delete_user', 'project_ref', { user_id: 'u1' }),
  one('supabase__get_sso_provider', 'provider_id'),
  one('supabase__update_sso_provider', 'provider_id'),
  one('supabase__delete_sso_provider', 'provider_id'),
  one('supabase__get_third_party_auth', 'tpa_id'),
  one('supabase__delete_third_party_auth', 'tpa_id'),
  one('supabase__get_function', 'function_slug'),
  one('supabase__get_function_body', 'function_slug'),
  one('supabase__update_function', 'function_slug'),
  one('supabase__delete_function', 'function_slug'),
  one('supabase__create_function', 'slug', { body: 'x' }),
  one('supabase__deploy_function', 'slug', { entrypoint_path: 'index.ts', files: [] }),
  one('supabase__get_user', 'user_id'),
  one('supabase__update_user', 'user_id'),
  one('supabase__delete_user', 'user_id'),
  one('supabase__create_bucket', 'id', { name: 'B' }),
  one('supabase__update_bucket', 'id'),
  one('supabase__delete_bucket', 'id'),
  one('supabase__list_objects', 'bucket'),
  one('supabase__upload_object', 'bucket', { path: 'p.txt', ...file }),
  one('supabase__delete_object', 'bucket', { path: 'p.txt' }),
  one('supabase__create_signed_url', 'bucket', { path: 'p.txt' }),
  one('supabase__upload_object', 'path', { bucket: 'b', ...file }, PATH_HOSTILE),
  one('supabase__delete_object', 'path', { bucket: 'b' }, PATH_HOSTILE),
  one('supabase__create_signed_url', 'path', { bucket: 'b' }, PATH_HOSTILE),
  one('supabase__get_advisors', 'type'),
  one('supabase__generate_link', 'email', { type: 'magiclink' }),
  one('supabase__generate_link', 'type', { email: 'a@b.c' }),
  one('supabase__upload_object', 'content_type', { bucket: 'b', path: 'p.txt', ...file }, [
    ['a header injection', 'text/plain\r\nx-evil: 1'],
  ]),
  {
    position: 'list_tables schemas[]',
    tool: 'supabase__list_tables',
    args: (value) => ({ schemas: ['public', value] }),
    also: [
      SEPARATOR,
      ['a quote', "pub'lic"],
      ['a backslash and a quote', "x\\' ) union select 1 --"],
    ],
  },
];

/** The non-string values every position but `content_type` refuses. */
const NON_STRING: readonly unknown[] = [42, null, ['x'], { id: 'x' }];

/** The reason the plugin's split declines the call, as the host calls it; null when it splits. */
function partsDeclined(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [project],
): string | null {
  const out = underTest.parts(tool, namingProject(args, resources), resources);
  return 'declined' in out ? out.declined : null;
}

/** The plugin's split, as the host calls it, on a call that names the project of the case. */
function partsOf(tool: string, args: Record<string, unknown>): PartsOutcome {
  return underTest.parts(tool, namingProject(args, [project]), [project]);
}

/** The parts of a call on the case's project, one per action : a part never names its object. */
function onProject(...actions: readonly string[]): { parts: Part[] } {
  return { parts: actions.map((action) => ({ type: 'project', resource: REF, action })) };
}

/** The identifier `name` as `readIdentifiers` reads it, the reading the split and execute share. */
function readId(tool: string, args: Record<string, unknown>, name: string): string {
  const read = readIdentifiers(tool, args);
  if ('denied' in read) throw new Error(`unexpected denial: ${read.denied}`);
  return read.id(name);
}

/** `execute` declines the call itself and no request leaves. */
async function expectRefusedWithoutCall(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [project],
  label?: string,
): Promise<void> {
  const fetch = mockFetch(upstream);
  const result = await supabasePlugin.execute(execCtx(fetch, resources), tool, args);
  expect(result.isError, label).toBe(true);
  expect(fetch.calls, label).toHaveLength(0);
}

/** The request `execute` made for the tool itself (the `service_role` key lookup left out). */
async function sent(tool: string, args: Record<string, unknown>) {
  const fetch = mockFetch(upstream);
  const result = await supabasePlugin.execute(execCtx(fetch), tool, args);
  expect(result.isError).toBeUndefined();
  const own = fetch.calls.filter((c) => c.url !== API_KEYS_URL);
  expect(own).toHaveLength(1);
  return own[0]!;
}

describe('supabase identifiers — a value that could leave its position is refused by the split and by execute', () => {
  test.each(POSITIONS.map((p) => [p.position, p] as const))(
    '%s : every hostile value is declined by the split and refused by execute, before any network call, for the same reason',
    async (_position, { tool, args, also, position }) => {
      for (const [label, value] of [...HOSTILE, ...(also ?? [])]) {
        const call = args(value);
        const denial = partsDeclined(tool, call);
        expect(denial, label).not.toBeNull();
        const fetch = mockFetch(upstream);
        const result = await supabasePlugin.execute(execCtx(fetch), tool, call);
        expect(result.isError, label).toBe(true);
        expect(fetch.calls, label).toHaveLength(0);
        expect(resultText(result), label).toBe(denial);
      }
      if (position.endsWith('content_type')) return;
      for (const value of NON_STRING) {
        const label = JSON.stringify(value);
        const call = args(value);
        expect(partsDeclined(tool, call), label).not.toBeNull();
        await expectRefusedWithoutCall(tool, call, [project], label);
      }
    },
  );
});

describe('supabase identifiers — the dot-segment reproductions', () => {
  test('delete_function `..` never becomes DELETE /v1/projects/{ref}/', async () => {
    expect(partsDeclined('supabase__delete_function', { function_slug: '..' })).toBe(
      'function_slug: missing or malformed.',
    );
    await expectRefusedWithoutCall('supabase__delete_function', { function_slug: '..' });
  });

  test('delete_object in bucket `..` never becomes DELETE /storage/v1/bucket/{victim}', async () => {
    const args = { bucket: '..', path: 'bucket/victim' };
    expect(partsDeclined('supabase__delete_object', args)).toBe('bucket: missing or malformed.');
    await expectRefusedWithoutCall('supabase__delete_object', args);
  });

  test('an object path never climbs out of its bucket', async () => {
    for (const [tool, extra] of [
      ['supabase__upload_object', file],
      ['supabase__delete_object', {}],
      ['supabase__create_signed_url', {}],
    ] as const) {
      const args = { bucket: 'public', path: '../private/secret.pdf', ...extra };
      expect(partsDeclined(tool, args)).toBe('path: missing or malformed.');
      await expectRefusedWithoutCall(tool, args);
    }
  });

  test('delete_user `..` never becomes DELETE /auth/v1/admin/', async () => {
    await expectRefusedWithoutCall('supabase__delete_user', { user_id: '..' });
  });

  test('delete_bucket `..` never becomes DELETE /storage/v1/', async () => {
    await expectRefusedWithoutCall('supabase__delete_bucket', { id: '..' });
  });
});

describe('supabase identifiers — one argument names the target, for the split and for execute', () => {
  test('get_function reads `function_slug` only : `slug` is not a second spelling', async () => {
    for (const tool of ['supabase__get_function', 'supabase__get_function_body']) {
      for (const args of [{ slug: 'allowed' }, { function_slug: 'a b', slug: 'allowed' }]) {
        expect(partsDeclined(tool, args)).toBe('function_slug: missing or malformed.');
        await expectRefusedWithoutCall(tool, args);
      }
    }
  });

  test('create_bucket : a malformed `id` is not replaced by `name`', async () => {
    const args = { id: 'not an id', name: 'allowed' };
    expect(partsDeclined('supabase__create_bucket', args)).toBe('id: missing or malformed.');
    await expectRefusedWithoutCall('supabase__create_bucket', args);
  });

  test('create_bucket : the bucket the split reads is the bucket created', async () => {
    // A bucket is no resource on SDK 6: the part names the project, and the bucket id is read
    // once, by `readIdentifiers`, the reading the split and execute share.
    const args = { id: 'avatars', name: 'Avatars' };
    expect(partsOf('supabase__create_bucket', args)).toEqual(onProject(ACTION.bucketWrite));
    expect(readId('supabase__create_bucket', args, 'id')).toBe('avatars');
    const call = await sent('supabase__create_bucket', args);
    expect(call.json).toEqual({ id: 'avatars', name: 'Avatars' });
    // Without `id`, Storage names the bucket after `name` : that is the id the split reads.
    expect(partsOf('supabase__create_bucket', { name: 'avatars' })).toEqual(
      onProject(ACTION.bucketWrite),
    );
    expect(readId('supabase__create_bucket', { name: 'avatars' }, 'id')).toBe('avatars');
    expect((await sent('supabase__create_bucket', { name: 'avatars' })).json).toEqual({
      name: 'avatars',
    });
  });

  test('get_advisors : a closed set, `security` when absent', async () => {
    expect((await sent('supabase__get_advisors', {})).url).toBe(`${MGMT}/advisors/security`);
    expect((await sent('supabase__get_advisors', { type: 'performance' })).url).toBe(
      `${MGMT}/advisors/performance`,
    );
    expect(partsDeclined('supabase__get_advisors', { type: 'other' })).toBe(
      'type: missing or malformed.',
    );
    await expectRefusedWithoutCall('supabase__get_advisors', { type: 'other' });
  });
});

describe('supabase identifiers — legitimate shapes keep working, and the request names what the split reads', () => {
  test.each([
    [
      'supabase__get_sso_provider',
      { provider_id: UUID },
      `${MGMT}/config/auth/sso/providers/${UUID}`,
    ],
    [
      'supabase__delete_sso_provider',
      { provider_id: UUID },
      `${MGMT}/config/auth/sso/providers/${UUID}`,
    ],
    [
      'supabase__get_third_party_auth',
      { tpa_id: UUID },
      `${MGMT}/config/auth/third-party-auth/${UUID}`,
    ],
    [
      'supabase__get_function',
      { function_slug: 'stripe-webhook_v2' },
      `${MGMT}/functions/stripe-webhook_v2`,
    ],
    ['supabase__get_function_body', { function_slug: 'hello' }, `${MGMT}/functions/hello/body`],
    ['supabase__delete_function', { function_slug: 'hello' }, `${MGMT}/functions/hello`],
    ['supabase__get_user', { user_id: UUID }, `${DATA}/auth/v1/admin/users/${UUID}`],
    ['supabase__delete_user', { user_id: UUID }, `${DATA}/auth/v1/admin/users/${UUID}`],
    ['supabase__delete_bucket', { id: 'my.bucket-1' }, `${DATA}/storage/v1/bucket/my.bucket-1`],
    ['supabase__list_objects', { bucket: 'avatars' }, `${DATA}/storage/v1/object/list/avatars`],
    [
      'supabase__delete_object',
      { bucket: 'avatars', path: 'folder/sub.dir/file.v1.png' },
      `${DATA}/storage/v1/object/avatars/folder/sub.dir/file.v1.png`,
    ],
    [
      'supabase__delete_object',
      { bucket: 'avatars', path: 'a..b/..c/d..' },
      `${DATA}/storage/v1/object/avatars/a..b/..c/d..`,
    ],
    [
      'supabase__create_signed_url',
      { bucket: 'avatars', path: 'u/123.png' },
      `${DATA}/storage/v1/object/sign/avatars/u/123.png`,
    ],
    [
      'supabase__deploy_function',
      { slug: 'hello', entrypoint_path: 'index.ts', files: [] },
      `${MGMT}/functions/deploy?slug=hello`,
    ],
    [
      'supabase__list_users',
      { page: 3, per_page: 25 },
      `${DATA}/auth/v1/admin/users?page=3&per_page=25`,
    ],
    ['supabase__list_users', {}, `${DATA}/auth/v1/admin/users?page=1&per_page=50`],
  ] as const)('%s %j → %s', async (tool, args, url) => {
    expect(partsDeclined(tool, args)).toBeNull();
    const call = await sent(tool, args);
    expect(call.url).toBe(url);
    // What a URL parser makes of it is the same path : no segment was removed.
    expect(new URL(call.url).href).toBe(url);
  });

  test('the split reads the identifier that is sent', async () => {
    const cases = [
      [
        'supabase__get_function',
        { function_slug: 'hello' },
        'function_slug',
        'hello',
        [ACTION.readData, ACTION.functionsRead],
        `${MGMT}/functions/hello`,
      ],
      [
        'supabase__get_sso_provider',
        { provider_id: UUID },
        'provider_id',
        UUID,
        [ACTION.readData],
        `${MGMT}/config/auth/sso/providers/${UUID}`,
      ],
      [
        'supabase__delete_bucket',
        { id: 'my.bucket-1' },
        'id',
        'my.bucket-1',
        [ACTION.bucketWrite, ACTION.storageBulkObjectWrite],
        `${DATA}/storage/v1/bucket/my.bucket-1`,
      ],
    ] as const;
    for (const [tool, args, name, value, actions, url] of cases) {
      expect(partsOf(tool, args), tool).toEqual(onProject(...actions));
      expect(readId(tool, args, name), tool).toBe(value);
      expect((await sent(tool, args)).url, tool).toBe(url);
    }
  });

  test('an email with dots, a plus tag and a subdomain is accepted ; a value without `@` is not', async () => {
    const email = 'first.last+tag@mail.example.co.uk';
    expect(partsOf('supabase__generate_link', { email, type: 'magiclink' })).toEqual(
      onProject(ACTION.authGenerateLink),
    );
    // The address is read whole, `@` and `+` included, and sent as read.
    expect(readId('supabase__generate_link', { email, type: 'magiclink' }, 'email')).toBe(email);
    expect(readId('supabase__generate_link', { email, type: 'magiclink' }, 'type')).toBe(
      'magiclink',
    );
    expect((await sent('supabase__generate_link', { email, type: 'magiclink' })).json).toEqual({
      email,
      type: 'magiclink',
    });
    for (const bad of ['bulk', 'a@', '@b.c', 'a@b@c.d', 'a@b..c', 'a@.b']) {
      expect(partsDeclined('supabase__generate_link', { email: bad, type: 'magiclink' })).toBe(
        'email: missing or malformed.',
      );
      await expectRefusedWithoutCall('supabase__generate_link', { email: bad, type: 'magiclink' });
    }
  });

  test('upload_object sends the media type the split reads, `application/octet-stream` when absent', async () => {
    const args = { bucket: 'b', path: 'p.txt', ...file };
    expect((await sent('supabase__upload_object', args)).headers['content-type']).toBe(
      'application/octet-stream',
    );
    for (const content_type of ['image/png', 'text/plain; charset=utf-8', 'image/svg+xml']) {
      const call = await sent('supabase__upload_object', { ...args, content_type });
      expect(call.headers['content-type']).toBe(content_type);
    }
  });
});

describe('supabase identifiers — query strings and SQL text built by the plugin', () => {
  test('list_users page and per_page : a value that is not a positive integer is refused by both', async () => {
    for (const page of [
      1.5,
      0,
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      1e21,
      '1',
      '1&per_page=1000',
      null,
    ]) {
      for (const key of ['page', 'per_page']) {
        const label = `${key} ${String(page)}`;
        expect(partsDeclined('supabase__list_users', { [key]: page }), label).toBe(
          `${key}: missing or malformed.`,
        );
        await expectRefusedWithoutCall('supabase__list_users', { [key]: page }, [project], label);
      }
    }
  });

  test('list_tables interpolates schema identifiers only', async () => {
    const call = await sent('supabase__list_tables', { schemas: ['public', 'app_v2', '_private'] });
    expect(sentQuery(call)).toContain("in ('public','app_v2','_private')");
    // Absent or empty : the `public` schema, as before.
    for (const args of [{}, { schemas: [] }]) {
      const fallback = await sent('supabase__list_tables', args);
      expect(sentQuery(fallback)).toContain("in ('public')");
    }
  });

  test('list_tables schemas that is not an array of strings is refused by both, never filtered', async () => {
    for (const schemas of ['public', { 0: 'public' }, [7], [null], ['public', ['app']]] as const) {
      const label = JSON.stringify(schemas);
      expect(partsDeclined('supabase__list_tables', { schemas }), label).toBe(
        'schemas: missing or malformed.',
      );
      await expectRefusedWithoutCall('supabase__list_tables', { schemas }, [project], label);
    }
  });
});

describe('supabase identifiers — the project ref is a host label', () => {
  test.each(['UPPERCASEREF', 'under_score', '-leading', 'trailing-', 'a.b', 'x'.repeat(64)])(
    'a mission resource whose ref is %s is never used, named or implied',
    async (ref) => {
      const odd: Resource = { ...project, ref };
      for (const args of [{}, { project_ref: ref }]) {
        expect(partsDeclined('supabase__get_project', args, [odd])).toBe(
          'project_ref: missing or malformed.',
        );
        await expectRefusedWithoutCall('supabase__get_project', args, [odd]);
        await expectRefusedWithoutCall('supabase__delete_user', { ...args, user_id: 'u1' }, [odd]);
      }
    },
  );

  test('discovery refuses a project ref the split would refuse', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${SUPABASE_API_BASE}/organizations`, body: [] },
      {
        method: 'GET',
        url: `${SUPABASE_API_BASE}/projects`,
        body: [
          { ref: REF, name: 'app' },
          { ref: 'evil.example/x', name: 'odd' },
        ],
      },
    ]);
    const { resources: _resources, ...account } = execCtx(fetch);
    await expect(supabasePlugin.discoverResources(account)).rejects.toThrow(/not a project ref/);
  });
});
