/**
 * Migration 0083 and the resources stored without a type (migration 0063: "NULL for a resource
 * discovery gave no level"). The placement reads the type discovery gave, nothing from the
 * plugin's 5.x `paths` (Lot 7, step 17b), so 0083 writes the type where it follows for certain,
 * and only there (Refacto, 2026-12-22):
 *
 *   - a plugin of one SDK 6 type: that type (Mux: environment);
 *   - GitHub, by its ref's exact form, which every tag's discovery wrote: `owner/repo` is a
 *     repository, `owner/repo:branch` a branch (a branch name may hold `/`);
 *   - anything else stays without a type, refused until its next discovery: a Vercel row (a
 *     project or an environment: 0083 does not suppose), a GitHub ref of another form;
 *   - Railway's `environment` field, read in 5.x from the metadata, is written into its fields
 *     where the metadata holds it, and only there.
 *
 * The dry run counts each, per plugin.
 */
import { describe, expect, it } from 'vitest';

import {
  labelOfResource,
  resourceFields,
  type SortingRule,
} from '../../../src/lib/labels/sorting.ts';
import { dryRun } from '../../../src/server/migration-dry-run/cli.ts';
import type { ReportLine } from '../../../src/server/migration-dry-run/report-lines.ts';
import { MIGRATION_REPORTS } from '../../../src/server/migration-dry-run/reports.ts';
import { loadMigrations } from '../../../src/server/store/migrate.ts';
import { StoreBefore0083 } from '../../support/store/migration-0083';

/** Each resource's type and fields after 0083, by ref. */
function after(s: StoreBefore0083): Record<string, { level: string | null; fields: unknown }> {
  s.migrate();
  return Object.fromEntries(
    s
      .all<{ ref: string; level: string | null; fields_json: string | null }>(
        'SELECT ref, level, fields_json FROM account_resources ORDER BY ref',
      )
      .map((r) => [
        r.ref,
        {
          level: r.level,
          fields: r.fields_json === null ? null : (JSON.parse(r.fields_json) as unknown),
        },
      ]),
  );
}

function reportOf(s: StoreBefore0083): readonly ReportLine[] {
  const outcome = dryRun(s.db, loadMigrations(), MIGRATION_REPORTS);
  expect(outcome.stopped).toEqual([]);
  return (outcome.sections.find((x) => x.label.startsWith('0083_'))?.before ?? []).filter((l) =>
    / resources (stored without a type|given their)/.test(l.label),
  );
}

