/**
 * The whole decision, not the classifier alone : real catalog, real
 * classifier, and the engine's `evaluateCall` with the resolver the gateway
 * builds (`envResolverFor(mission resources, serviceLabelOnPath(plugin.paths))` — the exact
 * composition of `evaluateCallForMission` in `@vaubaan/gateway-core`).
 *
 * No Supabase risk is qualified (risk model §4.4) : a project's staging or prod
 * is its owner's label, and `preview`, the one service label, qualifies nothing
 * either. What tells a production project from a staging one is the mission : it
 * holds labels, each with its own accepted risks and trust levels (§4.7). A
 * holding is modelled here as the accepted-risk list a call on one of its
 * projects is decided against.
 *
 * Pins what the per-slice tests cannot see :
 *   - a call touches the unqualified risks on any project, labelled or not, and
 *     is refused naming the missing ones ;
 *   - what holdings written from macro-actions at trust levels allow and refuse,
 *     call by call — none needs the fallback to do what its macro-actions say.
 */
import { describe, expect, test } from 'vitest';

import {
  serviceLabelOnPath,
  type ServicePlugin,
  type Resource,
  type RiskId,
} from '@vaubaan/plugin-sdk';
import { envResolverFor, evaluateCall, policyFromMacroActions } from '@vaubaan/plugin-sdk/testing';

import { supabaseCatalog, supabasePlugin } from '../../src/index.ts';

const { catalog, indexed } = supabaseCatalog;
/** Through the contract type : Supabase reads no label on the path. */
const plugin: ServicePlugin = supabasePlugin;

const STAGING = 'stagingprojectrefxxx';
const PROD = 'prodprojectrefxxxxxx';
const PREVIEW = 'previewprojectrefxxx';
const UNLABELLED = 'unlabelledprojectref';

const project = (ref: string, env?: string): Resource => ({
  service: 'supabase',
  ref,
  displayName: ref,
  ...(env === undefined ? {} : { env }),
});

/** `env` is the service label discovery gives a preview branch, never the owner's. */
const mission: readonly Resource[] = [
  project(STAGING),
  project(PROD),
  project(PREVIEW, 'preview'),
  project(UNLABELLED),
];

const FALLBACK = catalog.risks.find((r) => r.fallback)!.id;

/** Every id of the catalog, the fallback included. */
const EVERYTHING: readonly RiskId[] = catalog.risks.map((r) => r.id);

function decide(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  accepted: readonly RiskId[],
) {
  const outcome = plugin.classify(tool, args, mission);
  if ('denied' in outcome) throw new Error(`${tool} denied by the classifier: ${outcome.denied}`);
  return evaluateCall({
    executed_slices: outcome.slices,
    accepted_risks: new Set(accepted),
    catalog: indexed,
    envResolver: envResolverFor(mission, serviceLabelOnPath(plugin.paths)),
  });
}

const ids = (lines: readonly { risk_id: RiskId }[]): RiskId[] => lines.map((l) => l.risk_id);
const without = (list: readonly RiskId[], ...out: RiskId[]): RiskId[] =>
  list.filter((id) => !out.includes(id));
const IDENTITY_READS: RiskId[] = ['supabase.auth.read-users', 'supabase.read-managed-schemas'];

/**
 * The holdings the decisions below are made for, written as the creation form
 * writes them : one accepted-risk list per label a mission holds.
 */
