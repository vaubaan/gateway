/**
 * The classifier of the `miro` service : the slices of every tool, and
 * every refusal `readMiroCall` makes before a slice is written.
 */
import { describe, expect, test } from 'vitest';

import { serializeSlice } from '@vaubaan/plugin-sdk';

import { classifyMiro } from '../../src/classify.ts';
import { TOOL } from '../../src/identity.ts';
import {
  BOARD,
  BOARD_URL,
  COMMENT,
  ITEM,
  OTHER_BOARD,
  SAMPLES,
  retro,
  workshop,
} from './fixtures.ts';

function slicesOf(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources = [workshop],
): string[] {
  const out = classifyMiro(tool, args, resources);
  if ('denied' in out) throw new Error(out.denied);
  return out.slices.map(serializeSlice);
}

function denial(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources = [workshop],
): string {
  const out = classifyMiro(tool, args, resources);
  if (!('denied' in out)) throw new Error(`expected a denial, got ${JSON.stringify(out)}`);
  return out.denied;
}

describe('slices, tool by tool', () => {
  test('list_boards emits the root leaf, naming no board however many the mission holds', () => {
    expect(slicesOf(TOOL.listBoards, {})).toEqual(['miro.boards-list.R']);
    expect(slicesOf(TOOL.listBoards, {}, [workshop, retro])).toEqual(['miro.boards-list.R']);
  });

  test('reads under the board, on the item when one is named', () => {
    expect(slicesOf(TOOL.canvasSearch, { board: BOARD, result_mode: 'overview' })).toEqual([
      `miro.board[${BOARD}].item[*].R`,
    ]);
    expect(slicesOf(TOOL.canvasReadAsSvg, { board: BOARD, item_id: ITEM })).toEqual([
      `miro.board[${BOARD}].item[${ITEM}].R`,
    ]);
    for (const tool of [TOOL.imageGetData, TOOL.imageGetUrl, TOOL.tableListRows]) {
      expect(slicesOf(tool, { board: BOARD, item_id: ITEM }), tool).toEqual([
        `miro.board[${BOARD}].item[${ITEM}].R`,
      ]);
    }
    expect(slicesOf(TOOL.tableUpdateHistory, { board: BOARD, item_id: ITEM, row_id: '3' })).toEqual(
      [`miro.board[${BOARD}].item[${ITEM}].R`],
    );
    expect(slicesOf(TOOL.commentListComments, { board: BOARD })).toEqual([
      `miro.board[${BOARD}].comment[*].R`,
    ]);
  });

  test('a board named by its URL is the same board', () => {
    expect(slicesOf(TOOL.prototypeRead, { board: BOARD_URL })).toEqual(
      slicesOf(TOOL.prototypeRead, { board: BOARD }),
    );
    expect(
      slicesOf(TOOL.prototypeRead, { board: `${BOARD_URL}?moveToWidget=${ITEM}&cot=14` }),
    ).toEqual([`miro.board[${BOARD}].item[*].R`]);
  });

  test('creating many items at once is a write and a bulk creation', () => {
    for (const tool of [TOOL.canvasCreateFromSvg, TOOL.prototypeCreate]) {
      const [sample] = SAMPLES[tool] ?? [];
      expect(slicesOf(tool, sample?.args ?? {}), tool).toEqual([
        `miro.board[${BOARD}].item.W`,
        `miro.board[${BOARD}].item.bulk-create.W`,
      ]);
    }
  });

  test('an update of the canvas may delete items and frames : both, on every call', () => {
    expect(slicesOf(TOOL.canvasUpdateFromSvg, { board: BOARD, svg: '<svg/>' })).toEqual([
      `miro.board[${BOARD}].item[*].W`,
      `miro.board[${BOARD}].item[*].delete.W`,
      `miro.board[${BOARD}].frame[*].delete.W`,
    ]);
    expect(
      slicesOf(TOOL.canvasUpdateFromSvg, { board: BOARD, item_id: ITEM, svg: '<svg/>' })[0],
    ).toBe(`miro.board[${BOARD}].item[${ITEM}].W`);
  });

  test('single creations, table edits and comments', () => {
    expect(slicesOf(TOOL.imageCreate, { board: BOARD, image_url: 'https://e.com/a.png' })).toEqual([
      `miro.board[${BOARD}].item.W`,
    ]);
    expect(slicesOf(TOOL.tableCreate, { board: BOARD, table_title: 'T', columns: [] })).toEqual([
      `miro.board[${BOARD}].item.W`,
    ]);
    expect(slicesOf(TOOL.tableSyncRows, { board: BOARD, item_id: ITEM, rows: [] })).toEqual([
      `miro.board[${BOARD}].item[${ITEM}].W`,
    ]);
    expect(slicesOf(TOOL.commentCreate, { board: BOARD, content: 'Hi', x: 0, y: 0 })).toEqual([
      `miro.board[${BOARD}].comment.W`,
    ]);
    expect(
      slicesOf(TOOL.commentResolve, { board: BOARD, comment_id: COMMENT, resolved: true }),
    ).toEqual([`miro.board[${BOARD}].comment[${COMMENT}].W`]);
  });

  test("the board's details, its access and its walkthroughs", () => {
    expect(slicesOf(TOOL.boardGetSpace, { board: BOARD })).toEqual([
      `miro.board[${BOARD}].metadata.R`,
    ]);
    expect(slicesOf(TOOL.boardUpdateMetadata, { board: BOARD, title: 'T' })).toEqual([
      `miro.board[${BOARD}].metadata.W`,
    ]);
    expect(slicesOf(TOOL.contentItemListRoles, { board: BOARD })).toEqual([
      `miro.board[${BOARD}].access.R`,
    ]);
    const grant = {
      board: BOARD,
      subject_id: 'ada@example.com',
      subject_type: 'user',
      role: 'owner',
    };
    expect(slicesOf(TOOL.boardShare, grant)).toEqual([`miro.board[${BOARD}].access.W`]);
    expect(slicesOf(TOOL.boardRoleUpdate, grant)).toEqual([`miro.board[${BOARD}].access.W`]);
    expect(
      slicesOf(TOOL.createBoardcast, { board: BOARD, screens: [{ x: 0, y: 0, text: 'Hi' }] }),
    ).toEqual([`miro.board[${BOARD}].boardcast.W`]);
  });

  test('a board outside the mission is not shared', () => {
    expect(
      denial(TOOL.boardShare, {
        board: OTHER_BOARD,
        subject_id: 'ada@example.com',
        subject_type: 'user',
        role: 'viewer',
      }),
    ).toMatch(
      /is not a known Miro board; name one with board\. miro__list_boards lists the ones you can name\./,
    );
  });

  test('a new board and the format guides name no board', () => {
    expect(slicesOf(TOOL.boardCreate, { name: 'New' }, [])).toEqual(['miro.board.W']);
    expect(slicesOf(TOOL.canvasComposerSkill, {}, [])).toEqual(['miro.format-guide.R']);
    expect(slicesOf(TOOL.canvasFormatSkill, { format_name: 'tables' }, [])).toEqual([
      'miro.format-guide.R',
    ]);
  });
});

describe('refusals', () => {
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
    expect(
      slicesOf(TOOL.canvasSearch, { board: BOARD, result_mode: 'overview', target_id: null }),
    ).toEqual([`miro.board[${BOARD}].item[*].R`]);
    expect(denial(TOOL.canvasSearch, { board: BOARD, result_mode: null })).toMatch(
      /result_mode: expected string/,
    );
  });

  test('a board outside the mission, or not a board at all', () => {
    expect(denial(TOOL.canvasSearch, { board: OTHER_BOARD })).toMatch(
      /is not a known Miro board; name one with board\. miro__list_boards lists the ones you can name\./,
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
