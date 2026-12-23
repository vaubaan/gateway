/**
 * The refusals of the split, `parts()` (ported from the 5.x classifier suite, same inputs, same
 * sentences): every refusal `readMiroCall` makes before anything is judged.
 */
import { describe, expect, test } from 'vitest';

import type { Resource } from '@vaubaan/plugin-sdk';

import { EXAMPLE_TEAM } from '../../src/examples.ts';
import { TOOL } from '../../src/identity.ts';
import { miroPlugin } from '../../src/index.ts';
import { BOARD, COMMENT, ITEM, OTHER_BOARD, workshop } from './fixtures.ts';

/** The refusal of a call, the team, the root, listed first as discovery does. */
function denial(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[] = [workshop],
): string {
  const out = miroPlugin.parts(tool, args, [EXAMPLE_TEAM, ...resources]);
  if (!('declined' in out)) throw new Error(`expected a refusal, got ${JSON.stringify(out)}`);
  return out.declined;
}

describe('refusals', () => {
  test('a board outside the mission is not shared', () => {
    expect(
      denial(TOOL.boardShare, {
        board: OTHER_BOARD,
        subject_id: 'ada@example.com',
        subject_type: 'user',
        role: 'viewer',
      }),
    ).toBe(`'${OTHER_BOARD}' is not a known board`);
  });

  test('an unknown tool, and the tools left out of the plugin', () => {
    expect(denial('miro__delete_board', {})).toMatch(/unknown tool/);
    expect(denial('miro__board_search_boards', {})).toMatch(/unknown tool/);
    expect(denial('miro__image_get_upload_url', {})).toMatch(/unknown tool/);
    expect(denial('miro__user_who_am_i', {})).toMatch(/unknown tool/);
    for (const name of [
      'canvas_get_html_upload_url',
      'prototype_get_upload_url',
      'board_move_to_team',
      'board_restore',
      'space_share',
      'user_search_organization_users',
    ]) {
      expect(denial(`miro__${name}`, {}), name).toMatch(/unknown tool/);
    }
  });

  test('an argument the schema does not declare — miro_url above all : the gateway writes it', () => {
    expect(
      denial(TOOL.canvasReadAsSvg, {
        board: BOARD,
        miro_url: 'https://miro.com/app/board/o9J_kzlUDmo=/',
      }),
    ).toMatch(/miro_url: not an argument/);
    expect(denial(TOOL.canvasSearch, { board: BOARD, team_id: '1' })).toMatch(/team_id/);
  });

  test("Miro's telemetry fields and the withheld arguments are refused, never forwarded", () => {
    const search = { board: BOARD, result_mode: 'overview' };
    expect(denial(TOOL.canvasSearch, { ...search, invocation_source: 'skill' })).toMatch(
      /invocation_source: not an argument/,
    );
    expect(denial(TOOL.canvasSearch, { ...search, is_repository: true })).toMatch(
      /is_repository: not an argument/,
    );
    expect(
      denial(TOOL.prototypeCreate, { board: BOARD, html_contents: ['<p/>'], html_tokens: ['t'] }),
    ).toMatch(/html_tokens: not an argument/);
    expect(denial(TOOL.prototypeCreate, { board: BOARD })).toMatch(/html_contents: required/);
    expect(denial(TOOL.imageCreate, { board: BOARD, image_token: 't' })).toMatch(
      /image_token: not an argument/,
    );
    expect(
      denial(TOOL.boardCreate, { name: 'X', parent_space_url: 'https://miro.com/app/x' }, []),
    ).toMatch(/parent_space_url: not an argument/);
  });

  test('null passes where Miro declares the argument nullable, nowhere else', () => {
    const search = (args: Record<string, unknown>) =>
      miroPlugin.parts(TOOL.canvasSearch, args, [EXAMPLE_TEAM, workshop]);
    const plain = search({ board: BOARD, result_mode: 'overview' });
    expect(plain).toHaveProperty('parts');
    expect(search({ board: BOARD, result_mode: 'overview', target_id: null })).toEqual(plain);
    expect(denial(TOOL.canvasSearch, { board: BOARD, result_mode: null })).toMatch(
      /result_mode: expected string/,
    );
  });

  test('a board outside the mission, or not a board at all', () => {
    expect(denial(TOOL.canvasSearch, { board: OTHER_BOARD })).toBe(
      `'${OTHER_BOARD}' is not a known board`,
    );
    expect(denial(TOOL.canvasSearch, {})).toMatch(/expected a board ref/);
    for (const hostile of [
      'uXjVOD6LSME=',
      'https://miro.com.evil.example/app/board/uXjVOD6LSME=/',
      'http://miro.com/app/board/uXjVOD6LSME=/',
      'https://user@miro.com/app/board/uXjVOD6LSME=/',
      'https://miro.com:444/app/board/uXjVOD6LSME=/',
      'https://miro.com/app/board/uXjVOD6LSME=/extra',
      'https://miro.com/app/board/../uXjVOD6LSME=/',
      '*',
      42,
    ]) {
      expect(denial(TOOL.canvasSearch, { board: hostile }), String(hostile)).toMatch(
        /expected a board ref/,
      );
    }
  });

  test('item and comment ids pass their grammar ; a required item is required', () => {
    expect(denial(TOOL.imageGetUrl, { board: BOARD })).toMatch(/item_id: required/);
    expect(denial(TOOL.imageGetUrl, { board: BOARD, item_id: 3458764517517819000 })).toMatch(
      /numeric Miro item id/,
    );
    expect(denial(TOOL.imageGetUrl, { board: BOARD, item_id: '1&focusWidget=2' })).toMatch(
      /numeric Miro item id/,
    );
    expect(denial(TOOL.commentReply, { board: BOARD, comment_id: '../x', content: 'a' })).toMatch(
      /comment_id/,
    );
  });

  test("Miro's own arguments : required ones, and their JSON type", () => {
    expect(denial(TOOL.canvasCreateFromSvg, { board: BOARD })).toMatch(/svg: required/);
    expect(denial(TOOL.canvasCreateFromSvg, { board: BOARD, svg: 3 })).toMatch(
      /svg: expected string/,
    );
    expect(denial(TOOL.tableSyncRows, { board: BOARD, item_id: ITEM, rows: {} })).toMatch(
      /rows: expected array/,
    );
    expect(
      denial(TOOL.commentResolve, { board: BOARD, comment_id: COMMENT, resolved: 'yes' }),
    ).toMatch(/resolved: expected boolean/);
  });

  test('list_boards with no board in the mission', () => {
    expect(denial(TOOL.listBoards, {}, [])).toMatch(/no Miro board/);
  });
});