const HOLDINGS = {
  /** Reads at Careful, identities and secrets unticked : the same on every label. */
  analyst: without(ids(policyFromMacroActions(plugin, { query: 'careful' })), ...IDENTITY_READS),
  /** Everything but administration on `staging`. */
  'developer:staging': ids(
    policyFromMacroActions(plugin, {
      query: 'autonomous',
      'change-data': 'autonomous',
      'change-schema': 'autonomous',
      'ship-functions': 'autonomous',
    }),
  ),
  /** The same mission's `prod` holding : reads only, identities and secrets unticked. */
  'developer:prod': without(
    ids(policyFromMacroActions(plugin, { query: 'autonomous' })),
    ...IDENTITY_READS,
  ),
  /** Schema changes, plus the backfills and grants a migration needs, ticked by hand. */
  'operator:staging': [
    'supabase.read-data',
    ...ids(policyFromMacroActions(plugin, { 'change-schema': 'trusting' })),
    'supabase.bulk-row-write',
    'supabase.db-role-write',
  ],
  /** On `prod`, schema changes alone, behind an approval at Trusting. */
  'operator:prod': [
    'supabase.read-data',
    ...ids(policyFromMacroActions(plugin, { 'change-schema': 'trusting' })),
  ],
} as const satisfies Record<string, readonly RiskId[]>;
type HoldingName = keyof typeof HOLDINGS;

// ─── SQL samples ─────────────────────────────────────────────────────────────

const DDL = 'create table public.todo (id bigint primary key, title text);';
const RLS =
  'alter table public.todo enable row level security; create policy p on public.todo using (true);';
const BACKFILL =
  'alter table public.todo add column done boolean; update public.todo set done = false;';
const DROP_TABLE = 'drop table public.todo;';
const GRANT = 'grant select on public.todo to anon;';
const EXTENSION = 'create extension if not exists vector;';
const FUNCTION = 'create function public.f() returns int language sql as $$ select 1 $$;';
const DYNAMIC = "do $$ begin execute 'del' || 'ete from auth.users'; end $$;";

const migration = (ref: string, query: string) =>
  ['supabase__apply_migration', { project_ref: ref, name: 'm', query }] as const;

// ─────────────────────────────────────────────────────────────────────────────
// Labels qualify nothing — the same risks on every project
// ─────────────────────────────────────────────────────────────────────────────

