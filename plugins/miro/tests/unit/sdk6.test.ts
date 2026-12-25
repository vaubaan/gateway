/**
 * The `miro` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the team as the root, its boards under it; the use cases replayed on the demo data under the
 * default limits. A wrong split is a security hole (risk model §7): the cases below are the
 * ones a review asks for.
 */
import { describe, expect, it } from 'vitest';

import {
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertNamesStayInMission,
  assertPartsCoverage,
  assertUseCases,
  demoResources,
  mockFetch,
} from '@vaubaan/plugin-sdk/testing';
import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';

import miroDemo from '../../src/demo.ts';
import miroPlugin, { ACTION, partsOfMiro, TOOL } from '../../src/index.ts';
import { context } from './fixtures.ts';

const resources = demoResources(miroPlugin, miroDemo);
const TEAM = '3458764600000000001';
const BOARD = 'uXjVKq3Lm0A~';
const split = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfMiro(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome;
};
/** The reason parts declines a call with; fails the test when parts splits it. */
const declineOf = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfMiro(tool, args, resources);
  if (!('declined' in outcome)) throw new Error(`${tool}: split, expected a decline`);
  return outcome.declined;
};
/** What execute answers to a call, with a fetch that fails the test on any request. */
const executeRefusal = async (tool: string, args: Record<string, unknown>) => {
  const fetch = mockFetch([]);
  const result = await miroPlugin.execute(context(fetch, resources), tool, args);
  expect(fetch.calls).toHaveLength(0);
  expect(result.isError).toBe(true);
  return (result.content[0] as { text: string }).text;
};
const actions = (tool: string, args: Record<string, unknown>) =>
  split(tool, args).parts.map((part) => `${part.type}:${part.resource}:${part.action}`);

describe('miro in SDK 6', () => {
  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(miroPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(miroPlugin)).not.toThrow();
    expect(() => assertNamesStayInMission(miroPlugin)).not.toThrow();
  });

  it('gives each resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(miroPlugin, miroDemo)).not.toThrow();
  });

  it('replays its use cases on its demo data, reaching every action, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(miroPlugin, miroDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day, ×2 to ×1 by row, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('creates a board on the team, and names what it creates', () => {
    expect(split(TOOL.boardCreate, { name: 'workshop-q1' })).toEqual({
      parts: [{ type: 'team', resource: TEAM, action: ACTION.boardCreate }],
      creates: { type: 'board', parent: TEAM, name: 'workshop-q1' },
    });
    const withoutRoot = resources.filter((r) => r.type !== 'team');
    expect(partsOfMiro(TOOL.listBoards, {}, withoutRoot)).toEqual({ declined: ROOT_UNKNOWN });
  });

  it('keeps the 5.x layers: an update of the canvas may delete items and frames', () => {
    expect(actions(TOOL.canvasUpdateFromSvg, { board: BOARD, svg: '<svg/>' })).toEqual([
      `board:${BOARD}:${ACTION.contentWrite}`,
      `board:${BOARD}:${ACTION.itemDelete}`,
      `board:${BOARD}:${ACTION.frameDelete}`,
    ]);
    expect(actions(TOOL.prototypeCreate, { board: BOARD, html_contents: ['<p/>'] })).toEqual([
      `board:${BOARD}:${ACTION.contentWrite}`,
      `board:${BOARD}:${ACTION.bulkCreate}`,
    ]);
  });

  it('never takes the team for a board', () => {
    expect(
      partsOfMiro(TOOL.canvasSearch, { board: TEAM, result_mode: 'overview' }, resources),
    ).toHaveProperty('declined');
  });

  it('declines a tool of the miro prefix it does not declare, the ones left out included, and execute sends none', async () => {
    for (const name of [
      'delete_board',
      'board_search_boards',
      'image_get_upload_url',
      'user_who_am_i',
      'canvas_get_html_upload_url',
      'prototype_get_upload_url',
      'board_move_to_team',
      'board_restore',
      'space_share',
      'user_search_organization_users',
    ]) {
      const tool = `miro__${name}`;
      expect(declineOf(tool, { board: BOARD }), name).toBe(`unknown tool '${tool}'`);
      expect(await executeRefusal(tool, { board: BOARD }), name).toBe(`unknown tool '${tool}'`);
    }
  });

  it('lets null through only where Miro declares the argument nullable', async () => {
    expect(
      actions(TOOL.canvasSearch, { board: BOARD, result_mode: 'overview', target_id: null }),
    ).toEqual([`board:${BOARD}:${ACTION.readBoardContent}`]);
    const args = { board: BOARD, result_mode: null };
    expect(declineOf(TOOL.canvasSearch, args)).toBe('result_mode: expected string.');
    expect(await executeRefusal(TOOL.canvasSearch, args)).toBe('result_mode: expected string.');
  });

  it("declines a call missing one of Miro's required arguments or giving one of the wrong JSON type", async () => {
    const item = '3458764517517819001';
    const cases: [string, Record<string, unknown>, string][] = [
      [
        TOOL.canvasCreateFromSvg,
        { board: BOARD },
        `svg: required by '${TOOL.canvasCreateFromSvg}'.`,
      ],
      [TOOL.canvasCreateFromSvg, { board: BOARD, svg: 3 }, 'svg: expected string.'],
      [TOOL.tableSyncRows, { board: BOARD, item_id: item, rows: {} }, 'rows: expected array.'],
      [
        TOOL.commentResolve,
        { board: BOARD, comment_id: '3458764517517819002', resolved: 'yes' },
        'resolved: expected boolean.',
      ],
    ];
    for (const [tool, args, reason] of cases) {
      expect(declineOf(tool, args), tool).toBe(reason);
      expect(await executeRefusal(tool, args), tool).toBe(reason);
    }
  });
});
