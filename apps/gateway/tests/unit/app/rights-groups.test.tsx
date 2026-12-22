/**
 * One component draws a label's rights on the account page (edit) and in the mission's
 * "Details" (read): rendered here from the same groups in both modes, the same rows, names,
 * summaries, permissions, behaviours and limits; the controls in edit mode only. A row changed
 * by hand reads "custom" with no preset lit. Rendered to static markup, no browser.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { RightsGroups } from '@/components/labels/rights-groups';
import type { RightsGroup } from '@/lib/labels/rights-groups';

const groups: RightsGroup[] = [
  {
    id: 'query',
    label: 'Query',
    description: 'Data, storage objects and users',
    level: 'trusting',
    free: 2,
    ask: 0,
    lines: [
      {
        riskId: 'sb.read-data',
        name: 'Read data and schema',
        gate: 'auto',
        quota: 2000,
        periodSeconds: 86_400,
      },
      {
        riskId: 'sb.read-users',
        name: 'List or read users',
        gate: 'auto',
        quota: 500,
        periodSeconds: 86_400,
      },
    ],
  },
  {
    id: 'schema',
    label: 'Change the schema',
    description: 'Migrations and row-level security',
    level: 'custom',
    free: 0,
    ask: 1,
    lines: [
      {
        riskId: 'sb.migration',
        name: 'Apply a migration (DDL)',
        gate: 'approval',
        quota: 20,
        periodSeconds: 86_400,
      },
      { riskId: 'sb.policy', name: 'Change RLS policies', gate: null, quota: null },
    ],
  },
  {
    id: 'admin',
    label: 'Administer',
    description: 'Database roles',
    level: null,
    free: 0,
    ask: 0,
    lines: [
      { riskId: 'sb.role', name: 'Create or modify Postgres roles', gate: null, quota: null },
    ],
  },
];

const noop = { onTick: () => {}, onLevel: () => {}, onGate: () => {}, onQuota: () => {} };
const opened = groups.map((g) => g.id);

function render(mode: 'read' | 'edit'): string {
  return renderToStaticMarkup(
    <RightsGroups
      groups={groups}
      mode={mode}
      idPrefix="t"
      labelWord="prod"
      edit={mode === 'edit' ? noop : undefined}
      initiallyOpen={opened}
    />,
  );
}

const text = (html: string) => html.replace(/<[^>]*>/g, '');

/** Each group row: its id, its name, its summary chip, its description. */
function rows(html: string): string[][] {
  return [...html.matchAll(/data-testid="rights-group-([\w-]+)"[\s\S]*?<\/button>/g)].map((m) => {
    const head = m[0];
    const name = /vb-rights-name[^>]*>([^<]*)</.exec(head)?.[1] ?? '';
    const chip = /data-testid="group-summary"[^>]*>([^<]*)</.exec(head)?.[1] ?? '';
    const description = /vb-rights-description[^>]*>([^<]*)</.exec(head)?.[1] ?? '';
    return [m[1] ?? '', name, chip, description];
  });
}

/** Each permission line: its risk, its name, its behaviour and its limit as shown. */
function lines(html: string, mode: 'read' | 'edit'): string[][] {
  return [
    ...html.matchAll(/<tr data-testid="right-line"[^>]*data-risk="([^"]+)"[^>]*>([\s\S]*?)<\/tr>/g),
  ].map((m) => {
    const cells = [...(m[2] ?? '').matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1] ?? '');
    const behaviour =
      mode === 'edit'
        ? (/<option value="([^"]+)" selected/.exec(cells[1] ?? '')?.[1] ?? '')
        : text(cells[1] ?? '');
    const limit =
      mode === 'edit'
        ? (/value="(\d+)"/.exec(cells[2] ?? '')?.[1] ?? text(cells[2] ?? ''))
        : (text(cells[2] ?? '').split(' ')[0] ?? '');
    return [m[1] ?? '', text(cells[0] ?? ''), behaviour, limit];
  });
}

const BEHAVIOUR: Readonly<Record<string, string>> = {
  auto: 'Runs freely',
  approval: 'Asks first',
  out: 'Left out',
};

