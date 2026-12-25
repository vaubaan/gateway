/**
 * Migration 0083 — the rights of the SDK 6 plugins (lot 7 step 9; docs/handbook/
 * plugin-sdk-6-porting.md, "The migration", "Stored types", "Qualified rights"). An old id moves
 * to its new action or drops; merging keeps the strictest and never widens; a right outside its
 * label's level, held through unlabelled, or qualified on a narrower label drops; a qualifier
 * becomes a label with its rule; a 5.x level moves to its SDK 6 type. It stops on what it cannot
 * place. Gmail's fold and the zones: `rights-to-sdk6-fold-migration.test.ts`,
 * `rights-to-sdk6-zones-migration.test.ts`.
 */
import resendPlugin from '@vaubaan/plugin-resend';
import { describe, expect, it } from 'vitest';

import { resourcesByLabel } from '../../../src/server/accounts/label-placement.ts';
import { MATCHED_NO_CALL_5X } from '../../../src/server/migration-0083/sql-pieces.ts';
import { dryRun } from '../../../src/server/migration-dry-run/cli.ts';
import { MIGRATION_REPORTS } from '../../../src/server/migration-dry-run/reports.ts';
import { loadMigrations } from '../../../src/server/store/migrate.ts';
import { createAccountSortingReads } from '../../../src/server/store/repositories/account-sorting.ts';
import type { AccountResourceRecord } from '../../../src/server/store/types.ts';
import { StoreBefore0083 } from '../../support/store/migration-0083';

const DAY = 86_400;