describe('supabase — a project, labelled or not, touches the unqualified risks', () => {
  test('listing users touches read-data and auth.read-users, and is refused with read-data alone', () => {
    for (const ref of [STAGING, PROD, PREVIEW, UNLABELLED]) {
      const decision = decide('supabase__list_users', { project_ref: ref }, ['supabase.read-data']);
      expect(decision.outcome, ref).toBe('denied');
      if (decision.outcome !== 'denied') continue;
      expect(decision.missing_risks).toEqual(['supabase.auth.read-users']);
      expect(decision.covered_risks).toEqual(['supabase.read-data']);
    }
    expect(
      decide('supabase__list_users', { project_ref: UNLABELLED }, [
        'supabase.read-data',
        'supabase.auth.read-users',
      ]),
    ).toEqual({
      outcome: 'allowed',
      risks_touched: ['supabase.read-data', 'supabase.auth.read-users'],
    });
  });

  test('a preview branch carries its service label, which qualifies no risk', () => {
    expect(
      decide('supabase__list_users', { project_ref: PREVIEW }, [
        'supabase.read-data',
        'supabase.auth.read-users',
      ]).outcome,
    ).toBe('allowed');
  });

  test.each<[string, Record<string, unknown>]>([
    ['supabase__apply_migration', { name: 'm', query: DDL }],
    ['supabase__upload_object', { bucket: 'b', path: 'p.txt', content_base64: 'AA' }],
    ['supabase__create_bucket', { id: 'b', name: 'B' }],
    ['supabase__delete_bucket', { id: 'b' }],
    ['supabase__create_user', { email: 'a@b.c' }],
    ['supabase__generate_link', { email: 'a@b.c', type: 'magiclink' }],
    ['supabase__update_auth_config', { config: {} }],
    ['supabase__update_storage_config', { config: {} }],
    ['supabase__create_sso_provider', { type: 'saml' }],
    ['supabase__deploy_function', { slug: 'fn', entrypoint_path: 'index.ts', files: [] }],
    ['supabase__create_function_secrets', { secrets: [{ name: 'K', value: 'v' }] }],
  ])('a write on an unlabelled project runs once its risks are accepted : %s', (tool, args) => {
    const decision = decide(tool, { ...args, project_ref: UNLABELLED }, EVERYTHING);
    expect(decision.outcome).toBe('allowed');
    if (decision.outcome !== 'allowed') return;
    expect(decision.risks_touched).not.toContain(FALLBACK);
    for (const id of decision.risks_touched) expect(id).not.toMatch(/\[/);
    const refused = decide(tool, { ...args, project_ref: UNLABELLED }, ['supabase.read-data']);
    expect(refused.outcome).toBe('denied');
  });

  test.each<[string, Record<string, unknown>]>([
    ['supabase__get_project', {}],
    ['supabase__list_tables', {}],
    ['supabase__execute_sql', { query: 'select 1' }],
    ['supabase__list_buckets', {}],
    ['supabase__get_auth_config', {}],
  ])('account-wide reads stay allowed with read-data : %s', (tool, args) => {
    expect(decide(tool, { ...args, project_ref: UNLABELLED }, ['supabase.read-data'])).toEqual({
      outcome: 'allowed',
      risks_touched: ['supabase.read-data'],
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Bulk writes — touched, never hidden ; held or not per label
// ─────────────────────────────────────────────────────────────────────────────

describe('supabase — bulk writes inside a migration or a bucket delete', () => {
  test('a migration embedding DML is refused with migration-write alone', () => {
    const decision = decide(...migration(PROD, BACKFILL), ['supabase.migration-write']);
    expect(decision.outcome).toBe('denied');
    if (decision.outcome !== 'denied') return;
    expect(decision.missing_risks).toEqual(['supabase.bulk-row-write']);
    expect(decision.covered_risks).toEqual(['supabase.migration-write']);
  });

  test.each<[string, string]>([
    ['embedded DML', BACKFILL],
    ['a dropped table', DROP_TABLE],
    ['a function body the classifier cannot read', FUNCTION],
    ['dynamic SQL', DYNAMIC],
  ])('the prod holding of the operator refuses it : %s', (_label, query) => {
    const decision = decide(...migration(PROD, query), HOLDINGS['operator:prod']);
    expect(decision.outcome).toBe('denied');
    if (decision.outcome !== 'denied') return;
    expect(decision.missing_risks).toContain('supabase.bulk-row-write');
  });

  test('a bucket delete touches the bulk object cascade', () => {
    const decision = decide('supabase__delete_bucket', { project_ref: PROD, id: 'b' }, [
      'supabase.bucket-write',
    ]);
    expect(decision.outcome).toBe('denied');
    if (decision.outcome !== 'denied') return;
    expect(decision.missing_risks).toEqual(['supabase.storage.bulk-object-write']);
  });

  test('a plain DDL migration needs migration-write only', () => {
    expect(decide(...migration(PROD, DDL), ['supabase.migration-write'])).toEqual({
      outcome: 'allowed',
      risks_touched: ['supabase.migration-write'],
    });
  });

  test.each([STAGING, PREVIEW])(
    'the same DML migration is allowed on %s once both risks are accepted',
    (ref) => {
      expect(
        decide(...migration(ref, BACKFILL), ['supabase.migration-write', 'supabase.bulk-row-write'])
          .outcome,
      ).toBe('allowed');
    },
  );

  test('a migration the classifier cannot read needs every db write class', () => {
    const everyClass: RiskId[] = [
      'supabase.migration-write',
      'supabase.bulk-row-write',
      'supabase.policy-write',
      'supabase.db-role-write',
      'supabase.extension-write',
    ];
    expect(decide(...migration(STAGING, DYNAMIC), everyClass)).toEqual({
      outcome: 'allowed',
      risks_touched: everyClass,
    });
    for (const withheld of everyClass) {
      const decision = decide(
        ...migration(STAGING, DYNAMIC),
        everyClass.filter((id) => id !== withheld),
      );
      expect(decision.outcome, `without ${withheld}`).toBe('denied');
      if (decision.outcome === 'denied') expect(decision.missing_risks).toEqual([withheld]);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Holdings from macro-actions — what each allows and refuses
// ─────────────────────────────────────────────────────────────────────────────

type Expected = 'allowed' | 'denied';
type Row = readonly [label: string, tool: string, args: Record<string, unknown>, Expected];

const on = (ref: string, args: Record<string, unknown> = {}) => ({ project_ref: ref, ...args });
const sql = (ref: string, query: string) => on(ref, { name: 'm', query });

function expectRows(name: HoldingName, rows: readonly Row[]): void {
  const accepted = HOLDINGS[name];
  for (const [label, tool, args, expected] of rows) {
    const decision = decide(tool, args, accepted);
    expect(decision.outcome, `${name} — ${label}`).toBe(expected);
    if (decision.outcome === 'allowed') {
      expect(decision.risks_touched, `${name} — ${label}`).not.toContain(FALLBACK);
    }
  }
}

describe('supabase holdings from macro-actions — decisions call by call', () => {
  test('no holding carries the fallback or a qualified id', () => {
    for (const list of Object.values(HOLDINGS)) {
      for (const id of list) {
        expect(id).not.toContain('uncategorized');
        expect(id).not.toMatch(/\[/);
      }
    }
  });

  test('analyst : queries and listings on every project, no write, no user listing', () => {
    const rows: Row[] = [];
    for (const ref of [STAGING, PROD, PREVIEW, UNLABELLED]) {
      rows.push(
        ['get_project', 'supabase__get_project', on(ref), 'allowed'],
        ['list_tables', 'supabase__list_tables', on(ref), 'allowed'],
        ['list_migrations', 'supabase__list_migrations', on(ref), 'allowed'],
        ['execute_sql', 'supabase__execute_sql', on(ref, { query: 'select 1' }), 'allowed'],
        ['list_buckets', 'supabase__list_buckets', on(ref), 'allowed'],
        ['list_objects', 'supabase__list_objects', on(ref, { bucket: 'b' }), 'allowed'],
        ['list_users', 'supabase__list_users', on(ref), 'denied'],
        ['get_user', 'supabase__get_user', on(ref, { user_id: 'u1' }), 'denied'],
        // `query` holds signed URLs and function reads.
        [
          'signed url',
          'supabase__create_signed_url',
          on(ref, { bucket: 'b', path: 'p' }),
          'allowed',
        ],
        [
          'function body',
          'supabase__get_function_body',
          on(ref, { function_slug: 'fn' }),
          'allowed',
        ],
        ['migration', 'supabase__apply_migration', sql(ref, DDL), 'denied'],
        [
          'upload',
          'supabase__upload_object',
          on(ref, { bucket: 'b', path: 'p', content_base64: 'AA' }),
          'denied',
        ],
        ['create_user', 'supabase__create_user', on(ref, { email: 'a@b.c' }), 'denied'],
      );
    }
    expectRows('analyst', rows);
  });

  test('developer : development writes in its staging holding, reads only in its prod holding', () => {
    const s = STAGING;
    const writes: readonly (readonly [string, string, Record<string, unknown>])[] = [
      ['DDL migration', 'supabase__apply_migration', { name: 'm', query: DDL }],
      ['RLS migration', 'supabase__apply_migration', { name: 'm', query: RLS }],
      ['backfill migration', 'supabase__apply_migration', { name: 'm', query: BACKFILL }],
      ['drop table migration', 'supabase__apply_migration', { name: 'm', query: DROP_TABLE }],
      ['extension migration', 'supabase__apply_migration', { name: 'm', query: EXTENSION }],
      ['create_bucket', 'supabase__create_bucket', { id: 'b', name: 'B' }],
      ['update_bucket', 'supabase__update_bucket', { id: 'b' }],
      ['delete_bucket', 'supabase__delete_bucket', { id: 'b' }],
      [
        'upload_object',
        'supabase__upload_object',
        { bucket: 'b', path: 'dir/p.txt', content_base64: 'AA' },
      ],
      ['delete_object', 'supabase__delete_object', { bucket: 'b', path: 'dir/p.txt' }],
      ['create_user by email', 'supabase__create_user', { email: 'a@b.c' }],
      ['create_user by phone', 'supabase__create_user', { phone: '+33612345678' }],
      ['update_user', 'supabase__update_user', { user_id: 'u1' }],
      ['delete_user', 'supabase__delete_user', { user_id: 'u1' }],
      ['generate_link', 'supabase__generate_link', { email: 'a@b.c', type: 'magiclink' }],
      ['create_function', 'supabase__create_function', { slug: 'fn', body: 'x' }],
      ['update_function', 'supabase__update_function', { function_slug: 'fn' }],
      ['delete_function', 'supabase__delete_function', { function_slug: 'fn' }],
      [
        'deploy_function',
        'supabase__deploy_function',
        { slug: 'fn', entrypoint_path: 'i.ts', files: [{ name: 'i.ts', content: 'x' }] },
      ],
      [
        'create secrets',
        'supabase__create_function_secrets',
        { secrets: [{ name: 'K', value: 'v' }] },
      ],
      ['delete secrets', 'supabase__delete_function_secrets', { names: ['K'] }],
    ];
    const reads: readonly (readonly [string, string, Record<string, unknown>])[] = [
      ['get_project', 'supabase__get_project', {}],
      ['execute_sql', 'supabase__execute_sql', { query: 'select 1' }],
      ['list_objects', 'supabase__list_objects', { bucket: 'b' }],
      ['list_functions', 'supabase__list_functions', {}],
      ['get_function_body', 'supabase__get_function_body', { function_slug: 'fn' }],
      ['get_auth_config', 'supabase__get_auth_config', {}],
    ];
    expectRows('developer:staging', [
      ...writes.map(([l, t, a]): Row => [l, t, on(s, a), 'allowed']),
      ...reads.map(([l, t, a]): Row => [l, t, on(s, a), 'allowed']),
      ['list_users', 'supabase__list_users', on(s), 'allowed'],
      ['get_user', 'supabase__get_user', on(s, { user_id: 'u1' }), 'allowed'],
      // Database roles and project-level configuration are `administer`, not ticked.
      ['grant migration', 'supabase__apply_migration', sql(s, GRANT), 'denied'],
      // A new function may carry grants : it needs db-role-write too.
      ['function migration', 'supabase__apply_migration', sql(s, FUNCTION), 'denied'],
      ['auth config', 'supabase__update_auth_config', on(s, { config: {} }), 'denied'],
      ['storage config', 'supabase__update_storage_config', on(s, { config: {} }), 'denied'],
      ['sso', 'supabase__create_sso_provider', on(s, { type: 'saml' }), 'denied'],
      ['third-party auth', 'supabase__create_third_party_auth', on(s, { type: 'oidc' }), 'denied'],
    ]);
    expectRows('developer:prod', [
      ...writes.map(([l, t, a]): Row => [l, t, on(PROD, a), 'denied']),
      ...reads.map(([l, t, a]): Row => [l, t, on(PROD, a), 'allowed']),
      ['list_users', 'supabase__list_users', on(PROD), 'denied'],
    ]);
  });

  test('operator : any migration in its staging holding ; in prod, plain DDL, RLS and extensions only', () => {
    expectRows('operator:staging', [
      ...[DDL, RLS, BACKFILL, DROP_TABLE, GRANT, EXTENSION, FUNCTION, DYNAMIC].map((query): Row => [
        query,
        'supabase__apply_migration',
        sql(STAGING, query),
        'allowed',
      ]),
      ['list_migrations', 'supabase__list_migrations', on(STAGING), 'allowed'],
      ['execute_sql', 'supabase__execute_sql', on(STAGING, { query: 'select 1' }), 'allowed'],
      [
        'upload',
        'supabase__upload_object',
        on(STAGING, { bucket: 'b', path: 'p', content_base64: 'AA' }),
        'denied',
      ],
      ['create_user', 'supabase__create_user', on(STAGING, { email: 'a@b.c' }), 'denied'],
      ['list_users', 'supabase__list_users', on(STAGING), 'denied'],
    ]);
    expectRows('operator:prod', [
      ['DDL', 'supabase__apply_migration', sql(PROD, DDL), 'allowed'],
      ['RLS', 'supabase__apply_migration', sql(PROD, RLS), 'allowed'],
      ['extension', 'supabase__apply_migration', sql(PROD, EXTENSION), 'allowed'],
      ...[BACKFILL, DROP_TABLE, GRANT, FUNCTION, DYNAMIC].map((query): Row => [
        query,
        'supabase__apply_migration',
        sql(PROD, query),
        'denied',
      ]),
      ['list_tables', 'supabase__list_tables', on(PROD), 'allowed'],
    ]);
  });

  test('change-schema at Trusting gates what it allows behind an approval', () => {
    const lines = policyFromMacroActions(plugin, { 'change-schema': 'trusting' });
    for (const query of [DDL, RLS]) {
      const decision = decide(...migration(PROD, query), HOLDINGS['operator:prod']);
      expect(decision.outcome).toBe('allowed');
      if (decision.outcome !== 'allowed') continue;
      for (const id of decision.risks_touched) {
        expect(lines.find((e) => e.risk_id === id)?.gate, id).toBe('approval');
      }
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// execute_sql on the schemas Supabase manages — a read risk of its own
// ─────────────────────────────────────────────────────────────────────────────

describe('supabase — SQL reads of the managed schemas', () => {
  const sql = (ref: string, query: string) =>
    ['supabase__execute_sql', { project_ref: ref, query }] as const;
  const AUTH_USERS = 'select email, encrypted_password from auth.users';
  const VAULT = 'select * from vault.decrypted_secrets';
  const UNKNOWN_FUNCTION = 'select public.export_everything()';
  const APPLICATION = 'select id, title from public.todo';

  test('the analyst reads application tables, never auth, vault or an unread query', () => {
    const analyst = HOLDINGS.analyst;
    for (const ref of [STAGING, PROD, PREVIEW, UNLABELLED]) {
      expect(decide(...sql(ref, APPLICATION), analyst).outcome, ref).toBe('allowed');
    }
    for (const query of [AUTH_USERS, VAULT, UNKNOWN_FUNCTION]) {
      const decision = decide(...sql(STAGING, query), analyst);
      expect(decision.outcome, query).toBe('denied');
      if (decision.outcome !== 'denied') continue;
      expect(decision.missing_risks, query).toEqual(['supabase.read-managed-schemas']);
      expect(decision.covered_risks, query).toEqual(['supabase.read-data']);
    }
  });

  test('read-data alone never covers it, on any project', () => {
    for (const ref of [STAGING, PROD, PREVIEW, UNLABELLED]) {
      expect(decide(...sql(ref, AUTH_USERS), ['supabase.read-data']).outcome, ref).toBe('denied');
    }
  });

  test('accepted, it passes on any project, labelled or not', () => {
    const accepted: readonly RiskId[] = ['supabase.read-data', 'supabase.read-managed-schemas'];
    for (const ref of [STAGING, PROD, PREVIEW, UNLABELLED]) {
      expect(decide(...sql(ref, AUTH_USERS), accepted).outcome, ref).toBe('allowed');
    }
  });

  test('the developer reaches them in its staging holding only', () => {
    for (const query of [AUTH_USERS, UNKNOWN_FUNCTION]) {
      expect(decide(...sql(STAGING, query), HOLDINGS['developer:staging']).outcome, query).toBe(
        'allowed',
      );
      expect(decide(...sql(PROD, query), HOLDINGS['developer:prod']).outcome, query).toBe('denied');
    }
    expect(decide(...sql(PROD, APPLICATION), HOLDINGS['developer:prod']).outcome).toBe('allowed');
    expect(decide(...sql(STAGING, AUTH_USERS), HOLDINGS['operator:staging']).outcome).toBe(
      'denied',
    );
    expect(decide(...sql(PROD, APPLICATION), HOLDINGS['operator:prod']).outcome).toBe('allowed');
  });
});