describe('migration 0083: the resources stored without a type', () => {
  it('types a resource of a plugin of one type with that type', () => {
    const s = new StoreBefore0083().account('mx', 'mux').resource('env-1', 'mx', null);
    expect(after(s)['env-1']?.level).toBe('environment');
  });

  it('types a GitHub ref owner/repo as a repository', () => {
    const s = new StoreBefore0083().account('gh', 'github').resource('acme/app', 'gh', null);
    expect(after(s)['acme/app']?.level).toBe('repository');
  });

  it('types a GitHub ref owner/repo:branch as a branch, a branch name with a slash too', () => {
    const s = new StoreBefore0083()
      .account('gh', 'github')
      .resource('acme/app:main', 'gh', null)
      .resource('acme/app:feat/x', 'gh', null);
    const rows = after(s);
    expect(rows['acme/app:main']?.level).toBe('branch');
    expect(rows['acme/app:feat/x']?.level).toBe('branch');
  });

  it('leaves a GitHub ref of any other form without a type', () => {
    const s = new StoreBefore0083()
      .account('gh', 'github')
      .resource('acme', 'gh', null)
      .resource('acme/app/docs', 'gh', null)
      .resource('acme/app:', 'gh', null)
      .resource(':main', 'gh', null);
    expect(Object.values(after(s)).map((r) => r.level)).toEqual([null, null, null, null]);
  });

  it('leaves a Vercel resource without a type: a project or an environment, 0083 does not suppose', () => {
    const s = new StoreBefore0083()
      .account('vc', 'vercel')
      .resource('prj_web', 'vc', null)
      .resource('prj_web:production', 'vc', null);
    expect(after(s)).toMatchObject({
      prj_web: { level: null },
      'prj_web:production': { level: null },
    });
  });

  it('keeps the type a resource has', () => {
    const s = new StoreBefore0083()
      .account('gh', 'github')
      .resource('acme/app:main', 'gh', 'branch');
    expect(after(s)['acme/app:main']?.level).toBe('branch');
  });

  it("writes Railway's environment field from the metadata that holds it, and only there", () => {
    const s = new StoreBefore0083()
      .account('rw', 'railway')
      .resource('p1:e1', 'rw', 'environment', { environment: 'production' })
      .resource('p1:e2', 'rw', 'environment', { environment: 3 })
      .resource('p1:e3', 'rw', 'environment', {})
      .resource('p1', 'rw', 'project', { environment: 'production' });
    const rows = after(s);
    expect(rows['p1:e1']?.fields).toEqual({ environment: 'production' });
    expect(rows['p1:e2']?.fields).toBeNull();
    expect(rows['p1:e3']?.fields).toBeNull();
    expect(rows.p1?.fields).toBeNull();
  });

  it('sorts by a 5.x rule environment = production as before, the field now free text (R1)', () => {
    const s = new StoreBefore0083()
      .account('rw', 'railway')
      .label('l-prod', 'rw', 'protected', 'environment')
      .label('l-eu', 'rw', 'eu', 'environment')
      .resource('p1:e1', 'rw', 'environment', { environment: 'production' })
      .resource('p1:e2', 'rw', 'environment', { environment: 'staging' })
      .resource('p1:e3', 'rw', 'environment', { environment: 'prod-eu' });
    const rule = (id: string, position: number, label: string, glob: string) => {
      s.run(
        `INSERT INTO label_rules (id, account_id, position, label_id, operator, created_at)
         VALUES (?, 'rw', ?, ?, 'and', '2026-12-01T08:00:00.000Z')`,
        id,
        position,
        label,
      );
      s.run(
        `INSERT INTO label_rule_conditions (rule_id, position, field, glob, negated)
         VALUES (?, 1, 'environment', ?, 0)`,
        id,
        glob,
      );
    };
    rule('r1', 1, 'l-prod', 'production');
    // A value the 5.x editor's closed list (production, staging) never offered.
    rule('r2', 2, 'l-eu', 'prod-eu');
    const rows = after(s);
    const rules: SortingRule[] = s
      .all<{ id: string; label_id: string; glob: string }>(
        `SELECT r.id, r.label_id, c.glob FROM label_rules r
         JOIN label_rule_conditions c ON c.rule_id = r.id ORDER BY r.position`,
      )
      .map((r) => ({
        labelId: r.label_id,
        operator: 'and',
        conditions: [{ field: 'environment', glob: r.glob, negated: false }],
      }));
    const labelOf = (ref: string) => {
      const fields = (rows[ref]?.fields ?? {}) as Record<string, string>;
      return labelOfResource(
        rules,
        resourceFields({ ref, displayName: ref }, (field) => fields[field] ?? null),
      );
    };
    expect([labelOf('p1:e1'), labelOf('p1:e2'), labelOf('p1:e3')]).toEqual([
      'l-prod',
      null,
      'l-eu',
    ]);
  });

  it('keeps the environment field discovery already gave', () => {
    const s = new StoreBefore0083()
      .account('rw', 'railway')
      .resource('p1:e1', 'rw', 'environment', { environment: 'production' });
    s.run(`UPDATE account_resources SET fields_json = '{"environment":"prod-eu"}'`);
    expect(after(s)['p1:e1']?.fields).toEqual({ environment: 'prod-eu' });
  });

  it('counts, per plugin, the resources typed, those left without a type and the fields written', () => {
    const s = new StoreBefore0083()
      .account('gh', 'github')
      .resource('acme/app', 'gh', null)
      .resource('acme/app:main', 'gh', null)
      .resource('acme', 'gh', null)
      .account('vc', 'vercel')
      .resource('prj_web', 'vc', null)
      .account('rw', 'railway')
      .resource('p1:e1', 'rw', 'environment', { environment: 'production' });
    expect(reportOf(s).map((l) => [l.label, l.value])).toEqual([
      ['github resources stored without a type, typed by 0083', 2],
      [
        'github resources stored without a type 0083 cannot tell, left without one: refused until their next discovery',
        1,
      ],
      [
        'vercel resources stored without a type 0083 cannot tell, left without one: refused until their next discovery',
        1,
      ],
      ['railway resources given their environment field from their metadata', 1],
    ]);
  });
});