describe('migration 0083: the rights of the SDK 6 plugins', () => {
  describe('ids', () => {
    it('moves a merged id to its action, the strictest, and drops a tombe id', () => {
      const s = new StoreBefore0083()
        .account('gh', 'github')
        .root('gh-root', 'gh')
        .label('gh-main', 'gh', 'main', 'branch')
        .right('gh-main', 'github.feature-branch-write', 'auto', 20, DAY)
        .right('gh-main', 'github.merge-protected', 'approval', 5, DAY)
        .right('gh-main', 'github.uncategorized-write')
        .right('gh-main', 'github.read-code', 'auto', 100, DAY);
      // 0083's rights alone: 0085 adds the protected write to a label that may hold main.
      s.migrateThrough(83);
      expect(s.rightsOf('gh-main')).toEqual([
        { risk: 'github.branch-write', gate: 'approval', quota: 5, period: DAY },
        { risk: 'github.read-code', gate: 'auto', quota: 100, period: DAY },
      ]);
    });

    // P934: github.feature-branch-write alone keeps branch-write on a label that cannot hold a
    // protected branch ("github branch-write"); this label has no rule, so what it holds is not known.
    it('gives no right when the label held only some of the old ids that merge and has no rule (never widens)', () => {
      const s = new StoreBefore0083()
        .account('gh', 'github')
        .root('gh-root', 'gh')
        .label('gh-main', 'gh', 'main', 'branch')
        .right('gh-main', 'github.feature-branch-write');
      s.migrate();
      expect(s.rightsOf('gh-main')).toEqual([]);
    });

    it('renames a 5.x id to its SDK 6 id (supabase.functions.deploy)', () => {
      const s = new StoreBefore0083()
        .account('sb', 'supabase')
        .root('sb-root', 'sb')
        .label('sb-p', 'sb', 'prod', 'project')
        .right('sb-p', 'supabase.functions.deploy', 'approval', 3, DAY);
      s.migrate();
      expect(s.rightsOf('sb-p')).toEqual([
        { risk: 'supabase.functions-deploy', gate: 'approval', quota: 3, period: DAY },
      ]);
    });

    it('drops a right outside its label level and one held on Unsorted', () => {
      const s = new StoreBefore0083()
        .account('gh', 'github')
        .root('gh-root', 'gh')
        .label('gh-main', 'gh', 'main', 'branch')
        .label('gh-u', 'gh', '*unsorted:branch', 'branch', 'unsorted')
        .right('gh-main', 'github.issue-write') // a repository action on a branch label
        .right('gh-root', 'github.read-code') // a branch action on root
        .right('gh-root', 'github.issue-write')
        .right('gh-u', 'github.read-code');
      s.migrate();
      expect(s.rightsOf('gh-main')).toEqual([]);
      expect(s.rightsOf('gh-root').map((r) => r.risk)).toEqual(['github.issue-write']);
      expect(s.rightsOf('gh-u')).toEqual([]);
    });

    it('keeps a right of a plugin of one type on its user label and on root (the engine reads both)', () => {
      const s = new StoreBefore0083()
        .account('vb', 'vaubaan')
        .root('vb-root', 'vb')
        .label('vb-l', 'vb', 'ops', 'account')
        .right('vb-l', 'vaubaan.mission-issue', 'approval', 2, DAY)
        .right('vb-root', 'vaubaan.read-missions');
      s.migrate();
      expect(s.rightsOf('vb-l').map((r) => r.risk)).toEqual(['vaubaan.mission-issue']);
      expect(s.rightsOf('vb-root').map((r) => r.risk)).toEqual(['vaubaan.read-missions']);
    });
  });

  // P934 (Renaud, 2026-12-23): github.feature-branch-write and github.merge-protected merge into
  // github.branch-write. 5.x told them apart by the branch name alone (risk-catalog.yaml at
  // 093ec8128: merge-protected matched main, master, prod, production, release-*); the
  // supervisor's condition adds release/* and a branch GitHub protects. A label holding
  // feature-branch-write keeps branch-write, its values unchanged, unless one of its rules may
  // take such a branch and it lacked merge-protected: it would gain a write there.
  describe('github branch-write', () => {
    type Condition = readonly [field: string, glob: string, negated?: 1];
    function branchLabel(
      rules: readonly (readonly [operator: 'and' | 'or', conditions: readonly Condition[]])[],
      listed: readonly (readonly [name: string, protection: 'protected' | 'unprotected'])[] = [],
    ): StoreBefore0083 {
      const s = new StoreBefore0083()
        .account('gh', 'github')
        .root('gh-root', 'gh')
        .label('gh-l', 'gh', 'l', 'branch');
      // Branches the account lists with their protection at GitHub (SDK 6 discovery's field).
      for (const [name, protection] of listed) {
        s.run(
          `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at, level, fields_json)
           VALUES (?, 'gh', ?, ?, '2026-12-01T08:00:00.000Z', 'branch', ?)`,
          `gh-${name}`,
          `acme/web:${name}`,
          name,
          JSON.stringify({ protection }),
        );
      }
      rules.forEach(([operator, conditions], i) => {
        s.run(
          `INSERT INTO label_rules (id, account_id, position, label_id, operator, created_at)
           VALUES (?, 'gh', ?, 'gh-l', ?, '2026-12-01T08:00:00.000Z')`,
          `r${i}`,
          i + 1,
          operator,
        );
        conditions.forEach(([field, glob, negated], j) =>
          s.run(
            `INSERT INTO label_rule_conditions (rule_id, position, field, glob, negated) VALUES (?, ?, ?, ?, ?)`,
            `r${i}`,
            j + 1,
            field,
            glob,
            negated ?? 0,
          ),
        );
      });
      return s;
    }
    const WORK = [
      [
        'or',
        [
          ['name', 'feat/*'],
          ['name', 'feature-*'],
          ['name', 'fix/*'],
        ],
      ],
    ] as const;

    it.each([
      { what: 'the Work rules (feat/*, feature-*, fix/*)', rules: WORK },
      { what: 'one condition of several globs', rules: [['or', [['name', 'feat/*, Fix/*']]]] },
      { what: 'a branch placed by hand', rules: [['or', [['name', 'feat/checkout']]]] },
      {
        what: 'an and rule with one name condition ruling them out',
        rules: [
          [
            'and',
            [
              ['name', 'chore/*'],
              ['protection', 'unprotected'],
            ],
          ],
        ],
      },
      {
        what: 'a glob near a protected name',
        rules: [['or', [['name', 'mains, release, prod-*']]]],
      },
      {
        what: 'a listed branch GitHub protects ruled out by an unprotected condition',
        rules: [
          [
            'and',
            [
              ['name', 'feat/*'],
              ['protection', 'unprotected'],
            ],
          ],
        ],
        listed: [['feat/locked', 'protected']],
      },
      {
        what: 'a branch GitHub protects listed outside its rules',
        rules: WORK,
        listed: [
          ['main', 'protected'],
          ['feat/open', 'unprotected'],
        ],
      },
    ] as const)(
      'keeps branch-write, its values unchanged, on a label holding only feature-branch-write with $what',
      ({ rules, ...rest }) => {
        const s = branchLabel(rules, 'listed' in rest ? rest.listed : []).right(
          'gh-l',
          'github.feature-branch-write',
          'auto',
          500,
          DAY,
        );
        s.migrate();
        expect(s.rightsOf('gh-l')).toEqual([
          { risk: 'github.branch-write', gate: 'auto', quota: 500, period: DAY },
        ]);
      },
    );

    it.each([
      { what: 'main', rules: [...WORK, ['or', [['name', 'main']]]] },
      { what: 'release-*', rules: [['or', [['name', 'release-*']]]] },
      { what: 'a release branch by hand', rules: [['or', [['name', 'release-1.4']]]] },
      { what: 'every branch', rules: [['or', [['name', '*']]]] },
      { what: 'a glob that may meet release-*', rules: [['or', [['name', 'rel*']]]] },
      { what: 'master in capitals', rules: [['or', [['name', 'feat/*, MASTER']]]] },
      { what: 'a glob that may meet prod', rules: [['or', [['name', 'p*d']]]] },
      { what: 'a negated name', rules: [['or', [['name', 'feat/*', 1]]]] },
      { what: 'the protection at GitHub', rules: [['or', [['protection', 'protected']]]] },
      { what: 'the identifier', rules: [['or', [['identifier', 'acme/web:feat/*']]]] },
      { what: 'a character read as a wildcard', rules: [['or', [['name', 'feat/[ab]']]]] },
      { what: 'release/*', rules: [['or', [['name', 'release/*']]]] },
      { what: 'release/1.4 by hand', rules: [['or', [['name', 'release/1.4']]]] },
      { what: 'a glob that may meet release/*', rules: [['or', [['name', 'rel*/1.4']]]] },
      {
        what: 'a listed branch GitHub protects',
        rules: WORK,
        listed: [['feat/locked', 'protected']],
      },
      {
        what: 'a protection condition other than unprotected (negated)',
        rules: [
          [
            'and',
            [
              ['name', 'feat/*'],
              ['protection', 'unprotected', 1],
            ],
          ],
        ],
      },
      {
        what: 'an and rule ruling nothing out by name',
        rules: [
          [
            'and',
            [
              ['name', 'feat/*', 1],
              ['protection', 'unprotected'],
            ],
          ],
        ],
      },
    ] as const)(
      'gives no branch-write to a label holding only feature-branch-write whose rules may take $what',
      ({ rules, ...rest }) => {
        const s = branchLabel(rules, 'listed' in rest ? rest.listed : []).right(
          'gh-l',
          'github.feature-branch-write',
          'auto',
          500,
          DAY,
        );
        s.migrate();
        expect(s.rightsOf('gh-l')).toEqual([]);
      },
    );

    it.each([
      { what: 'the Work rules', rules: WORK },
      { what: 'main', rules: [['or', [['name', 'main']]]] },
    ] as const)(
      'gives branch-write, the strictest, to a label holding both ids, with $what',
      ({ rules }) => {
        const s = branchLabel(rules)
          .right('gh-l', 'github.feature-branch-write', 'auto', 500, DAY)
          .right('gh-l', 'github.merge-protected', 'approval', 50, 7 * DAY);
        s.migrateThrough(83);
        expect(s.rightsOf('gh-l')).toEqual([
          { risk: 'github.branch-write', gate: 'approval', quota: 50, period: 7 * DAY },
        ]);
      },
    );

    it.each([
      { what: 'the Work rules', rules: WORK },
      { what: 'main', rules: [['or', [['name', 'main']]]] },
    ] as const)(
      'gives no branch-write to a label holding only merge-protected, with $what (never widens)',
      ({ rules }) => {
        const s = branchLabel(rules).right('gh-l', 'github.merge-protected', 'auto', 50, DAY);
        s.migrate();
        expect(s.rightsOf('gh-l')).toEqual([]);
      },
    );
  });

  // Every action of the frozen inputs reached by two old ids or more (github's branch-write
  // apart, P934): resend's segment actions, each a kept id and a renamed one, and the send-from
  // of resend and brevo, which takes the most permissive (`most_permissive`).
  describe('merged ids', () => {
    const SEGMENT_MERGES = [
      { action: 'resend.segment-write', renamed: 'resend.audience-write' },
      { action: 'resend.read-segments', renamed: 'resend.read-audiences' },
    ] as const;

    function resendSegment(): StoreBefore0083 {
      return new StoreBefore0083()
        .account('rs', 'resend')
        .root('rs-root', 'rs')
        .label('rs-news', 'rs', 'news', 'segment');
    }

    it.each(SEGMENT_MERGES)(
      'keeps $action, the strictest, on a label holding it and $renamed',
      ({ action, renamed }) => {
        const s = resendSegment()
          .right('rs-news', renamed, 'approval', 20, DAY)
          .right('rs-news', action, 'auto', 5, 7 * DAY);
        s.migrate();
        expect(s.rightsOf('rs-news')).toEqual([
          { risk: action, gate: 'approval', quota: 5, period: 7 * DAY },
        ]);
      },
    );

    // Was "gives no $action to a label holding only $renamed, nor to one holding only $action
    // (never widens)": the renamed id matched no call in 5.x (`MATCHED_NO_CALL_5X`), so the kept
    // id alone keeps the action (Refacto, 2026-12-23); the renamed id alone still gives nothing.
    it.each(SEGMENT_MERGES)(
      'keeps $action, its values unchanged, on a label holding only $action',
      ({ action }) => {
        const s = resendSegment().right('rs-news', action, 'approval', 5, 7 * DAY);
        s.migrate();
        expect(s.rightsOf('rs-news')).toEqual([
          { risk: action, gate: 'approval', quota: 5, period: 7 * DAY },
        ]);
      },
    );

    it.each(SEGMENT_MERGES)(
      'gives no $action to a label holding only $renamed (never widens)',
      ({ renamed }) => {
        const s = resendSegment().right('rs-news', renamed);
        s.migrate();
        expect(s.rightsOf('rs-news')).toEqual([]);
      },
    );

    // The condition of the rule: each SDK 6 tool reaching a merged action needed, at 093ec8128,
    // only the kept id (5.x `classify.ts` slices, resolved by `risk-catalog.yaml`, one risk per
    // slice: `plugins/resend/tests/unit/risk-catalog.test.ts`). `list_contacts` reaches
    // read-segments only with a segment, whose slice `segment[S].member[*].R` 5.x decided by
    // read-segments; without one it is read-contacts in both.
    const NEEDED_IN_5X: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
      'resend.segment-write': { delete_segment: ['resend.segment-write'] },
      'resend.read-segments': {
        get_segment: ['resend.read-segments'],
        list_contacts: ['resend.read-segments'],
      },
    };

    it.each(SEGMENT_MERGES)(
      'reaches $action only by tools that needed $action alone in 5.x',
      ({ action, renamed }) => {
        expect(MATCHED_NO_CALL_5X.resend).toContain(renamed);
        const tools = Object.entries(resendPlugin.toolActions)
          .filter(([, actions]) => actions.includes(action))
          .map(([tool]) => tool.slice(tool.lastIndexOf('__') + 2))
          .sort();
        const needed = NEEDED_IN_5X[action] ?? {};
        expect(tools).toEqual(Object.keys(needed).sort());
        for (const ids of Object.values(needed)) expect(ids).toEqual([action]);
      },
    );

    const SEND_IDS = [
      'send-email-internal',
      'send-email-allowlist',
      'send-email-external-unbounded',
    ];

    it.each(['resend', 'brevo'])(
      "gives %s's send-from the most permissive of the three send ids held",
      (service) => {
        const s = new StoreBefore0083()
          .account('a', service)
          .root('a-root', 'a')
          .label('a-d', 'a', 'news', 'domain')
          .right('a-d', `${service}.send-email-internal`, 'auto', 5, 7 * DAY)
          .right('a-d', `${service}.send-email-allowlist`, 'approval', 50, DAY)
          .right('a-d', `${service}.send-email-external-unbounded`, 'approval', 2, DAY);
        s.migrate();
        expect(s.rightsOf('a-d')).toEqual([
          { risk: `${service}.send-from`, gate: 'auto', quota: 50, period: DAY },
        ]);
      },
    );

    it.each(SEND_IDS.flatMap((id) => ['resend', 'brevo'].map((service) => ({ service, id }))))(
      "keeps $service's send-from on a label holding only $service.$id (most permissive)",
      ({ service, id }) => {
        const s = new StoreBefore0083()
          .account('a', service)
          .root('a-root', 'a')
          .label('a-d', 'a', 'news', 'domain')
          .right('a-d', `${service}.${id}`, 'approval', 3, DAY);
        s.migrate();
        expect(s.rightsOf('a-d')).toEqual([
          { risk: `${service}.send-from`, gate: 'approval', quota: 3, period: DAY },
        ]);
      },
    );

    // Every plain rename of the frozen inputs (one old id, one new id, no kept id beside it).
    it.each([
      ...[
        'auth.generate-link',
        'auth.read-users',
        'auth.user-credential-write',
        'auth.user-write-one',
        'functions.body-write',
        'functions.deploy',
        'functions.read',
        'storage.bulk-object-write',
        'storage.object-read',
        'storage.object-write-one',
        'storage.signed-url-read',
      ].map((id) => ({
        service: 'supabase',
        type: 'project',
        old: `supabase.${id}`,
        renamed: `supabase.${id.replace('.', '-')}`,
      })),
      {
        service: 'outlook',
        type: 'mailbox',
        old: 'outlook.read-from-zone-unknown',
        renamed: 'outlook.read-any-sender',
      },
    ])('keeps a plain rename, $old to $renamed', ({ service, type, old, renamed }) => {
      const s = new StoreBefore0083()
        .account('a', service)
        .root('a-root', 'a')
        .label('a-l', 'a', 'l', type)
        .right('a-l', old, 'approval', 3, DAY);
      s.migrate();
      expect(s.rightsOf('a-l')).toEqual([
        { risk: renamed, gate: 'approval', quota: 3, period: DAY },
      ]);
    });
  });

  describe('qualified rights', () => {
    it('moves a right qualified on root to the label of its qualifier, with its rule, picked by the missions picking root', () => {
      const s = new StoreBefore0083()
        .account('vc', 'vercel')
        .root('vc-root', 'vc')
        .label('vc-web', 'vc', 'web', 'project')
        .right('vc-root', 'vercel[prod].deploy', 'approval', 2, DAY)
        .right('vc-root', 'vercel[preview].deploy', 'auto', 50, DAY)
        .mission('m', 'vc')
        .pick('m', 'vc', 'vc-root');
      s.migrate();
      const prod = s.labelNamed('vc', 'production');
      const preview = s.labelNamed('vc', 'preview');
      expect(prod?.level).toBe('environment');
      expect(s.rulesOf(prod?.id ?? '')).toEqual([{ field: 'name', glob: 'production' }]);
      expect(s.rightsOf(prod?.id ?? '')).toEqual([
        { risk: 'vercel.deploy', gate: 'approval', quota: 2, period: DAY },
      ]);
      expect(s.rightsOf(preview?.id ?? '')).toEqual([
        { risk: 'vercel.deploy', gate: 'auto', quota: 50, period: DAY },
      ]);
      expect(s.rightsOf('vc-root')).toEqual([]);
      expect(s.picksOf('m', 'vc')).toEqual([prod?.id, preview?.id, 'vc-root'].sort());
      expect(s.labelNamed('vc', 'development')).toBeUndefined();
    });

    it('drops a right qualified on a narrower label, and one whose qualifier has no entry', () => {
      const s = new StoreBefore0083()
        .account('vc', 'vercel')
        .root('vc-root', 'vc')
        .label('vc-web', 'vc', 'web', 'project')
        .right('vc-web', 'vercel[prod].deploy')
        .right('vc-root', 'vercel[staging].deploy');
      s.migrate();
      expect(s.rightsOf('vc-web')).toEqual([]);
      expect(s.rightsOf('vc-root')).toEqual([]);
      expect(s.labelNamed('vc', 'production')).toBeUndefined();
    });

    it('drops a right held through unlabelled', () => {
      const s = new StoreBefore0083()
        .account('st', 'stripe')
        .root('st-root', 'st')
        .right('st-root', 'stripe[unlabelled].refund-create');
      s.migrate();
      expect(s.rightsOf('st-root')).toEqual([]);
    });
  });

  describe('stored types', () => {
    it("moves brevo's and resend's domain to sending-domain, labels, Unsorted and resources", () => {
      const s = new StoreBefore0083()
        .account('bv', 'brevo')
        .root('bv-root', 'bv')
        .label('bv-d', 'bv', 'news', 'domain')
        .label('bv-u', 'bv', '*unsorted:domain', 'domain', 'unsorted')
        .resource('bv-r', 'bv', 'domain')
        .right('bv-d', 'brevo.send-batch')
        .account('rs', 'resend')
        .root('rs-root', 'rs')
        .label('rs-d', 'rs', 'tx', 'domain')
        .resource('rs-r', 'rs', 'domain');
      s.migrate();
      expect(s.labelNamed('bv', 'news')?.level).toBe('sending-domain');
      expect(s.labelNamed('bv', '*unsorted:sending-domain')?.id).toBe('bv-u');
      expect(s.labelNamed('rs', 'tx')?.level).toBe('sending-domain');
      expect(
        s.all<{ level: string }>(
          "SELECT level FROM account_resources WHERE id IN ('bv-r', 'rs-r')",
        ),
      ).toEqual([{ level: 'sending-domain' }, { level: 'sending-domain' }]);
      expect(s.rightsOf('bv-d').map((r) => r.risk)).toEqual(['brevo.send-batch']);
    });

    it("keeps the stored type of a plugin of one type (axonaut's account becomes company-file, never root)", () => {
      const s = new StoreBefore0083()
        .account('ax', 'axonaut')
        .root('ax-root', 'ax')
        .label('ax-l', 'ax', 'books', 'account')
        .right('ax-l', 'axonaut.invoice-create');
      s.migrate();
      expect(s.labelNamed('ax', 'books')?.level).toBe('company-file');
    });
  });

  describe('service labels', () => {
    it('writes stripe mode and supabase type as rule fields, and drops account_labels', () => {
      const s = new StoreBefore0083()
        .account('st', 'stripe')
        .root('st-root', 'st')
        .resource('st-live', 'st', 'mode')
        .resource('st-test', 'st', 'mode')
        .accountLabel('st-l', 'st', 'mode', 'live', 'service')
        .accountLabel('st-t', 'st', 'mode', 'test', 'service')
        .item('st-l', 'st-live')
        .item('st-t', 'st-test')
        .account('sb', 'supabase')
        .root('sb-root', 'sb')
        .resource('sb-main', 'sb', 'project')
        .resource('sb-pr', 'sb', 'project')
        .accountLabel('sb-p', 'sb', 'project', 'preview', 'service')
        .item('sb-p', 'sb-pr');
      s.migrate();
      const fields = Object.fromEntries(
        s
          .all<{ id: string; fields_json: string | null }>(
            'SELECT id, fields_json FROM account_resources',
          )
          .map((r) => [r.id, r.fields_json === null ? null : JSON.parse(r.fields_json)]),
      );
      expect(fields).toEqual({
        'st-live': { mode: 'live' },
        'st-test': { mode: 'test' },
        'sb-main': { type: 'main' },
        'sb-pr': { type: 'preview' },
      });
      expect(s.all('SELECT * FROM account_labels')).toEqual([]);
    });
  });

  it("places supabase's projects where 5.x placed them: the default `main` is what 5.x read (ruleFields type, otherwise main)", () => {
    // supabase at v2.0.0-alpha.54 (5.x): `type` read from the service label
    // `preview`, otherwise `main`; its preset `previews-apart` wrote these two rules.
    const s = new StoreBefore0083()
      .account('sb', 'supabase')
      .root('sb-root', 'sb')
      .label('sb-preview', 'sb', 'preview', 'project')
      .label('sb-main', 'sb', 'main', 'project')
      .label('sb-u', 'sb', '*unsorted:project', 'project', 'unsorted')
      .resource('sb-prod', 'sb', 'project')
      .resource('sb-pr-12', 'sb', 'project')
      .accountLabel('sb-p', 'sb', 'project', 'preview', 'service')
      .item('sb-p', 'sb-pr-12');
    const rule = (id: string, position: number, label: string, glob: string) => {
      s.run(
        `INSERT INTO label_rules (id, account_id, position, label_id, operator, created_at)
         VALUES (?, 'sb', ?, ?, 'or', '2026-12-01T08:00:00.000Z')`,
        id,
        position,
        label,
      );
      s.run(
        `INSERT INTO label_rule_conditions (rule_id, position, field, glob) VALUES (?, 1, 'type', ?)`,
        id,
        glob,
      );
    };
    rule('r1', 1, 'sb-preview', 'preview');
    rule('r2', 2, 'sb-main', 'main');
    s.migrate();
    const sorting = createAccountSortingReads(s.db).sortingOf('sb');
    const discovered = s
      .all<{ id: string; fields_json: string | null }>(
        "SELECT id, fields_json FROM account_resources WHERE account_id = 'sb'",
      )
      .map(
        (r) =>
          ({
            id: r.id,
            accountId: 'sb',
            ref: r.id,
            displayName: r.id,
            level: 'project',
            labels: [],
            serviceLabel: null,
            metadata: null,
            ownerMetadata: null,
            staleSince: null,
            fields:
              r.fields_json === null ? null : (JSON.parse(r.fields_json) as Record<string, string>),
          }) as unknown as AccountResourceRecord,
      );
    const placed: Record<string, string> = {};
    for (const [label, resources] of resourcesByLabel(
      sorting,
      discovered,
      () => false,
      undefined,
    )) {
      for (const r of resources) placed[r.id] = label;
    }
    expect(placed).toEqual({ 'sb-prod': 'sb-main', 'sb-pr-12': 'sb-preview' });
  });

  describe('stops', () => {
    const stops = (s: StoreBefore0083, constraint: string) =>
      expect(() => s.migrate()).toThrow(new RegExp(constraint));

    it('on an id no table and no action knows', () => {
      const s = new StoreBefore0083()
        .account('gh', 'github')
        .root('gh-root', 'gh')
        .right('gh-root', 'github.made-up');
      stops(s, 'no_unknown_id');
    });

    it('on a stored type no table and no type knows', () => {
      const s = new StoreBefore0083()
        .account('gh', 'github')
        .root('gh-root', 'gh')
        .resource('gh-r', 'gh', 'repo-folder');
      stops(s, 'no_unknown_stored_type');
    });

    it('on a user label at the root type of a plugin of several types, Gmail apart', () => {
      const s = new StoreBefore0083()
        .account('gh', 'github')
        .root('gh-root', 'gh')
        .label('gh-repo', 'gh', 'repos', 'repository');
      stops(s, 'no_user_label_at_root_type');
    });

    it('on a label name the account already has, counted in the dry run per account, never named', () => {
      const build = () =>
        new StoreBefore0083()
          .account('vc', 'vercel')
          .root('vc-root', 'vc')
          .label('vc-prod', 'vc', 'production', 'project')
          .right('vc-root', 'vercel[prod].deploy');
      expect(dryRun(build().db, loadMigrations(), MIGRATION_REPORTS).stopped).toEqual([
        '0083_rights_to_sdk6: account vc: the environment label the migration writes for a qualifier is taken by label vc-prod: at the type project; rename that label before the update',
      ]);
      stops(build(), 'no_label_name_taken');
    });
  });
});
