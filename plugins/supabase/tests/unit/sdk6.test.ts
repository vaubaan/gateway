/**
 * The `supabase` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the account as the root, its projects and preview branches under it, the use cases replayed
 * on the demo data under the default limits, the porting table, and the splits a review asks
 * for (risk model §7).
 */
import { describe, expect, it } from 'vitest';

import { parseSlice, ROOT_UNKNOWN, type Resource } from '@vaubaan/plugin-sdk';

import {
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertNamesStayInMission,
  assertPartsCoverage,
  assertUseCases,
  demoResources,
  executeContextOf,
  mockFetch,
} from '@vaubaan/plugin-sdk/testing';

import supabaseDemo from '../../src/demo.ts';
import supabasePlugin, {
  ACTION,
  partsOfSupabase,
  supabaseExamples,
  TOOL,
} from '../../src/index.ts';
import { actionsOfSlice } from '../../src/parts.ts';
import { PINNED_PARTS } from './pinned-parts.ts';

const resources = demoResources(supabasePlugin, supabaseDemo);
const parts = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfSupabase(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts;
};

describe('supabase in SDK 6', () => {
  it('gives every resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(supabasePlugin, supabaseDemo)).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(supabasePlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(supabasePlugin)).not.toThrow();
    expect(() => assertNamesStayInMission(supabasePlugin)).not.toThrow();
  });

  // Option A (lot 7, step 17b): each sample's exact parts, pinned once from the 5.x
  // classifier and read against actions.yaml; the regression test of parts().
  it('gives every sample exactly its pinned parts, and declines those it declines', () => {
    expect(Object.keys(PINNED_PARTS).sort()).toEqual(Object.keys(supabaseExamples).sort());
    for (const [tool, samples] of Object.entries(supabaseExamples)) {
      const pinned = PINNED_PARTS[tool] ?? [];
      expect(samples.length, tool).toBe(pinned.length);
      samples.forEach((sample, i) => {
        const outcome = partsOfSupabase(tool, sample.args, sample.resources ?? []);
        const expected = pinned[i];
        if (sample.expectDenied || expected === null) {
          expect(sample.expectDenied === true && expected === null, `${tool}[${i}]`).toBe(true);
          expect(outcome, `${tool}[${i}]`).toHaveProperty('declined');
          return;
        }
        if ('declined' in outcome) throw new Error(`${tool}[${i}]: ${outcome.declined}`);
        expect(
          outcome.parts.map((part) => [part.type, part.resource, part.action]),
          `${tool}[${i}]`,
        ).toEqual(expected);
      });
    }
  });

  it('replays its use cases on its demo data, under its default limits', () => {
    const volumes = assertUseCases(supabasePlugin, supabaseDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day times the row's headroom, rounded up.
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it("lists the mission's projects on the account, and every other call on its project", () => {
    expect(parts(TOOL.listProjects, {})).toEqual([
      { type: 'account', resource: 'account', action: ACTION.listProjects },
    ]);
    expect(parts(TOOL.getAnonKey, { project_ref: 'lumenprodqwertyuiopas' })).toEqual([
      { type: 'project', resource: 'lumenprodqwertyuiopas', action: ACTION.readData },
    ]);
  });

  it('never takes the root for a project', () => {
    const outcome = partsOfSupabase(TOOL.getProject, { project_ref: 'account' }, resources);
    expect('declined' in outcome).toBe(true);
  });

  it('declines list_projects when discovery listed no root', () => {
    const projects = resources.filter((r) => r.type !== 'account');
    expect(partsOfSupabase(TOOL.listProjects, {}, projects)).toEqual({
      declined: ROOT_UNKNOWN,
    });
  });

  // From classify.test.ts:296 (5.x): a statement the reader does not recognise can do anything,
  // so the call needs every write action of a migration on its project, on apply_migration and
  // on write_sql alike; never fewer, never a decline that lets a narrower right pass.
  const EVERY_WRITE = new Set([
    ACTION.migrationWrite,
    ACTION.bulkRowWrite,
    ACTION.policyWrite,
    ACTION.dbRoleWrite,
    ACTION.extensionWrite,
  ]);
  const PROJECT = 'lumenprodqwertyuiopas';
  it.each<[string, string]>([
    ['dynamic SQL in a DO block', "DO $$ BEGIN EXECUTE 'DEL' || 'ETE FROM auth.users'; END $$;"],
    [
      'a function body',
      "create function f() returns void language sql as 'delete from auth.users';",
    ],
    [
      'a dollar-quoted function body',
      'create or replace function f() returns trigger language plpgsql as $fn$ begin return new; end $fn$;',
    ],
    [
      'a data-modifying CTE',
      'with gone as (delete from auth.users returning *) select count(*) from gone;',
    ],
    [
      'a bare select calling a function',
      "select cron.schedule('x', '* * * * *', 'delete from public.t');",
    ],
    [
      'a DML nested inside an insert',
      'insert into public.t with gone as (delete from public.u returning *) select * from gone;',
    ],
    ['create table as', 'create table copy as select * from auth.users;'],
    ['DML on a managed schema', "update auth.users set email = 'a@b.c';"],
    ['a quoted managed schema', 'delete from "auth"."users";'],
    ['truncate reaching a managed schema', 'truncate public.t, storage.objects;'],
    ['DDL on a managed schema', 'alter table auth.users add column backdoor text;'],
    ['a view', 'create view public.v as select * from auth.users;'],
    ['a trigger', 'create trigger tg after insert on t for each row execute function f();'],
    ['a rule', 'create rule r as on delete to t do instead nothing;'],
    ['copy from program', "copy t from program 'curl evil';"],
    ['a session setting', 'set search_path = auth; delete from users;'],
    ['a prepared statement', 'prepare p as delete from t; execute p;'],
    ['an ownership change', 'alter table t owner to anon;'],
    ['an escape string', "comment on table t is E'a\\'; drop table x; --';"],
    ['a backslash in a plain string', "comment on table t is 'a\\'; delete from t; --';"],
    ['a unicode-escaped identifier', 'delete from U&"\\0061uth".users;'],
    ['an unterminated string', "comment on table t is 'oops;"],
    ['an unterminated comment', 'create table t (id int); /* drop table x;'],
    ['an unknown command', 'vacuum full;'],
    ['a merge', 'merge into t using s on t.id = s.id when matched then delete;'],
    ['a partition of another table', 'create table p partition of auth.audit default;'],
    ['a table created inside a managed schema', 'create table auth.shadow (id int);'],
    ['schema elements', 'create schema app create table t (id int) grant all on t to anon;'],
    ['a default with a sub-select', 'alter table t add column c int default (select 1);'],
    ['a trigger switch', 'alter table t disable trigger all;'],
    ['a no-break space between keywords', 'delete\u00a0from auth.users;'],
    ['a positional parameter', 'delete from t where id = $1;'],
    ['drop schema', 'drop schema app cascade;'],
    ['a NUL byte', 'create table t (id int);\u0000delete from t;'],
  ])(
    'a statement it does not recognise needs every write action on its project: %s',
    (_label, query) => {
      for (const tool of [TOOL.applyMigration, TOOL.writeSql]) {
        const args =
          tool === TOOL.applyMigration
            ? { project_ref: PROJECT, name: 'm', query }
            : { project_ref: PROJECT, query };
        const split = parts(tool, args);
        expect(new Set(split.map((p) => p.action)), tool).toEqual(EVERY_WRITE);
        expect(new Set(split.map((p) => `${p.type} ${p.resource}`)), tool).toEqual(
          new Set([`project ${PROJECT}`]),
        );
      }
    },
  );

  // From classify.test.ts:71 (5.x): list_projects takes no argument; a project_ref is not read.
  it('declines list_projects when it names a project: the listing takes no argument', () => {
    const outcome = partsOfSupabase(TOOL.listProjects, { project_ref: PROJECT }, resources);
    if (!('declined' in outcome)) throw new Error('split');
    expect(outcome.declined).toMatch(/^project_ref: not an argument of 'supabase__list_projects'/);
  });

  /** The actions of a SQL call on PROJECT, as a set. */
  const actionsOf = (tool: string, query: string) => {
    const args =
      tool === TOOL.applyMigration
        ? { project_ref: PROJECT, name: 'm', query }
        : { project_ref: PROJECT, query };
    return new Set(parts(tool, args).map((p) => p.action));
  };

  // From classify.test.ts:350 (5.x): the reader judges every statement, not the first.
  it.each<[string, string]>([
    ['after a recognised one, in a DO block', 'create table t (id int); do $$ begin null; end $$;'],
    ['after a recognised one, an unknown command', 'create table t (id int); vacuum full;'],
    ['before a recognised one', 'vacuum full; create table t (id int);'],
  ])(
    'one statement it does not recognise, %s, is enough to need every write action',
    (_label, query) => {
      for (const tool of [TOOL.applyMigration, TOOL.writeSql]) {
        expect(actionsOf(tool, query), tool).toEqual(EVERY_WRITE);
      }
    },
  );

  // From classify.test.ts:354 (5.x).
  it('needs the migration write alone for SQL made of comments only', () => {
    for (const query of ['-- nothing yet\n', '-- nothing yet', '-- nothing yet\r']) {
      for (const tool of [TOOL.applyMigration, TOOL.writeSql]) {
        expect(actionsOf(tool, query), `${tool} ${JSON.stringify(query)}`).toEqual(
          new Set([ACTION.migrationWrite]),
        );
      }
    }
  });

  // From classify.test.ts:380 (5.x): a carriage return ends a line comment, not a block
  // comment nor a string; the row write that follows is seen.
  it('sees the row write after a carriage return inside a block comment or a string', () => {
    for (const query of [
      '/* --\r */ delete from public.t;',
      "comment on table t is '--\r'; delete from public.t;",
    ]) {
      expect(actionsOf(TOOL.applyMigration, query), query).toEqual(
        new Set([ACTION.migrationWrite, ACTION.bulkRowWrite]),
      );
    }
    expect(actionsOf(TOOL.writeSql, '/* --\r */ delete from public.t;')).toEqual(
      new Set([ACTION.bulkRowWrite]),
    );
  });

  // From classify.test.ts:387 (5.x): `ALTER COLUMN … TYPE … [USING expr]` rewrites every row.
  it.each<[string, string]>([
    ['type … using a constant', "alter table public.users alter column email type text using 'x';"],
    ['type … using an expression', 'alter table t alter column n type int using n::int / 0;'],
    ['a plain type change', 'alter table t alter column n type bigint;'],
    ['set data type', 'alter table t alter n set data type text;'],
    ['among other actions', 'alter table t add column a int, alter column n type text using null;'],
    ['a quoted column', 'alter table t alter column "type" type text;'],
  ])(
    'a column type change needs the bulk row write beside the migration write: %s',
    (_l, query) => {
      for (const tool of [TOOL.applyMigration, TOOL.writeSql]) {
        expect(actionsOf(tool, query), tool).toEqual(
          new Set([ACTION.migrationWrite, ACTION.bulkRowWrite]),
        );
      }
    },
  );

  /** The account's root, then two of its projects, each as `[ref, name]`. */
  const account = (...projects: [string, string][]): Resource[] => [
    resources.find((r) => r.type === 'account')!,
    ...projects.map(([ref, displayName]) => ({
      service: 'supabase',
      type: 'project',
      ref,
      displayName,
    })),
  ];
  const REF_A = 'aaaaaaaaaaaaaaaaaaaa';
  const REF_B = 'bbbbbbbbbbbbbbbbbbbb';

  // From classify.test.ts:835 (5.x).
  it('splits a call on the project whose ref it names, not on one whose name spells that ref', () => {
    // The impostor, listed first, is named after the other project's ref.
    const outcome = partsOfSupabase(
      TOOL.getProject,
      { project_ref: REF_A },
      account([REF_B, REF_A], [REF_A, 'app']),
    );
    expect(outcome).toEqual({
      parts: [{ type: 'project', resource: REF_A, action: ACTION.readData }],
    });
  });

  const REF_C = 'cccccccccccccccccccc';
  const onA = { parts: [{ type: 'project', resource: REF_A, action: ACTION.readData }] };
  /** The account's fields, with the refs of its projects the mission reaches (P923). */
  const reaching = (...refs: string[]) => ({ fields: {}, reached: refs });
  const refusal = async (name: string, mission: Resource[]) => {
    const fetch = mockFetch([]);
    const ctx = executeContextOf(supabasePlugin, {
      credential: { kind: 'api-key', fields: { access_token: 'sbp_access' }, metadata: {} },
      fetch,
      resources: mission,
    });
    const result = await supabasePlugin.execute(ctx, TOOL.getProject, { project_ref: name });
    expect(fetch.calls).toHaveLength(0);
    expect(result.isError).toBe(true);
    return (result.content[0] as { text: string }).text;
  };

  // P923 (threat model A51): a name resolves among the projects the mission reaches alone.
  it("splits a name the mission's project bears on it, whatever the account holds outside under that name", () => {
    for (const outside of [
      [],
      [[REF_B, 'shop']],
      [
        [REF_B, 'shop'],
        [REF_C, 'shop'],
      ],
    ] as [string, string][][]) {
      const known = account([REF_A, 'shop'], ...outside);
      expect(
        partsOfSupabase(TOOL.getProject, { project_ref: 'shop' }, known, reaching(REF_A)),
        `${outside.length} outside`,
      ).toEqual(onA);
    }
  });

  // Y (merge conversation, 2026-12-25): a name no mission project bears is declined as a value
  // no project bears, unless exactly one project outside bears it; then the call splits onto that
  // project, which the gateway refuses word for word alike, its request naming it to the person.
  it('declines a name no mission project bears as a value no project bears, or splits onto the one project outside that bears it', () => {
    const blog = (known: Resource[]) =>
      partsOfSupabase(TOOL.getProject, { project_ref: 'blog' }, known, reaching(REF_A));
    const unknown = {
      declined: `'blog' is not a known project`,
      unknown: { type: 'project', ref: 'blog' },
    };
    expect(blog(account([REF_A, 'app']))).toEqual(unknown);
    expect(blog(account([REF_A, 'app'], [REF_B, 'blog'], [REF_C, 'blog']))).toEqual(unknown);
    expect(blog(account([REF_A, 'app'], [REF_B, 'blog']))).toEqual({
      parts: [{ type: 'project', resource: REF_B, action: ACTION.readData }],
    });
  });

  it('declines a value that is no ref but could be a name as a value no project bears, and a value that is neither as malformed', () => {
    const named = (value: string, known: Resource[] = account([REF_A, 'app'])) =>
      partsOfSupabase(TOOL.getProject, { project_ref: value }, known, reaching(REF_A));
    expect(named('My Blog')).toEqual({
      declined: `'My Blog' is not a known project`,
      unknown: { type: 'project', ref: 'My Blog' },
    });
    expect(named('My Blog', account([REF_A, 'app'], [REF_B, 'My Blog']))).toEqual({
      parts: [{ type: 'project', resource: REF_B, action: ACTION.readData }],
    });
    expect(named('x\ny')).toEqual({ declined: 'project_ref: missing or malformed.' });
  });

  it('declines a name two mission projects share naming their refs alone, in parts and in execute', async () => {
    const known = account([REF_A, 'shop'], [REF_B, 'shop'], [REF_C, 'shop']);
    const shared = partsOfSupabase(
      TOOL.getProject,
      { project_ref: 'shop' },
      known,
      reaching(REF_A, REF_B),
    );
    const text = `project_ref: 'shop' is the name of several projects of this mission (${REF_A}, ${REF_B}); name one with project_ref by its ref.`;
    expect(shared).toEqual({ declined: text });
    // execute is given the mission's projects: the same refusal, nothing sent.
    expect(await refusal('shop', account([REF_A, 'shop'], [REF_B, 'shop']))).toBe(text);
    expect(
      partsOfSupabase(TOOL.getProject, { project_ref: REF_A }, known, reaching(REF_A, REF_B)),
    ).toEqual(onA);
  });

  it('declines in execute a name no mission project bears with the words of parts', async () => {
    const text = await refusal('blog', account([REF_A, 'shop']));
    expect(text).toBe(`'blog' is not a known project`);
  });
});

/**
 * The source of a copy is read (risk model §2.1, decided 2026-12-23): `reset_branch` rebuilds the
 * branch from its parent project's migrations and seed, so it reads the parent's schema,
 * `read-data` on the parent discovery recorded (`metadata.parent_project_ref`).
 */
describe('supabase in SDK 6: a reset reads its parent project', () => {
  const STAGING = 'lumenstagingasdfghjkl';
  const PREVIEW = 'lumenpreviewzxcvbnmqw';
  const branch = resources.find((r) => r.ref === PREVIEW)!;
  const withParent = (parent: unknown): Resource[] =>
    resources.map((r) =>
      r.ref === PREVIEW ? { ...r, metadata: { ...r.metadata, parent_project_ref: parent } } : r,
    );

  it('resets the branch and reads the parent project, read-data, never left to Supabase', () => {
    expect(partsOfSupabase(TOOL.resetBranch, { project_ref: PREVIEW }, resources)).toEqual({
      parts: [
        { type: 'project', resource: PREVIEW, action: ACTION.branchReset },
        { type: 'project', resource: STAGING, action: ACTION.readData },
      ],
    });
    expect(supabasePlugin.toolActions?.[TOOL.resetBranch]).toContain(ACTION.readData);
    // A delete copies nothing: its one part stays on the branch.
    expect(partsOfSupabase(TOOL.deleteBranch, { project_ref: PREVIEW }, resources)).toEqual({
      parts: [{ type: 'project', resource: PREVIEW, action: ACTION.branchDelete }],
    });
  });

  it('declines a parent no project of the account carries as an unknown project', () => {
    const ghost = 'ghostparentrefabcdefg';
    expect(partsOfSupabase(TOOL.resetBranch, { project_ref: PREVIEW }, withParent(ghost))).toEqual({
      declined: `'${ghost}' is not a known project`,
      unknown: { type: 'project', ref: ghost },
    });
  });

  it('declines a branch with no parent recorded as an unknown project, naming no other resource', () => {
    const { parent_project_ref: _gone, ...metadata } = branch.metadata ?? {};
    const orphan = resources.map((r) => (r.ref === PREVIEW ? { ...r, metadata } : r));
    for (const list of [orphan, withParent(42), withParent(PREVIEW)]) {
      expect(partsOfSupabase(TOOL.resetBranch, { project_ref: PREVIEW }, list)).toEqual({
        declined: `'${PREVIEW}' is not a known project`,
        unknown: { type: 'project', ref: PREVIEW },
      });
    }
  });

  // Line 278 of the inventory (Lot 7, 2026-12-23): a tool that acts on a preview branch, named
  // a project of the mission that is not one, answers as for a ref no project bears; telling
  // them apart would say whether a ref exists (P852).
  it.each([TOOL.getBranch, TOOL.deleteBranch, TOOL.resetBranch])(
    '%s declines a project that is no preview branch word for word as an unknown ref',
    (tool) => {
      const ghost = 'ghostprojectrefabcdef';
      const project = partsOfSupabase(tool, { project_ref: STAGING }, resources);
      const unknown = partsOfSupabase(tool, { project_ref: ghost }, resources);
      expect(project).toEqual({
        declined: `'${STAGING}' is not a known project`,
        unknown: { type: 'project', ref: STAGING },
      });
      expect(unknown).toEqual({
        declined: `'${ghost}' is not a known project`,
        unknown: { type: 'project', ref: ghost },
      });
    },
  );

  // SDK `unknownResource`: `value` is the agent's value as given. A project named by its name
  // is declined with that name, never with the ref it resolves to, in `parts` and in `execute`
  // alike: the "reach this resource" the refusal raises cites the name, not a ref the agent
  // never gave (a project's ref outside the mission among them).
  it.each([TOOL.getBranch, TOOL.deleteBranch, TOOL.resetBranch])(
    '%s declines a project named by its name with the name as given, never its ref',
    async (tool) => {
      const shop: Resource[] = [
        resources.find((r) => r.type === 'account')!,
        { service: 'supabase', type: 'project', ref: 'abcdefghijklmnopqrst', displayName: 'shop' },
      ];
      const staging = resources.find((r) => r.ref === STAGING)!.displayName;
      for (const [name, list, ref] of [
        ['shop', shop, 'abcdefghijklmnopqrst'],
        [staging, resources, STAGING],
      ] as const) {
        const outcome = partsOfSupabase(tool, { project_ref: name }, list);
        expect(outcome).toEqual({
          declined: `'${name}' is not a known project`,
          unknown: { type: 'project', ref: name },
        });
        expect(JSON.stringify(outcome)).not.toContain(ref);
        const fetch = mockFetch([]);
        const ctx = executeContextOf(supabasePlugin, {
          credential: { kind: 'api-key', fields: { access_token: 'sbp_access' }, metadata: {} },
          fetch,
          resources: list,
        });
        const result = await supabasePlugin.execute(ctx, tool, { project_ref: name });
        expect(fetch.calls).toHaveLength(0);
        expect(result.isError).toBe(true);
        expect((result.content[0] as { text: string }).text).toBe(
          `'${name}' is not a known project`,
        );
      }
    },
  );
});

// From risk-catalog.test.ts (5.x) "cardinality mutual exclusion": a one-item write is never the
// bulk action, nor the reverse; a marker no action names gives none (the call is declined).
describe('supabase in SDK 6: the cardinality markers', () => {
  const of = (text: string) => actionsOfSlice(parseSlice(text));
  it('gives the one-item write and the bulk write apart, and nothing for a marker no action names', () => {
    expect(of('supabase.project[p].schema[any].table[any].row[bulk].W')).toEqual([
      ACTION.bulkRowWrite,
    ]);
    expect(of('supabase.project[p].schema[any].table[any].row[one].W')).toBeNull();
    expect(of('supabase.project[p].user[one].W')).toEqual([ACTION.authUserWriteOne]);
    expect(of('supabase.project[p].user[bulk].W')).toBeNull();
    expect(of('supabase.project[p].bucket[b].object[one].W')).toEqual([
      ACTION.storageObjectWriteOne,
    ]);
    expect(of('supabase.project[p].bucket[b].object[bulk].W')).toEqual([
      ACTION.storageBulkObjectWrite,
    ]);
  });
});