describe('RightsGroups', () => {
  it('draws the same rows, names, summaries and descriptions in both modes, read showing only what is granted', () => {
    const edit = rows(render('edit'));
    const read = rows(render('read'));
    expect(edit).toEqual([
      ['query', 'Query', '2 free', 'Data, storage objects and users'],
      ['schema', 'Change the schema', '1 ask', 'Migrations and row-level security'],
      ['admin', 'Administer', 'closed', 'Database roles'],
    ]);
    // A group the label grants nothing of is not read on a mission.
    expect(read).toEqual(edit.slice(0, 2));
  });

  it('draws the same permissions, behaviours and limits in both modes', () => {
    const edit = lines(render('edit'), 'edit').map(([risk, name, gate, limit]) => [
      risk,
      name,
      BEHAVIOUR[gate ?? ''] ?? gate,
      limit,
    ]);
    const read = lines(render('read'), 'read');
    expect(read).toEqual([
      ['sb.read-data', 'Read data and schema', 'Runs freely', '2,000'],
      ['sb.read-users', 'List or read users', 'Runs freely', '500'],
      ['sb.migration', 'Apply a migration (DDL)', 'Asks first', '20'],
    ]);
    // Edit lists every permission of a group, those left out too, with the same values.
    expect(edit.filter(([, , gate]) => gate !== 'Left out')).toEqual(
      read.map(([risk, name, gate, limit]) => [risk, name, gate, limit?.replace(',', '')]),
    );
    expect(edit.map(([risk]) => risk)).toEqual([
      'sb.read-data',
      'sb.read-users',
      'sb.migration',
      'sb.policy',
      'sb.role',
    ]);
  });

  it('holds controls in edit mode only: ticks, presets, behaviour selects and limit inputs', () => {
    const edit = render('edit');
    const read = render('read');
    for (const control of [
      'group-tick',
      'level-careful',
      'right-quota',
      '<select',
      'type="radio"',
    ]) {
      expect(edit).toContain(control);
      expect(read).not.toContain(control);
    }
    expect(read).toContain('data-testid="right-gate"');
  });

  it('offers Careful, Trusting and Autonomous, no Custom button; a row changed by hand reads "custom" with no preset lit', () => {
    const edit = render('edit');
    expect(edit).not.toMatch(/value="custom"/);
    const group = (id: string) =>
      new RegExp(`data-testid="rights-group-${id}"[\\s\\S]*?data-testid="group-custom"[^>]*>`).exec(
        edit,
      )?.[0] ?? '';
    const lit = (html: string) =>
      [...html.matchAll(/<input type="radio"[^>]*>/g)]
        .filter((m) => m[0].includes('checked=""'))
        .map((m) => /value="(\w+)"/.exec(m[0])?.[1]);
    expect(lit(group('query'))).toEqual(['trusting']);
    expect(lit(group('schema'))).toEqual([]);
    expect(group('schema')).toMatch(/data-testid="group-custom" aria-hidden="false"/);
    expect(group('query')).toMatch(/data-testid="group-custom" aria-hidden="true"/);
  });

  it('folds every row at first, unless opened', () => {
    const folded = renderToStaticMarkup(
      <RightsGroups groups={groups} mode="read" idPrefix="t" labelWord="prod" />,
    );
    expect(folded).not.toContain('data-testid="right-line"');
    // The arrow is the app's chevron, no font glyph: turned down when the row is open.
    expect(folded).not.toMatch(/[▸▾]/);
    expect(folded).toMatch(/data-open="false"><svg(?![^>]*rotate-90)/);
    expect(render('read')).toMatch(/data-open="true"><svg[^>]*rotate-90/);
  });
});

describe('each line links to its action in the service’s Reference', () => {
  it('in both modes, the action of a line links to its card, `/reference/<service>#action-<id>`, the qualifier dropped', () => {
    for (const mode of ['read', 'edit'] as const) {
      const page = render(mode);
      expect(page, mode).toContain('href="/reference/sb#action-sb.read-data"');
      expect(page, mode).toContain('href="/reference/sb#action-sb.migration"');
      expect(page, mode).not.toContain('target="_blank"');
    }
    const qualified = renderToStaticMarkup(
      <RightsGroups
        groups={[
          { ...groups[0]!, lines: [{ ...groups[0]!.lines[0]!, riskId: 'sb[prod].read-data' }] },
        ]}
        mode="read"
        idPrefix="q"
        labelWord="prod"
        initiallyOpen={['query']}
      />,
    );
    expect(qualified).toContain('href="/reference/sb#action-sb.read-data"');
  });

  it('opens it in a new tab where the page holds a mission being written', () => {
    const page = renderToStaticMarkup(
      <RightsGroups
        groups={groups}
        mode="read"
        idPrefix="n"
        labelWord="prod"
        initiallyOpen={opened}
        newTab
      />,
    );
    expect(page).toContain(
      'href="/reference/sb#action-sb.read-data" data-testid="right-reference" target="_blank" rel="noopener"',
    );
  });
});
