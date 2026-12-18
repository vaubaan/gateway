/**
 * Porting a risk catalog to actions (intent "Port my plugin's risk catalog to actions"):
 * the same ids on the types the levels map to, the limits from the quotas, and a note for
 * each thing SDK 6 has no place for, never a guess.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  parseActionsYaml,
  parsePortingTable,
  portActions,
  portingTableIssues,
  type ResourceType,
} from '@vaubaan/plugin-sdk';

import { parseLevels, run } from '../../src/index.ts';

const CATALOG = `
service: acme
risks:
  - id: acme.read-widgets
    label: Read widgets
    reason: A read.
    vector: { reversibility: reversible, blast: single, data: metadata, cost: free, visibility: internal }
  - id: acme.widget-delete
    label: Delete a widget
    reason: Gone for good.
    vector: { reversibility: irreversible, blast: single, data: data, cost: free, visibility: team }
    vector_overrides: { prod: { blast: env } }
  - id: acme.uncategorized-write
    label: Anything else
    reason: The catch-all.
    fallback: true
    vector: { reversibility: costly, blast: account, data: data, cost: free, visibility: team }
macro_actions:
  - id: read
    level: root
    entries:
      - { risk_id: acme.read-widgets, quota: 300, rate_limit: { max: 60, window_seconds: 60 } }
  - id: clean
    level: widget
    narrative: Tidy up.
    entries:
      - { risk_id: acme.widget-delete, quota: 5 }
`;

const TYPES: readonly ResourceType[] = [
  { id: 'account', word: { one: 'account', other: 'accounts' } },
  { id: 'widget', word: { one: 'widget', other: 'widgets' }, parent: 'account' },
];

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('port-actions', () => {
  it('keeps the ids, maps the levels, and reads back as a valid actions.yaml', () => {
    const { yaml, formerIds, notes } = portActions(CATALOG, { root: 'account', widget: 'widget' });
    const { actions } = parseActionsYaml(yaml, TYPES, 'actions.yaml');
    expect(actions.map((a) => [a.id, a.type])).toEqual([
      ['acme.read-widgets', 'account'],
      ['acme.widget-delete', 'widget'],
    ]);
    expect(actions[0]).toMatchObject({
      defaultLimit: { limit: 300, periodSeconds: 86_400 },
      rateCeiling: { calls: 60, windowSeconds: 60 },
    });
    expect(actions[1]?.rateCeiling).toBeUndefined();
    expect(formerIds).toEqual({ 'acme.uncategorized-write': 'tombe' });
    expect(notes).toEqual([
      expect.stringContaining("macro-action 'clean' had a narrative"),
      expect.stringContaining("'acme.widget-delete' had facts per environment"),
      expect.stringContaining("'acme.uncategorized-write' was the catch-all"),
    ]);
  });

  it('checks a porting table against the actions and the old risk ids', () => {
    const actions = [{ id: 'acme.read-widgets' }, { id: 'acme.widget-write' }];
    const old = [
      'acme.read-widgets',
      'acme.widget-edit',
      'acme.widget-put',
      'acme.uncategorized-write',
    ];
    const table = {
      service: 'acme',
      formerIds: {
        'acme.widget-edit': 'acme.widget-write',
        'acme.widget-put': 'acme.widget-write',
        'acme.uncategorized-write': 'tombe',
      },
    };
    expect(portingTableIssues(table, actions, 'acme', old)).toEqual([]);
    expect(
      portingTableIssues(
        { service: 'acme', formerIds: { 'acme.read-widgets': 'acme.nope', 'other.x': 'tombe' } },
        actions,
        'acme',
        old,
      ),
    ).toEqual([
      "'acme.read-widgets' is still an action: an id kept as is is not listed",
      "'acme.read-widgets' → 'acme.nope': no such action (nor tombe)",
      "'other.x': not an id of 'acme'",
      "'other.x' was no risk of the SDK 5 catalog",
      "'acme.widget-edit' is neither an action nor in the table: give its successor or tombe",
      "'acme.widget-put' is neither an action nor in the table: give its successor or tombe",
      "'acme.uncategorized-write' is neither an action nor in the table: give its successor or tombe",
    ]);
  });

  it('reads the level map, and refuses one that is not <level>=<type>', () => {
    expect(parseLevels('root=account, widget=widget')).toEqual({
      root: 'account',
      widget: 'widget',
    });
    expect(parseLevels('root')).toBeNull();
    expect(parseLevels('')).toBeNull();
  });

  it('writes src/actions.yaml, never over an existing one unless asked', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'port-actions-'));
    dirs.push(dir);
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src', 'risk-catalog.yaml'), CATALOG);
    const log: string[] = [];
    const error: string[] = [];
    const io = { cwd: dir, log: (l: string) => log.push(l), error: (l: string) => error.push(l) };
    const argv = ['port-actions', '--levels', 'root=account,widget=widget'];

    expect(await run(argv, io)).toBe(0);
    expect(readFileSync(join(dir, 'src', 'actions.yaml'), 'utf8')).toContain('acme.widget-delete');
    expect(
      parsePortingTable(readFileSync(join(dir, 'porting', 'action-ids.yaml'), 'utf8')),
    ).toEqual({ service: 'acme', formerIds: { 'acme.uncategorized-write': 'tombe' } });
    expect(log.filter((l) => l.startsWith('to settle: '))).toHaveLength(4);

    expect(await run(argv, io)).toBe(1);
    expect(error.at(-1)).toContain('--force yes');
    expect(await run([...argv, '--force', 'yes'], io)).toBe(0);
    expect(await run(['port-actions'], io)).toBe(2);
  });
});
