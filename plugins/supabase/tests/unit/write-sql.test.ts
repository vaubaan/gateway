/**
 * `supabase__write_sql` : free-form SQL that writes, without a migration (intent "Write rows of a
 * mission's project in SQL, without a migration" ; ADR free-sql-writes-read-by-the-migration-reader).
 *
 * One `describe` per acceptance criterion : no migration row, `execute_sql` stays read-only, the
 * SQL is read by the migration reader and fails closed, a mission without the bulk row write is
 * refused before any request.
 */
import { describe, expect, test } from 'vitest';

import {
  serviceLabelOnPath,
  type ApiKeySecret,
  type ExecuteContext,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  envResolverFor,
  evaluateCall,
  executeContextOf,
  mockFetch,
} from '@vaubaan/plugin-sdk/testing';

import {
  ACTION,
  partsOfSupabase,
  SUPABASE_API_BASE,
  supabaseCatalog,
  supabasePlugin,
} from '../../src/index.ts';
import { classifySupabase } from '../../src/classify.ts';
import { sentQuery } from './support.ts';

const REF = 'tlqgxnezmthbpzhdwxgi';
const project: Resource = {
  service: 'supabase',
  ref: REF,
  type: 'project',
  parent: 'account',
  displayName: 'Acme / app-staging',
};
const resources = [project];

const secret: ApiKeySecret = {
  kind: 'api-key',
  fields: { access_token: 'sbp_access' },
  metadata: { account: 'acme' },
};
const execCtx = (fetch: typeof globalThis.fetch): ExecuteContext =>
  executeContextOf(supabasePlugin, { credential: secret, fetch, resources });

const UPDATE = "update orders set status = 'refunded' where id = 42;";
const ALL_FIVE = [
  ACTION.bulkRowWrite,
  ACTION.migrationWrite,
  ACTION.policyWrite,
  ACTION.dbRoleWrite,
  ACTION.extensionWrite,
];

/** The SDK 6 actions of a `write_sql` call, as a set. */
function actionsOf(query: string): Set<string> {
  const outcome = partsOfSupabase('supabase__write_sql', { project_ref: REF, query }, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return new Set(outcome.parts.map((p) => p.action));
}

describe('write_sql records no migration', () => {
  test('an UPDATE goes to the writable query endpoint, never to the migrations endpoint', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        url: `${SUPABASE_API_BASE}/projects/${REF}/database/query`,
        respond: () => [],
      },
    ]);
    const result = await supabasePlugin.execute(execCtx(fetch), 'supabase__write_sql', {
      project_ref: REF,
      query: UPDATE,
    });
    expect(result.isError).not.toBe(true);
    expect(fetch.calls).toHaveLength(1);
    expect(String(fetch.calls[0]!.url)).toBe(`${SUPABASE_API_BASE}/projects/${REF}/database/query`);
    expect(fetch.calls[0]!.json).toEqual({ query: UPDATE });
    expect(fetch.calls.some((c) => String(c.url).includes('/database/migrations'))).toBe(false);
  });
});

describe('execute_sql keeps its read-only guarantee', () => {
  test('a write sent to execute_sql still goes to the read-only endpoint, classified as a read', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        url: `${SUPABASE_API_BASE}/projects/${REF}/database/query/read-only`,
        respond: () => [],
      },
    ]);
    await supabasePlugin.execute(execCtx(fetch), 'supabase__execute_sql', {
      project_ref: REF,
      query: UPDATE,
    });
    expect(fetch.calls).toHaveLength(1);
    expect(String(fetch.calls[0]!.url)).toMatch(/\/database\/query\/read-only$/);
    expect(sentQuery(fetch.calls[0]!)).toBe(UPDATE);

    const read = classifySupabase(
      'supabase__execute_sql',
      { project_ref: REF, query: UPDATE },
      resources,
    );
    if ('denied' in read) throw new Error(read.denied);
    expect(read.slices.every((s) => s.action === 'R')).toBe(true);
  });
});

describe('write_sql is read by the migration reader and fails closed', () => {
  test.each([
    ['an UPDATE', UPDATE],
    ['an INSERT', 'insert into orders (id) values (1);'],
    ['a DELETE', 'delete from orders where id = 1;'],
    ['a TRUNCATE', 'truncate orders;'],
    ['row writes in a transaction', 'begin; delete from orders where id = 1; commit;'],
  ])('%s needs the bulk row write alone', (_label, query) => {
    expect(actionsOf(query)).toEqual(new Set([ACTION.bulkRowWrite]));
  });

  test('a schema statement beside a row write needs the migration write too', () => {
    expect(actionsOf('create table notes(id int); insert into notes values (1);')).toEqual(
      new Set([ACTION.migrationWrite, ACTION.bulkRowWrite]),
    );
  });

  test.each([
    ['a policy', 'create policy p on orders using (true);', ACTION.policyWrite],
    ['a grant', 'grant select on orders to anon;', ACTION.dbRoleWrite],
    ['an extension', 'create extension if not exists vector;', ACTION.extensionWrite],
  ])('%s needs its own action, as in a migration', (_label, query, action) => {
    expect(actionsOf(query)).toEqual(new Set([ACTION.migrationWrite, action]));
  });

  test.each([
    ['a DO block', "do $$ begin execute 'delete from orders'; end $$;"],
    ['a CTE', 'with d as (delete from orders returning id) select * from d;'],
    ['a bare SELECT', 'select pg_terminate_backend(1);'],
    ['a write to a managed schema', 'delete from auth.users;'],
    ['an unknown command', 'vacuum orders;'],
  ])('SQL the reader cannot vouch for needs every write action at once : %s', (_label, query) => {
    expect(actionsOf(query)).toEqual(new Set(ALL_FIVE));
  });

  test('a query that is not a non-empty string is declined', () => {
    for (const query of ['', '   ', ['delete from orders;'], 7]) {
      const outcome = partsOfSupabase(
        'supabase__write_sql',
        { project_ref: REF, query },
        resources,
      );
      expect('declined' in outcome).toBe(true);
    }
  });
});

describe('a mission without the bulk row write is refused before any request', () => {
  const decide = (query: string, accepted: readonly string[]) => {
    const outcome = supabasePlugin.classify(
      'supabase__write_sql',
      { project_ref: REF, query },
      resources,
    );
    if ('denied' in outcome) throw new Error(outcome.denied);
    return evaluateCall({
      executed_slices: outcome.slices,
      accepted_risks: new Set(accepted),
      catalog: supabaseCatalog.indexed,
      envResolver: envResolverFor(resources, serviceLabelOnPath(supabasePlugin.paths)),
    });
  };

  test('an UPDATE is denied for the missing bulk row write, and allowed once it is held', () => {
    const denied = decide(UPDATE, ['supabase.read-data', 'supabase.migration-write']);
    expect(denied.outcome).toBe('denied');
    if (denied.outcome === 'denied') {
      expect(denied.missing_risks).toEqual(['supabase.bulk-row-write']);
    }
    expect(decide(UPDATE, ['supabase.bulk-row-write']).outcome).toBe('allowed');
  });

  test('a declined call sends no request', async () => {
    const fetch = mockFetch([]);
    const result = await supabasePlugin.execute(execCtx(fetch), 'supabase__write_sql', {
      project_ref: REF,
    });
    expect(result.isError).toBe(true);
    expect(fetch.calls).toHaveLength(0);
  });
});
